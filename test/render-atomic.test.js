/**
 * Crash safety:
 *  1. out/video.mp4 must be published atomically (ffmpeg never writes it directly).
 *  2. An interrupted render must not destroy the previous good MP4.
 *  3. A truncated voice WAV must not be trusted as a cache hit.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { makeFull } from '../src/make.js';
import { ffmpegPath } from '../src/ffmpeg.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args, env = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', ...env },
  });
}

function isValidMp4(file) {
  const r = spawnSync(
    ffmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'null', '-'],
    { encoding: 'utf8' },
  );
  return r.status === 0;
}

function initProject(dir) {
  assert.equal(run(['init', dir, '--title', 'Atomic']).status, 0);
  const videoPath = path.join(dir, 'video.json');
  const video = JSON.parse(fs.readFileSync(videoPath, 'utf8'));
  video.fps = 10;
  fs.writeFileSync(videoPath, JSON.stringify(video, null, 2));
}

/** Fake ffmpeg that records every invocation's argv, then "produces" output. */
function writeFakeFfmpeg(dir) {
  const log = path.join(dir, 'ffmpeg-args.log');
  const script = path.join(dir, 'fake-ffmpeg.mjs');
  const body = [
    '#!/usr/bin/env node',
    "import fs from 'node:fs';",
    'const args = process.argv.slice(2);',
    `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');`,
    'const out = args[args.length - 1];',
    'const isEncoder = args.includes("image2pipe");',
    "const writeOut = () => { try { fs.writeFileSync(out, 'fake-mp4'); } catch { /* ignore */ } };",
    'if (isEncoder) {',
    '  // Frame encoder: drain stdin so the writer never hits EPIPE.',
    '  process.stdin.resume();',
    "  process.stdin.on('end', () => { writeOut(); process.exit(0); });",
    "  process.stdin.on('error', () => process.exit(0));",
    '  setTimeout(() => { writeOut(); process.exit(0); }, 120000);',
    '} else {',
    '  // Mux call: no stdin traffic expected.',
    '  writeOut();',
    '  process.exit(0);',
    '}',
  ].join('\n');
  fs.writeFileSync(script, body);
  fs.chmodSync(script, 0o755);
  return { script, log };
}

describe('render crash safety', () => {
  it('never lets ffmpeg write out/video.mp4 directly (atomic publish)', () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-argv-'));
    const dir = path.join(tmp, 'demo');
    initProject(dir);
    const { script, log } = writeFakeFfmpeg(tmp);

    const r = run(['make', dir, '--draft'], { APEXPLAIN_FFMPEG: script, APEXPLAIN_TTS: 'mock' });
    assert.equal(r.status, 0, r.stderr + r.stdout);

    const calls = fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    assert.ok(calls.length > 0, 'fake ffmpeg should have been called');

    const finalOut = path.join(dir, 'out', 'video.mp4');
    const wroteFinalDirectly = calls.some((args) => args[args.length - 1] === finalOut);
    assert.ok(
      !wroteFinalDirectly,
      'ffmpeg must not receive the final out/video.mp4 path (it would truncate it in place)',
    );

    // The mux must target a temp file that is then renamed.
    const muxCall = calls.find((args) => args.includes('-shortest'));
    assert.ok(muxCall, 'expected a mux call with -shortest');
    const muxTarget = muxCall[muxCall.length - 1];
    assert.notEqual(muxTarget, finalOut);
    assert.ok(muxTarget.includes('.tmp'), `mux target should be a temp file, got ${muxTarget}`);
  });

  it('keeps the previous good MP4 when a render is interrupted', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-mux-'));
    const dir = path.join(tmp, 'demo');
    initProject(dir);

    // First render — a good MP4 to protect.
    const first = await makeFull(dir, { draft: true, log: () => {} });
    assert.equal(first.ok, true);
    const out = first.out;
    const goodBytes = fs.readFileSync(out);
    assert.ok(goodBytes.length > 1000);

    // Interrupt a second render.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    let interrupted = false;
    try {
      await makeFull(dir, { draft: true, log: () => {}, signal: controller.signal });
    } catch (e) {
      interrupted = true;
      assert.equal(e.code, 'cancelled', `expected cancelled, got ${e.code}: ${e.message}`);
    }
    assert.ok(interrupted, 'expected the render to be interrupted');

    assert.ok(fs.existsSync(out), 'out/video.mp4 must survive an interrupted render');
    assert.equal(fs.readFileSync(out).length, goodBytes.length, 'interrupted render changed the MP4');
    assert.ok(isValidMp4(out), 'out/video.mp4 must still be a valid MP4');
  });

  it('raw ffmpeg -y truncates the target in place (the hazard)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hazard-'));
    const probe = path.join(tmp, 'video.mp4');
    fs.writeFileSync(probe, 'PREVIOUS_GOOD_VIDEO_SENTINEL');

    // -re reads at native frame rate, so the process is guaranteed to still be
    // running when killed — the target gets truncated to a header stub.
    spawnSync(
      'sh',
      [
        '-c',
        `"${ffmpegPath()}" -hide_banner -loglevel error -y -re ` +
          `-f lavfi -i testsrc=duration=60:size=1920x1080:rate=30 ` +
          `-c:v libx264 -preset ultrafast -pix_fmt yuv420p "${probe}" ` +
          `& P=$!; sleep 0.8; kill -9 $P; wait $P 2>/dev/null; true`,
      ],
      { encoding: 'utf8' },
    );

    const after = fs.readFileSync(probe);
    assert.notEqual(after.toString(), 'PREVIOUS_GOOD_VIDEO_SENTINEL');
    assert.ok(after.length < 500, `expected a truncated stub, got ${after.length} bytes`);
  });

  it('re-synthesizes instead of trusting a truncated voice WAV', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-wav-'));
    const dir = path.join(tmp, 'demo');
    initProject(dir);

    const made = await makeFull(dir, { draft: true, log: () => {} });
    assert.equal(made.ok, true);

    // Corrupt one scene WAV (simulates a crash mid-write), keep the JSON.
    const voiceDir = path.join(dir, 'build', 'voice');
    const wavs = fs.readdirSync(voiceDir).filter((f) => f.endsWith('.wav'));
    assert.ok(wavs.length > 0, 'expected voice WAVs');
    const target = path.join(voiceDir, wavs[0]);
    const full = fs.statSync(target).size;
    fs.truncateSync(target, Math.floor(full / 2));

    // The next make must not treat the truncated WAV as a cache hit.
    const again = await makeFull(dir, { draft: true, log: () => {} });
    assert.equal(again.ok, true);
    assert.equal(fs.statSync(target).size, full, 'truncated WAV should have been re-synthesized');
  });
});
