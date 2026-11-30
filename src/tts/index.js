/**
 * Language-aware TTS loader.
 * Default: en→Kokoro, zh-HK→Vocello, zh-CN→Drama.
 * Settings engines.* can select Drama for en / zh-HK.
 */
import { ApexError } from '../errors.js';
import { loadTTS as loadKokoro, TTS_MODEL, ttsDtype } from '../models.js';
import { loadTtsSettings, resolveTtsEngine } from './config.js';
import {
  createDramaWorker,
  DRAMA_ENGINE,
  DRAMA_MODEL,
  probeDrama,
  probeDramaServer,
  probeMlxAudio,
} from './drama.js';
import { VOCELLO_ENGINE, createVocelloWorker } from './vocello.js';

async function loadDramaEngine(video, ttsCfg, log) {
  const lang = video.lang || 'en';
  if (process.env.APEXPLAIN_TTS !== 'mock') {
    const weights = probeDrama();
    if (!weights.ok) {
      throw new ApexError(`Drama weights missing: ${weights.detail}`, {
        code: 'drama_missing',
        rule: 'weights',
        hint: weights.fix || 'npm run setup:drama',
      });
    }
    const preferHttp =
      String(process.env.APEXPLAIN_DRAMA_BACKEND || ttsCfg.drama?.backend || '')
        .trim()
        .toLowerCase() === 'http';
    const baseUrl = ttsCfg.drama?.baseUrl;
    const server = await probeDramaServer(baseUrl, { timeoutMs: 1200 });
    if (preferHttp && !server.ok) {
      throw new ApexError(`Drama server not ready: ${server.detail}`, {
        code: 'drama_server',
        rule: 'health',
        hint: server.fix || 'npm run drama:serve',
      });
    }
    if (!server.ok) {
      const mlx = probeMlxAudio();
      if (!mlx.ok) {
        throw new ApexError(`Drama MLX runtime missing: ${mlx.detail}`, {
          code: 'drama_mlx',
          rule: 'runtime',
          hint: mlx.fix || 'pip install -U "mlx-audio>=0.6.2"',
        });
      }
    }
  }
  log(`loading Drama 3 MLX (${lang})…`);
  const worker = createDramaWorker({ log, settings: ttsCfg, videoLang: lang });
  return {
    engine: DRAMA_ENGINE,
    model: DRAMA_MODEL,
    dtype: process.env.APEXPLAIN_TTS === 'mock' ? 'mock' : 'mlx-4bit',
    ttsSettings: ttsCfg,
    baseUrl: worker.baseUrl,
    async generate(text, opts) {
      return worker.generate(text, opts);
    },
    async generateMany(texts, opts) {
      return worker.generateMany(texts, opts);
    },
    async close() {
      await worker.close();
    },
  };
}

function loadVocelloEngine(video, ttsCfg, log) {
  log('loading Vocello (zh-HK / Cantonese design)…');
  const worker = createVocelloWorker({ log, settings: ttsCfg });
  return {
    engine: worker.engine || VOCELLO_ENGINE,
    model: VOCELLO_ENGINE,
    dtype: process.env.APEXPLAIN_TTS === 'mock' ? 'mock' : 'mlx',
    ttsSettings: ttsCfg,
    design: worker.design,
    async generate(text, opts) {
      return worker.generate(text, opts);
    },
    async generateMany(texts, opts) {
      if (typeof worker.generateMany === 'function') {
        return worker.generateMany(texts, opts);
      }
      const out = [];
      for (const t of texts || []) out.push(await worker.generate(t, opts));
      return out;
    },
    async close() {
      await worker.close();
    },
  };
}

async function loadKokoroEngine(video, ttsCfg, log) {
  const tts = await loadKokoro({ log });
  const defaultVoice = ttsCfg.kokoro.voice;
  const defaultSpeed = ttsCfg.kokoro.speed;
  return {
    engine: 'kokoro',
    model: TTS_MODEL,
    dtype: process.env.APEXPLAIN_TTS === 'mock' ? 'mock' : ttsDtype(),
    ttsSettings: ttsCfg,
    async generate(text, opts = {}) {
      const voice = opts.voice || video.voice || defaultVoice;
      const speed = opts.speed != null ? opts.speed : defaultSpeed;
      return tts.generate(text, { ...opts, voice, speed });
    },
    async generateMany(texts, opts = {}) {
      const out = [];
      for (const t of texts || []) out.push(await this.generate(t, opts));
      return out;
    },
    async close() {},
  };
}

export async function loadSpeechEngine(video, { log = () => {}, settings } = {}) {
  const ttsCfg = settings || loadTtsSettings();
  const lang = video.lang || 'en';
  const engine = resolveTtsEngine(lang, ttsCfg);

  if (engine === 'drama') return loadDramaEngine(video, ttsCfg, log);
  if (engine === 'vocello') return loadVocelloEngine(video, ttsCfg, log);
  return loadKokoroEngine(video, ttsCfg, log);
}
