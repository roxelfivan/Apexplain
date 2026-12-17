import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, before } from 'node:test';
import {
  exactSpeechIsActive,
  exportScriptWav,
  loadVoicesFromDisk,
} from '../src/audio-export.js';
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

describe('exactSpeechIsActive', () => {
  it('ignores stubs and comments-only text', () => {
    assert.equal(exactSpeechIsActive(''), false);
    assert.equal(exactSpeechIsActive('# Exact Speech\n\n<!-- optional -->\n'), false);
    assert.equal(exactSpeechIsActive('## intro\nHello.\n'), true);
  });

  it('treats free-form Exact Speech (no ## headings) as active', () => {
    assert.equal(
      exactSpeechIsActive('喺九龍一間舊式茶餐廳嘅卡位，每逢星期五晚都會坐齊「九龍四怪」。\n'),
      true,
    );
  });
});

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

  it('exports from Exact Speech into voice-exact without wiping script voice', async () => {
    process.env.APEXPLAIN_TTS = 'mock';
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-export-exact-'));
    const exactDir = path.join(tmp, 'demo');
    assert.equal(run(['init', exactDir, '--title', 'Exact speech export']).status, 0);
    await makeVoiceOnly(exactDir, { log: () => {} });
    const scriptVoice = path.join(exactDir, 'build', 'voice');
    assert.ok(fs.existsSync(scriptVoice));

    const exactPath = path.join(exactDir, 'exact-speech.md');
    // Starter video.json ships Speakers host/guest — cast markup must cover every id.
    fs.writeFileSync(
      exactPath,
      `# Exact\n\n## intro {speaker=host}\n[calm, clear] Exact wording only. [pause]\n\n## main\n@host: Second beat with feeling.\n@guest: A reply from the guest.\n\n## outro {speaker=host}\nDone.\n`,
    );
    assert.equal(exactSpeechIsActive(fs.readFileSync(exactPath, 'utf8')), true);

    const result = await exportScriptWav(exactDir, {
      speechSource: 'exact',
      log: () => {},
    });
    assert.equal(result.ok, true);
    assert.equal(result.speechSource, 'exact');
    assert.ok(fs.existsSync(path.join(exactDir, 'build', 'voice-exact')));
    assert.ok(fs.existsSync(scriptVoice), 'script.md voice cache must remain');
  });
});
