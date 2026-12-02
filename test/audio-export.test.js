import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, before } from 'node:test';
import { exportScriptWav, loadVoicesFromDisk } from '../src/audio-export.js';
import { makeVoiceOnly } from '../src/make.js';
import { loadProject } from '../src/project.js';
import { readWav } from '../src/wav.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args, env = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', ...env },
  });
}

describe('audio export (mock TTS)', () => {
  let dir;

  before(async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-export-'));
    dir = path.join(tmp, 'demo');
    const init = run(['init', dir, '--title', 'Export demo']);
    assert.equal(init.status, 0, init.stderr);
    const made = await makeVoiceOnly(dir, { log: () => {} });
    assert.equal(made.ok, true);
  });

  it('builds out/script.wav matching measured timeline duration', async () => {
    const result = await exportScriptWav(dir);
    assert.equal(result.ok, true);
    assert.ok(fs.existsSync(result.file));
    assert.ok(fs.existsSync(path.join(dir, 'build', 'script.wav')));
    assert.ok(fs.existsSync(path.join(dir, 'build', 'soundtrack.wav')));
    const wav = readWav(result.file);
    assert.ok(Math.abs(wav.duration - result.duration) < 0.05);
    const project = loadProject(dir);
    assert.ok(wav.duration > 0.5);
    assert.equal(project.script.scenes.length, result.scenes);
  });

  it('CLI export --wav exits 0', () => {
    const r = run(['export', dir, '--wav']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /ok: wrote/);
  });

  it('fails clearly when voice is missing and synthesize=false', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-export-miss-'));
    const empty = path.join(tmp, 'demo');
    assert.equal(run(['init', empty, '--title', 'No voice']).status, 0);
    await assert.rejects(() => exportScriptWav(empty, { synthesize: false }), (err) => {
      assert.equal(err.code, 'missing_voice');
      return true;
    });
    assert.throws(() => loadVoicesFromDisk(loadProject(empty)), (err) => {
      assert.equal(err.code, 'missing_voice');
      return true;
    });
  });

  it('synthesizes voice then exports when none on disk', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-export-auto-'));
    const fresh = path.join(tmp, 'demo');
    assert.equal(run(['init', fresh, '--title', 'Auto voice export']).status, 0);
    const result = await exportScriptWav(fresh, { log: () => {} });
    assert.equal(result.ok, true);
    assert.ok(fs.existsSync(result.file));
    assert.ok(fs.existsSync(path.join(fresh, 'build', 'voice')));
  });
});
