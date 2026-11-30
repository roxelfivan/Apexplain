import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { writeWav } from '../src/wav.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-drama-'));
process.env.APEXPLAIN_CACHE = path.join(tmp, 'cache');
process.env.APEXPLAIN_CONFIG = path.join(tmp, 'config');
process.env.APEXPLAIN_TTS = 'mock';

const {
  createDramaWorker,
  EXPECTED_DRAMA_BYTES,
  getDramaDownloadStats,
  normalizeDramaBaseUrl,
  probeDrama,
} = await import('../src/tts/drama.js');
const { loadSpeechEngine } = await import('../src/tts/index.js');
const { resolveTtsEngine, saveTtsSettings } = await import('../src/tts/config.js');
const { readWavBuffer } = await import('../src/wav.js');

describe('drama TTS', () => {
  it('normalizes base URLs', () => {
    assert.equal(normalizeDramaBaseUrl('127.0.0.1:8000'), 'http://127.0.0.1:8000');
    assert.equal(normalizeDramaBaseUrl('http://localhost:9000/'), 'http://localhost:9000');
  });

  it('reports download stats for progress UI', () => {
    const s = getDramaDownloadStats();
    assert.equal(s.expectedBytes, EXPECTED_DRAMA_BYTES);
    assert.ok(s.pct >= 0 && s.pct <= 100);
    assert.equal(typeof s.resumable, 'boolean');
    assert.equal(typeof s.downloading, 'boolean');
  });

  it('mock worker returns audio samples', async () => {
    const worker = createDramaWorker({ videoLang: 'zh-CN' });
    const r = await worker.generate('你好世界');
    assert.ok(r.audio.length > 100);
    assert.equal(r.sampling_rate, 24000);
  });

  it('loadSpeechEngine uses drama for zh-CN under mock', async () => {
    saveTtsSettings({ engines: { en: 'kokoro', 'zh-HK': 'vocello', 'zh-CN': 'drama' } });
    assert.equal(resolveTtsEngine('zh-CN'), 'drama');
    const eng = await loadSpeechEngine({ lang: 'zh-CN' }, { log: () => {} });
    assert.equal(eng.engine, 'drama');
    const r = await eng.generate('测试');
    assert.ok(r.audio.length > 0);
    await eng.close();
  });

  it('readWavBuffer round-trips a tiny WAV', () => {
    const file = path.join(tmp, 't.wav');
    const samples = new Float32Array(240);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 10) * 0.2;
    writeWav(file, samples, 24000);
    const wav = readWavBuffer(fs.readFileSync(file));
    assert.equal(wav.sampleRate, 24000);
    assert.equal(wav.samples.length, 240);
  });

  it('probeDrama reports missing weights in empty cache', () => {
    const p = probeDrama();
    assert.equal(p.ok, false);
    assert.match(p.detail, /missing/i);
  });

  it('download pct stays below 100 until checkpoint is complete', () => {
    const s = getDramaDownloadStats();
    assert.equal(s.ready, false);
    assert.ok(s.pct < 100);
  });
});
