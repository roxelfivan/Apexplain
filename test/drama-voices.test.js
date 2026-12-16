import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { writeWav } from '../src/wav.js';
import {
  deleteDramaVoice,
  importDramaVoice,
  listDramaVoices,
  renameDramaVoice,
  resolveDramaSpeaker,
  resolveDramaVoiceClone,
  slugifyDramaVoiceId,
} from '../src/tts/drama-voices.js';
import {
  loadTtsSettings,
  normalizeTtsSettings,
  publicTtsSettings,
  saveTtsSettings,
  ttsCacheFingerprint,
} from '../src/tts/config.js';

const prevConfig = process.env.APEXPLAIN_CONFIG;
const prevCache = process.env.APEXPLAIN_CACHE;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-voices-'));

before(() => {
  process.env.APEXPLAIN_CONFIG = path.join(tmp, 'config');
  process.env.APEXPLAIN_CACHE = path.join(tmp, 'cache');
  fs.mkdirSync(process.env.APEXPLAIN_CONFIG, { recursive: true });
  fs.mkdirSync(process.env.APEXPLAIN_CACHE, { recursive: true });
});

after(() => {
  if (prevConfig == null) delete process.env.APEXPLAIN_CONFIG;
  else process.env.APEXPLAIN_CONFIG = prevConfig;
  if (prevCache == null) delete process.env.APEXPLAIN_CACHE;
  else process.env.APEXPLAIN_CACHE = prevCache;
});

function makeWavBuffer(seconds = 3, rate = 44100) {
  const n = Math.floor(rate * seconds);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = Math.sin(i / 40) * 0.2;
  const file = path.join(tmp, `src-${seconds}.wav`);
  writeWav(file, samples, rate);
  return fs.readFileSync(file);
}

describe('drama voice library', () => {
  it('slugifies voice ids', () => {
    assert.equal(slugifyDramaVoiceId('Narrator One'), 'narrator-one');
    assert.throws(() => slugifyDramaVoiceId('none'));
    assert.throws(() => slugifyDramaVoiceId('lam-suet'));
  });

  it('lists built-in Fish clone presets', () => {
    const listed = listDramaVoices({});
    assert.ok(listed.some((v) => v.id === 'mtr-cantonese' && v.builtin));
    assert.ok(listed.some((v) => v.id === 'lam-suet' && v.builtin && v.label === '林雪'));
    assert.ok(listed.some((v) => v.id === 'hk-shaonv' && v.builtin && v.label === '香港少女'));
    assert.ok(listed.some((v) => v.id === 'jia-lan' && v.builtin && v.label === '嘉岚3.0'));
    assert.ok(listed.some((v) => v.id === 'chihaya-anon' && v.builtin && v.label === '千早爱音'));
    assert.throws(() => slugifyDramaVoiceId('hk-shaonv'));
    assert.throws(() => slugifyDramaVoiceId('jia-lan'));
    assert.throws(() => slugifyDramaVoiceId('chihaya-anon'));
  });

  it('imports, lists, renames, resolves, and deletes a custom voice', () => {
    const buf = makeWavBuffer(3);
    const imported = importDramaVoice({
      name: 'Narrator',
      label: 'Narrator',
      filename: 'ref.wav',
      refText: 'Hello from the reference clip.',
      buffer: buf,
      dramaCfg: { voices: {} },
    });
    assert.equal(imported.id, 'narrator');
    assert.ok(fs.existsSync(imported.refAudio));
    assert.equal(imported.refText, 'Hello from the reference clip.');

    saveTtsSettings({
      drama: {
        voice: imported.id,
        voices: {
          [imported.id]: {
            label: imported.label,
            refAudio: imported.refAudio,
            refText: imported.refText,
          },
        },
      },
    });

    const cfg = loadTtsSettings();
    assert.equal(cfg.drama.voice, 'narrator');
    const listed = listDramaVoices(cfg.drama);
    assert.ok(listed.some((v) => v.id === 'narrator' && v.ready));

    const pub = publicTtsSettings(cfg);
    assert.ok(pub.dramaVoices.some((v) => v.id === 'narrator'));

    const clone = resolveDramaVoiceClone(cfg.drama);
    assert.equal(clone.voiceId, 'narrator');
    assert.equal(clone.refAudio, imported.refAudio);
    assert.match(clone.refText, /Hello/);

    const speaker = resolveDramaSpeaker('narrator', cfg.drama);
    assert.equal(speaker.refAudio, imported.refAudio);

    renameDramaVoice('narrator', 'Lead narrator');
    const renamed = listDramaVoices(loadTtsSettings().drama).find((v) => v.id === 'narrator');
    // rename updates meta on disk; list prefers tts.json label unless refreshed
    assert.ok(renamed);

    const fpA = ttsCacheFingerprint(normalizeTtsSettings({ drama: { voice: 'none', voices: {} } }));
    const fpB = ttsCacheFingerprint(cfg);
    assert.notDeepEqual(fpA.dramaVoicesLibrary, fpB.dramaVoicesLibrary);

    deleteDramaVoice('narrator');
    assert.ok(!fs.existsSync(imported.refAudio));
    saveTtsSettings({ drama: { voice: 'none', voices: {} } });
  });

  it('rejects empty transcript and missing audio for active speaker', () => {
    assert.throws(
      () =>
        importDramaVoice({
          name: 'bad',
          buffer: makeWavBuffer(2),
          refText: '',
          dramaCfg: { voices: {} },
        }),
      /transcript/i,
    );
    assert.throws(
      () => resolveDramaSpeaker('missing-voice', { voice: 'missing-voice', voices: {} }),
      /no local reference/i,
    );
  });
});
