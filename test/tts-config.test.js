import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  DEFAULT_VOCELLO_BRIEF,
  loadTtsSettings,
  normalizeTtsSettings,
  publicTtsSettings,
  resolveTtsEngine,
  saveTtsSettings,
  ttsCacheFingerprint,
} from '../src/tts/config.js';
import { vocelloDesignArgvForTests as designArgv } from '../src/tts/vocello.js';

const prevConfig = process.env.APEXPLAIN_CONFIG;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-tts-'));

before(() => {
  process.env.APEXPLAIN_CONFIG = tmp;
  delete process.env.APEXPLAIN_VOCELLO_BRIEF;
  delete process.env.APEXPLAIN_VOCELLO_SEED;
  delete process.env.APEXPLAIN_VOCELLO_DELIVERY;
  delete process.env.APEXPLAIN_VOCELLO_LANGUAGE;
  delete process.env.APEXPLAIN_KOKORO_VOICE;
  delete process.env.APEXPLAIN_KOKORO_SPEED;
  delete process.env.APEXPLAIN_DRAMA_BASE_URL;
  delete process.env.APEXPLAIN_TTS_ENGINE_EN;
  delete process.env.APEXPLAIN_TTS_ENGINE_ZH_HK;
});

after(() => {
  if (prevConfig == null) delete process.env.APEXPLAIN_CONFIG;
  else process.env.APEXPLAIN_CONFIG = prevConfig;
});

describe('tts settings', () => {
  it('defaults to Cantonese-locked brief and seed 42', () => {
    const cfg = loadTtsSettings();
    assert.equal(cfg.vocello.seed, 42);
    assert.equal(cfg.vocello.language, 'chinese');
    assert.match(cfg.vocello.voiceBrief, /粵語|Cantonese/);
    assert.equal(cfg.kokoro.voice, 'af_heart');
    assert.equal(cfg.engines.en, 'kokoro');
    assert.equal(cfg.engines['zh-HK'], 'vocello');
    assert.equal(cfg.engines['zh-CN'], 'drama');
    assert.match(cfg.drama.baseUrl, /^http:\/\/127\.0\.0\.1:8000$/);
    assert.equal(cfg.drama.voice, 'none');
    assert.ok(publicTtsSettings(cfg).kokoroVoices.includes('af_heart'));
    assert.ok(publicTtsSettings(cfg).kokoroVoices.includes('af_sky'));
    assert.ok(publicTtsSettings(cfg).kokoroVoices.includes('bm_daniel'));
    assert.equal(publicTtsSettings(cfg).kokoroVoices.length, 28);
    assert.ok(publicTtsSettings(cfg).dramaVoices.some((v) => v.id === 'mtr-cantonese'));
    assert.ok(publicTtsSettings(cfg).dramaVoices.some((v) => v.id === 'lam-suet'));
    assert.ok(publicTtsSettings(cfg).dramaVoices.some((v) => v.id === 'hk-shaonv'));
    assert.ok(publicTtsSettings(cfg).dramaVoices.some((v) => v.id === 'jia-lan'));
    assert.ok(publicTtsSettings(cfg).dramaVoices.some((v) => v.id === 'chihaya-anon'));
    assert.equal(resolveTtsEngine('zh-CN', cfg), 'drama');
  });

  it('saves and reloads tts.json at 0600', () => {
    const saved = saveTtsSettings({
      engines: { en: 'drama', 'zh-HK': 'drama' },
      drama: { baseUrl: 'http://127.0.0.1:9000', language: 'zh-CN' },
      vocello: {
        voiceBrief: 'Female HK Cantonese narrator, 粵語 only',
        seed: 99,
        delivery: 'Calm',
        language: 'chinese',
      },
      kokoro: { voice: 'am_michael', speed: 1.1 },
    });
    assert.equal(saved.vocello.seed, 99);
    assert.equal(saved.kokoro.voice, 'am_michael');
    assert.equal(saved.engines.en, 'drama');
    assert.equal(saved.drama.baseUrl, 'http://127.0.0.1:9000');
    const file = path.join(tmp, 'tts.json');
    assert.ok(fs.existsSync(file));
    const mode = fs.statSync(file).mode & 0o777;
    assert.equal(mode, 0o600);
    const again = loadTtsSettings();
    assert.equal(again.vocello.seed, 99);
    assert.equal(again.kokoro.voice, 'am_michael');
    assert.equal(again.engines['zh-HK'], 'drama');
  });

  it('env overrides win over file', () => {
    process.env.APEXPLAIN_VOCELLO_SEED = '7';
    process.env.APEXPLAIN_VOCELLO_BRIEF = 'Env brief 粵語';
    try {
      const cfg = loadTtsSettings();
      assert.equal(cfg.vocello.seed, 7);
      assert.equal(cfg.vocello.voiceBrief, 'Env brief 粵語');
    } finally {
      delete process.env.APEXPLAIN_VOCELLO_SEED;
      delete process.env.APEXPLAIN_VOCELLO_BRIEF;
    }
  });

  it('fingerprint changes when seed changes', () => {
    const a = ttsCacheFingerprint(normalizeTtsSettings({ vocello: { seed: 1 } }));
    const b = ttsCacheFingerprint(normalizeTtsSettings({ vocello: { seed: 2 } }));
    assert.notEqual(a.vocelloSeed, b.vocelloSeed);
  });

  it('fingerprint includes drama baseUrl and engines', () => {
    const a = ttsCacheFingerprint(
      normalizeTtsSettings({ drama: { baseUrl: 'http://127.0.0.1:8000' }, engines: { en: 'kokoro' } }),
    );
    const b = ttsCacheFingerprint(
      normalizeTtsSettings({ drama: { baseUrl: 'http://127.0.0.1:8001' }, engines: { en: 'drama' } }),
    );
    assert.notEqual(a.dramaBaseUrl, b.dramaBaseUrl);
    assert.notEqual(a.engines.en, b.engines.en);
  });

  it('persists Drama MTR voice clone settings', () => {
    const saved = saveTtsSettings({
      drama: { voice: 'mtr-cantonese', language: 'zh-HK' },
      engines: { 'zh-HK': 'drama' },
    });
    assert.equal(saved.drama.voice, 'mtr-cantonese');
    assert.equal(saved.engines['zh-HK'], 'drama');
    const again = loadTtsSettings();
    assert.equal(again.drama.voice, 'mtr-cantonese');
    const fpNone = ttsCacheFingerprint(normalizeTtsSettings({ drama: { voice: 'none' } }));
    const fpMtr = ttsCacheFingerprint(normalizeTtsSettings({ drama: { voice: 'mtr-cantonese' } }));
    assert.notEqual(fpNone.dramaVoice, fpMtr.dramaVoice);
  });
});

describe('vocello design argv', () => {
  it('includes seed, brief, language, and delivery', () => {
    const args = designArgv({
      text: '你好',
      out: '/tmp/x.wav',
      brief: DEFAULT_VOCELLO_BRIEF,
      language: 'chinese',
      seed: 42,
      delivery: '粵語 only',
    });
    assert.ok(args.includes('--seed'));
    assert.equal(args[args.indexOf('--seed') + 1], '42');
    assert.ok(args.includes('--voice-brief'));
    assert.ok(args.includes('--delivery'));
    assert.equal(args[args.indexOf('--language') + 1], 'chinese');
  });
});
