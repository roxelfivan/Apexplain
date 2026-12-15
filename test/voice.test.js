import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, before } from 'node:test';
import { makeVoiceOnly } from '../src/make.js';
import { loadProject } from '../src/project.js';
import { readWav } from '../src/wav.js';
import {
  listVoiceChunks,
  recreateChunk,
  replaceChunk,
} from '../src/voice-chunks.js';
import {
  applySpeakerCastToScript,
  checkProjectSpeakers,
  engineMetaFor,
  findMissingSpeakerCast,
  resolveChunkVoice,
  resolveNarrationSpeed,
  resolveNarrationVoice,
  sceneVoiceChunks,
  speechHash,
} from '../src/voice.js';
import { resolveProjectTtsEngine } from '../src/tts/config.js';
import { parseScript } from '../src/script.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'apexplain.js');

function run(args, env = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APEXPLAIN_TTS: 'mock', ...env },
  });
}

describe('voice-only (mock TTS)', () => {
  let dir;

  before(() => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-voice-'));
    dir = path.join(tmp, 'demo');
    const init = run(['init', dir, '--title', 'Voice demo']);
    assert.equal(init.status, 0, init.stderr);
  });

  it('writes WAVs and measured timeline; second run is cache hit', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const logs = [];
    const first = await makeVoiceOnly(dir, {
      log: (m) => logs.push(m),
    });
    assert.equal(first.ok, true);
    assert.equal(first.timeline.kind, 'measured');
    assert.ok(fs.existsSync(path.join(dir, 'build', 'voice', 'intro.wav')));
    assert.ok(fs.existsSync(path.join(dir, 'build', 'timeline.json')));

    const wav = readWav(path.join(dir, 'build', 'voice', 'intro.wav'));
    assert.ok(wav.duration > 0.1);

    const tl = JSON.parse(fs.readFileSync(path.join(dir, 'build', 'timeline.json'), 'utf8'));
    assert.equal(tl.kind, 'measured');
    assert.ok(tl.scenes.every((s) => s.voiceDur >= 0));

    logs.length = 0;
    const second = await makeVoiceOnly(dir, { log: (m) => logs.push(m) });
    assert.equal(second.ok, true);
    assert.ok(logs.some((l) => /cache hit/.test(l)), logs.join('\n'));

    const project = loadProject(dir);
    for (const s of project.script.scenes) {
      const check = second.checks.find((c) => c.id === s.id);
      assert.ok(check.ok, `${s.id} delta ${check.deltaMs}`);
      assert.ok(check.deltaMs <= 50);
    }
  });

  it('CLI --voice-only exits 0', () => {
    const r = run(['make', dir, '--voice-only']);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /measured/);
  });
});

describe('voice chunk finetune (mock TTS)', () => {
  let dir;

  before(async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-chunks-'));
    dir = path.join(tmp, 'demo');
    const init = run(['init', dir, '--title', 'Chunk demo']);
    assert.equal(init.status, 0, init.stderr);
    const made = await makeVoiceOnly(dir, { log: () => {} });
    assert.equal(made.ok, true);
  });

  it('lists chunks after voice make', () => {
    const project = loadProject(dir);
    const listed = listVoiceChunks(project);
    assert.ok(listed.chunks.length >= 1, 'expected at least one chunk');
    assert.ok(listed.scenes.some((s) => s.id === 'intro'));
    const intro = listed.chunks.find((c) => c.sceneId === 'intro');
    assert.ok(intro);
    assert.ok(String(intro.text).length > 0);
    assert.ok(intro.dur > 0);
  });

  it('recreate + replace same text keeps cache hit on next make', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const project = loadProject(dir);
    const listed = listVoiceChunks(project);
    const row = listed.chunks.find((c) => c.sceneId === 'main') || listed.chunks[0];
    assert.ok(row);

    const beforeJson = JSON.parse(
      fs.readFileSync(path.join(dir, 'build', 'voice', `${row.sceneId}.json`), 'utf8'),
    );
    const beforeHash = beforeJson.hash;

    await recreateChunk(project, row.sceneId, row.index, { log: () => {} });
    const replaced = await replaceChunk(project, row.sceneId, row.index, { log: () => {} });
    assert.equal(replaced.ok, true);
    assert.equal(replaced.textChanged, false);

    const afterJson = JSON.parse(
      fs.readFileSync(path.join(dir, 'build', 'voice', `${row.sceneId}.json`), 'utf8'),
    );
    assert.equal(afterJson.hash, beforeHash);

    const logs = [];
    const again = await makeVoiceOnly(dir, { log: (m) => logs.push(m) });
    assert.equal(again.ok, true);
    assert.ok(
      logs.some((l) => l.includes(`voice ${row.sceneId}:`) && /cache hit/.test(l)),
      logs.join('\n'),
    );
  });

  it('make reuses existing voice when script changes unless --force', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const scriptPath = path.join(dir, 'script.md');
    const before = fs.readFileSync(scriptPath, 'utf8');
    const voicePath = path.join(dir, 'build', 'voice', 'intro.json');
    const hashBefore = JSON.parse(fs.readFileSync(voicePath, 'utf8')).hash;
    const mtimeBefore = fs.statSync(path.join(dir, 'build', 'voice', 'intro.wav')).mtimeMs;

    fs.writeFileSync(
      scriptPath,
      before.replace(
        /This short video explains/,
        'This short video clearly explains',
      ),
    );

    const logs = [];
    const reused = await makeVoiceOnly(dir, { log: (m) => logs.push(m) });
    assert.equal(reused.ok, true);
    assert.ok(
      logs.some((l) => /voice intro: reuse existing/.test(l) || /voice intro: cache hit/.test(l)),
      logs.join('\n'),
    );
    assert.equal(JSON.parse(fs.readFileSync(voicePath, 'utf8')).hash, hashBefore);
    assert.equal(fs.statSync(path.join(dir, 'build', 'voice', 'intro.wav')).mtimeMs, mtimeBefore);

    logs.length = 0;
    const forced = await makeVoiceOnly(dir, { force: true, log: (m) => logs.push(m) });
    assert.equal(forced.ok, true);
    assert.ok(logs.some((l) => /voice intro:/.test(l) && !/cache hit|reuse existing/.test(l)), logs.join('\n'));
    assert.notEqual(JSON.parse(fs.readFileSync(voicePath, 'utf8')).hash, hashBefore);
  });

  it('recreate applies emotion direction and accepts language hint', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const project = loadProject(dir);
    const listed = listVoiceChunks(project);
    const row = listed.chunks.find((c) => c.sceneId === 'intro') || listed.chunks[0];
    assert.ok(row);
    const plain = row.text.replace(/^\s*\[[^\]\n]+\]\s*/, '');
    const meta = await recreateChunk(project, row.sceneId, row.index, {
      text: plain,
      language: 'zh-HK',
      emotion: 'calm, clear explainer',
      log: () => {},
    });
    assert.match(meta.text, /^\[calm, clear explainer\]/);
    assert.equal(meta.language, 'zh-HK');
    assert.equal(meta.emotion, 'calm, clear explainer');
    assert.ok(meta.duration > 0);
  });

  it('replace with edited text updates script.md and keeps cache hit', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    let project = loadProject(dir);
    const listed = listVoiceChunks(project);
    const row = listed.chunks.find((c) => c.sceneId === 'outro') || listed.chunks[0];
    assert.ok(row);

    const newText = `${row.text} Extra finetune words here.`;
    await recreateChunk(project, row.sceneId, row.index, { text: newText, log: () => {} });
    const replaced = await replaceChunk(project, row.sceneId, row.index, { log: () => {} });
    assert.equal(replaced.ok, true);
    assert.equal(replaced.textChanged, true);
    assert.ok(replaced.script && replaced.script.includes('Extra finetune words here'));

    const scriptOnDisk = fs.readFileSync(path.join(dir, 'script.md'), 'utf8');
    assert.match(scriptOnDisk, /Extra finetune words here/);

    project = loadProject(dir);
    const scene = project.script.scenes.find((s) => s.id === row.sceneId);
    const chunks = sceneVoiceChunks(scene, project.video);
    const expectedHash = speechHash(scene, chunks, project.video, engineMetaFor(project.video));
    const voiceJson = JSON.parse(
      fs.readFileSync(path.join(dir, 'build', 'voice', `${row.sceneId}.json`), 'utf8'),
    );
    assert.equal(voiceJson.hash, expectedHash);
    assert.equal(voiceJson.chunks.find((c) => c.index === row.index).text, newText);

    const logs = [];
    const again = await makeVoiceOnly(dir, { log: (m) => logs.push(m) });
    assert.equal(again.ok, true);
    assert.ok(
      logs.some((l) => l.includes(`voice ${row.sceneId}:`) && /cache hit/.test(l)),
      logs.join('\n'),
    );
  });
});

describe('scene speaker attrs', () => {
  it('stamps speakerId on chunks and changes speechHash', () => {
    const withSpeaker = parseScript(`## intro {speaker=expert}
Hello world.
`);
    const without = parseScript(`## intro
Hello world.
`);
    const video = { lang: 'en', pace: 1 };
    const a = sceneVoiceChunks(withSpeaker.scenes[0], video);
    const b = sceneVoiceChunks(without.scenes[0], video);
    assert.equal(a[0].speakerId, 'expert');
    assert.equal(b[0].speakerId, undefined);
    const ha = speechHash(withSpeaker.scenes[0], a, video, engineMetaFor(video));
    const hb = speechHash(without.scenes[0], b, video, engineMetaFor(video));
    assert.notEqual(ha, hb);
  });

  it('applies scene speaker after a one-line @id: override ends', () => {
    const script = parseScript(`## intro {speaker=host}
@guest: Guest line only.

Host continues here.
`);
    const video = { lang: 'en', pace: 1 };
    const chunks = sceneVoiceChunks(script.scenes[0], video);
    assert.equal(chunks[0].speakerId, 'guest');
    assert.equal(chunks[1].speakerId, 'host');
  });
});

describe('Settings Kokoro precedence', () => {
  it('uses Settings voice/speed when video.json omits them', () => {
    const video = {
      lang: 'en',
      voice: 'af_heart',
      speed: 1,
      pace: 1,
      raw: { title: 'T', lang: 'en' },
    };
    const cfg = { kokoro: { voice: 'am_michael', speed: 1.3 } };
    assert.equal(resolveNarrationVoice(video, 'kokoro', cfg), 'am_michael');
    assert.equal(resolveNarrationSpeed(video, 'kokoro', cfg), 1.3);
  });

  it('keeps explicit video.json voice/speed over Settings', () => {
    const video = {
      lang: 'en',
      voice: 'af_bella',
      speed: 0.9,
      pace: 1,
      raw: { title: 'T', lang: 'en', voice: 'af_bella', speed: 0.9 },
    };
    const cfg = { kokoro: { voice: 'am_michael', speed: 1.3 } };
    assert.equal(resolveNarrationVoice(video, 'kokoro', cfg), 'af_bella');
    assert.equal(resolveNarrationSpeed(video, 'kokoro', cfg), 0.9);
  });
});

describe('listVoiceChunks speakerId', () => {
  it('exposes speakerId from on-disk voice JSON', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-spk-'));
    const dir = path.join(tmp, 'demo');
    const init = run(['init', dir, '--title', 'Speaker list']);
    assert.equal(init.status, 0, init.stderr);
    await makeVoiceOnly(dir, { force: true, log: () => {} });
    const project = loadProject(dir);
    const listed = listVoiceChunks(project);
    const row = listed.chunks.find((c) => c.sceneId === 'intro');
    assert.ok(row);
    assert.equal(row.speakerId, 'host');
    const guest = listed.chunks.find((c) => c.speakerId === 'guest');
    assert.ok(guest, 'guest Speakers-tab id must appear in chunks');
  });
});

describe('Speakers tab confinement', () => {
  it('findMissingSpeakerCast detects absent Speakers markup', () => {
    assert.deepEqual(
      findMissingSpeakerCast('## open\nHello.\n', ['host', 'guest']),
      ['host', 'guest'],
    );
    assert.deepEqual(
      findMissingSpeakerCast('## open {speaker=host}\n@guest: Hi.\n', ['host', 'guest']),
      [],
    );
  });

  it('applySpeakerCastToScript stamps every Speakers id into script.md', () => {
    const raw = `# Title

## open
Hello there.

## middle
Body line one.
Body line two.

## close
Bye.
`;
    const { script, changed, applied } = applySpeakerCastToScript(raw, ['host', 'guest']);
    assert.equal(changed, true);
    assert.ok(applied.includes('host'));
    assert.ok(applied.includes('guest'));
    assert.equal(findMissingSpeakerCast(script, ['host', 'guest']).length, 0);
    assert.match(script, /## open \{speaker=host\}/);
    assert.match(script, /## middle \{speaker=guest\}/);
    // Idempotent when already cast.
    const again = applySpeakerCastToScript(script, ['host', 'guest']);
    assert.equal(again.changed, false);
  });

  it('checkProjectSpeakers requires script cast when Speakers tab is set', () => {
    const script = parseScript(`## open\nHello with no speaker tags.\n`);
    const video = {
      lang: 'zh-HK',
      speakers: {
        host: { label: '主持', drama: 'thomas' },
        guest: { label: '嘉賓', drama: 'liuman' },
      },
    };
    assert.throws(
      () => checkProjectSpeakers({ script, video }),
      (err) => {
        assert.equal(err.rule, 'speakers_cast');
        return true;
      },
    );
  });

  it('resolveProjectTtsEngine prefers Drama when Speakers map Drama clones', () => {
    const engine = resolveProjectTtsEngine(
      {
        lang: 'zh-HK',
        speakers: {
          host: { drama: 'thomas' },
          guest: { drama: 'liuman' },
        },
      },
      {
        engines: { en: 'kokoro', 'zh-HK': 'vocello', 'zh-CN': 'drama' },
        drama: { voice: 'none' },
        vocello: { voiceBrief: 'x', seed: 1, language: 'chinese', delivery: '' },
        kokoro: { voice: 'af_heart', speed: 1 },
      },
    );
    assert.equal(engine, 'drama');
  });
});

describe('resolveChunkVoice / speakers map', () => {
  it('maps speaker ids to Kokoro voices and changes speechHash', () => {
    const script = parseScript(`## intro
@host: Hello from the host.
@guest: And from the guest.
`);
    const video = {
      lang: 'en',
      pace: 1,
      speakers: {
        host: { label: 'Host', kokoro: 'af_heart' },
        guest: { label: 'Guest', kokoro: 'am_michael' },
      },
      raw: { lang: 'en', speakers: { host: { kokoro: 'af_heart' }, guest: { kokoro: 'am_michael' } } },
    };
    const cfg = { kokoro: { voice: 'af_bella', speed: 1 }, drama: { voice: 'none' } };
    assert.equal(resolveChunkVoice(video, 'kokoro', cfg, 'host'), 'af_heart');
    assert.equal(resolveChunkVoice(video, 'kokoro', cfg, 'guest'), 'am_michael');
    assert.equal(resolveChunkVoice(video, 'kokoro', cfg, ''), 'af_bella');

    const chunks = sceneVoiceChunks(script.scenes[0], video);
    const ha = speechHash(script.scenes[0], chunks, video, engineMetaFor(video));
    const video2 = {
      ...video,
      speakers: {
        host: { label: 'Host', kokoro: 'af_heart' },
        guest: { label: 'Guest', kokoro: 'am_fenrir' },
      },
    };
    const hb = speechHash(script.scenes[0], chunks, video2, engineMetaFor(video2));
    assert.notEqual(ha, hb);
  });

  it('rejects bad Kokoro voice in video.json speakers', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-spk-map-'));
    const dir = path.join(tmp, 'demo');
    assert.equal(run(['init', dir, '--title', 'Bad map']).status, 0);
    const videoPath = path.join(dir, 'video.json');
    const video = JSON.parse(fs.readFileSync(videoPath, 'utf8'));
    video.speakers = { host: { kokoro: 'not_a_voice' } };
    fs.writeFileSync(videoPath, JSON.stringify(video, null, 2));
    assert.throws(() => loadProject(dir), (err) => {
      assert.equal(err.rule, 'kokoro_voice');
      return true;
    });
  });
});
