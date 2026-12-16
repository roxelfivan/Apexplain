/**
 * TTS / narration voice settings — Kokoro (en), Vocello (zh-HK), Drama 3 (en/zh-HK/zh-CN).
 * Stored at ~/.config/apexplain/tts.json (mode 0600).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from '../errors.js';
import { configDir } from '../llm/config.js';
import { isBuiltinDramaVoice, listDramaVoices } from './drama-voices.js';

export const DEFAULT_DRAMA_BASE_URL = 'http://127.0.0.1:8000';

export function normalizeDramaBaseUrl(raw) {
  let s = String(raw || DEFAULT_DRAMA_BASE_URL).trim();
  if (!s) s = DEFAULT_DRAMA_BASE_URL;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if (!u.hostname) throw new Error('no host');
    return `${u.protocol}//${u.host}`;
  } catch {
    return DEFAULT_DRAMA_BASE_URL;
  }
}

/** Kokoro voice ids (rates live in timeline.js; keep the picker list here). */
export const KOKORO_VOICES = [
  'af_heart',
  'af_bella',
  'af_nicole',
  'af_aoede',
  'af_kore',
  'af_sarah',
  'af_nova',
  'af_alloy',
  'af_jessica',
  'af_river',
  'af_sky',
  'am_michael',
  'am_fenrir',
  'am_puck',
  'am_echo',
  'am_eric',
  'am_liam',
  'am_onyx',
  'am_santa',
  'am_adam',
  'bf_emma',
  'bf_alice',
  'bf_lily',
  'bf_isabella',
  'bm_george',
  'bm_fable',
  'bm_lewis',
  'bm_daniel',
];

export const VOCELLO_LANGUAGES = ['chinese', 'auto', 'english'];

export const DRAMA_LANGUAGES = ['auto', 'en', 'zh-CN', 'zh-HK'];

export const ENGINE_BY_LANG = {
  en: ['kokoro', 'drama'],
  'zh-HK': ['vocello', 'drama'],
  'zh-CN': ['drama'],
};

export const DEFAULT_VOCELLO_BRIEF =
  'A clear adult male Hong Kong Cantonese narrator, warm and natural. Speak fluent 粵語 (Cantonese) only — never Mandarin / 普通話.';

export const DEFAULT_TTS = {
  engines: {
    en: 'kokoro',
    'zh-HK': 'vocello',
    'zh-CN': 'drama',
  },
  drama: {
    baseUrl: DEFAULT_DRAMA_BASE_URL,
    language: 'auto',
    /** none | mtr-cantonese | lam-suet | hk-shaonv | jia-lan | chihaya-anon | user library slug */
    voice: 'none',
    referenceId: '',
    refAudio: '',
    refText: '',
    /** User-imported clones: { [id]: { label, refAudio, refText } } */
    voices: {},
  },
  vocello: {
    voiceBrief: DEFAULT_VOCELLO_BRIEF,
    seed: 42,
    delivery: 'Speak in Hong Kong Cantonese (粵語). Clear explainer pacing. Do not use Mandarin.',
    language: 'chinese',
  },
  kokoro: {
    voice: 'af_heart',
    speed: 1,
  },
};

/** Default video.json voice for a language (before per-engine settings). */
export function defaultVoiceForLang(lang) {
  if (lang === 'zh-CN') return 'drama';
  if (lang === 'zh-HK') return 'vocello';
  return DEFAULT_TTS.kokoro.voice;
}

export function ttsSettingsPath() {
  return path.join(configDir(), 'tts.json');
}

function clampSeed(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return DEFAULT_TTS.vocello.seed;
  const i = Math.trunc(x);
  if (i < 0) return 0;
  if (i > Number.MAX_SAFE_INTEGER) return DEFAULT_TTS.vocello.seed;
  return i;
}

function clampSpeed(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 1;
  return Math.min(2, Math.max(0.5, Math.round(x * 100) / 100));
}

function normalizeEngine(lang, raw) {
  const allowed = ENGINE_BY_LANG[lang] || ['kokoro'];
  const v = String(raw || '').trim().toLowerCase();
  if (allowed.includes(v)) return v;
  return DEFAULT_TTS.engines[lang] || allowed[0];
}

export function resolveTtsEngine(lang, cfg = loadTtsSettings()) {
  const l = lang || 'en';
  if (l === 'zh-CN') return 'drama';
  const engines = cfg.engines || DEFAULT_TTS.engines;
  return normalizeEngine(l, engines[l]);
}

/**
 * Prefer Speakers-tab Drama/Kokoro assignments over a single-voice Vocello setting.
 * Speakers tab only maps Kokoro/Drama clones — when those are set, TTS must use that engine
 * so voice generation stays confined to the Speakers map.
 */
export function speakersPreferEngine(video, cfg = loadTtsSettings()) {
  const speakers = video?.speakers;
  if (!speakers || typeof speakers !== 'object' || Array.isArray(speakers)) return null;
  const entries = Object.values(speakers);
  if (!entries.length) return null;
  const hasDrama = entries.some((e) => {
    const d = String(e?.drama || '').trim().toLowerCase();
    return d && d !== 'none';
  });
  const hasKokoro = entries.some((e) => String(e?.kokoro || e?.voice || '').trim());
  const lang = video?.lang || 'en';
  const allowed = ENGINE_BY_LANG[lang] || ['kokoro'];
  if (hasDrama && allowed.includes('drama')) return 'drama';
  if (hasKokoro && allowed.includes('kokoro')) return 'kokoro';
  return null;
}

/** Project TTS engine: Speakers-tab voice maps win over Settings Vocello when applicable. */
export function resolveProjectTtsEngine(video, cfg = loadTtsSettings()) {
  const preferred = speakersPreferEngine(video, cfg);
  if (preferred) return preferred;
  return resolveTtsEngine(video?.lang || 'en', cfg);
}

export function normalizeTtsSettings(raw = {}) {
  const vIn = raw.vocello && typeof raw.vocello === 'object' ? raw.vocello : {};
  const kIn = raw.kokoro && typeof raw.kokoro === 'object' ? raw.kokoro : {};
  const dIn = raw.drama && typeof raw.drama === 'object' ? raw.drama : {};
  const eIn = raw.engines && typeof raw.engines === 'object' ? raw.engines : {};

  let voiceBrief =
    typeof vIn.voiceBrief === 'string' && vIn.voiceBrief.trim()
      ? vIn.voiceBrief.trim()
      : DEFAULT_TTS.vocello.voiceBrief;
  if (voiceBrief.length > 500) voiceBrief = voiceBrief.slice(0, 500);

  let language = String(vIn.language || DEFAULT_TTS.vocello.language).trim().toLowerCase();
  if (!VOCELLO_LANGUAGES.includes(language)) language = 'chinese';

  let delivery = typeof vIn.delivery === 'string' ? vIn.delivery.trim() : '';
  if (delivery.length > 500) delivery = delivery.slice(0, 500);

  let voice =
    typeof kIn.voice === 'string' && kIn.voice.trim() ? kIn.voice.trim() : DEFAULT_TTS.kokoro.voice;
  if (!KOKORO_VOICES.includes(voice)) voice = DEFAULT_TTS.kokoro.voice;

  let dramaLanguage = String(dIn.language || DEFAULT_TTS.drama.language).trim();
  if (dramaLanguage.toLowerCase() === 'auto') dramaLanguage = 'auto';
  else if (!DRAMA_LANGUAGES.includes(dramaLanguage)) dramaLanguage = 'auto';

  let dramaVoice = String(dIn.voice || DEFAULT_TTS.drama.voice).trim().toLowerCase();
  if (!dramaVoice) dramaVoice = 'none';
  // Allow presets, custom, and library slugs
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(dramaVoice)) {
    dramaVoice = 'none';
  }
  let dramaReferenceId = typeof dIn.referenceId === 'string' ? dIn.referenceId.trim() : '';
  if (dramaReferenceId.length > 128) dramaReferenceId = dramaReferenceId.slice(0, 128);
  let dramaRefAudio = typeof dIn.refAudio === 'string' ? dIn.refAudio.trim() : '';
  if (dramaRefAudio.length > 1024) dramaRefAudio = dramaRefAudio.slice(0, 1024);
  let dramaRefText = typeof dIn.refText === 'string' ? dIn.refText.trim() : '';
  if (dramaRefText.length > 4000) dramaRefText = dramaRefText.slice(0, 4000);

  const voicesIn = dIn.voices && typeof dIn.voices === 'object' ? dIn.voices : {};
  const voices = {};
  for (const [rawId, rawEntry] of Object.entries(voicesIn)) {
    const id = String(rawId || '')
      .trim()
      .toLowerCase();
    if (!id || isBuiltinDramaVoice(id) || id === 'custom' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) {
      continue;
    }
    const entry = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
    let label = typeof entry.label === 'string' ? entry.label.trim() : id;
    if (label.length > 80) label = label.slice(0, 80);
    let refAudio = typeof entry.refAudio === 'string' ? entry.refAudio.trim() : '';
    if (refAudio.length > 1024) refAudio = refAudio.slice(0, 1024);
    let refText = typeof entry.refText === 'string' ? entry.refText.trim() : '';
    if (refText.length > 4000) refText = refText.slice(0, 4000);
    voices[id] = { label: label || id, refAudio, refText };
    if (Object.keys(voices).length >= 12) break;
  }

  return {
    engines: {
      en: normalizeEngine('en', eIn.en ?? DEFAULT_TTS.engines.en),
      'zh-HK': normalizeEngine('zh-HK', eIn['zh-HK'] ?? DEFAULT_TTS.engines['zh-HK']),
      'zh-CN': 'drama',
    },
    drama: {
      baseUrl: normalizeDramaBaseUrl(dIn.baseUrl || DEFAULT_TTS.drama.baseUrl),
      language: dramaLanguage,
      voice: dramaVoice,
      referenceId: dramaReferenceId,
      refAudio: dramaRefAudio,
      refText: dramaRefText,
      voices,
    },
    vocello: {
      voiceBrief,
      seed: clampSeed(vIn.seed ?? DEFAULT_TTS.vocello.seed),
      delivery,
      language,
    },
    kokoro: {
      voice,
      speed: clampSpeed(kIn.speed ?? DEFAULT_TTS.kokoro.speed),
    },
  };
}

/** Apply env overrides (win over file). */
export function applyTtsEnvOverrides(cfg) {
  const next = {
    engines: { ...cfg.engines },
    drama: { ...cfg.drama, voices: { ...(cfg.drama?.voices || {}) } },
    vocello: { ...cfg.vocello },
    kokoro: { ...cfg.kokoro },
  };
  if (process.env.APEXPLAIN_VOCELLO_BRIEF?.trim()) {
    next.vocello.voiceBrief = process.env.APEXPLAIN_VOCELLO_BRIEF.trim().slice(0, 500);
  }
  if (process.env.APEXPLAIN_VOCELLO_LANGUAGE?.trim()) {
    const lang = process.env.APEXPLAIN_VOCELLO_LANGUAGE.trim().toLowerCase();
    if (VOCELLO_LANGUAGES.includes(lang)) next.vocello.language = lang;
  }
  if (process.env.APEXPLAIN_VOCELLO_DELIVERY != null) {
    next.vocello.delivery = String(process.env.APEXPLAIN_VOCELLO_DELIVERY).trim().slice(0, 500);
  }
  if (process.env.APEXPLAIN_VOCELLO_SEED != null && process.env.APEXPLAIN_VOCELLO_SEED !== '') {
    next.vocello.seed = clampSeed(process.env.APEXPLAIN_VOCELLO_SEED);
  }
  if (process.env.APEXPLAIN_KOKORO_VOICE?.trim()) {
    const v = process.env.APEXPLAIN_KOKORO_VOICE.trim();
    if (KOKORO_VOICES.includes(v)) next.kokoro.voice = v;
  }
  if (process.env.APEXPLAIN_KOKORO_SPEED != null && process.env.APEXPLAIN_KOKORO_SPEED !== '') {
    next.kokoro.speed = clampSpeed(process.env.APEXPLAIN_KOKORO_SPEED);
  }
  if (process.env.APEXPLAIN_DRAMA_BASE_URL?.trim()) {
    next.drama.baseUrl = normalizeDramaBaseUrl(process.env.APEXPLAIN_DRAMA_BASE_URL);
  }
  if (process.env.APEXPLAIN_DRAMA_LANGUAGE?.trim()) {
    const lang = process.env.APEXPLAIN_DRAMA_LANGUAGE.trim();
    if (lang.toLowerCase() === 'auto' || DRAMA_LANGUAGES.includes(lang)) {
      next.drama.language = lang.toLowerCase() === 'auto' ? 'auto' : lang;
    }
  }
  if (process.env.APEXPLAIN_DRAMA_VOICE?.trim()) {
    next.drama.voice = process.env.APEXPLAIN_DRAMA_VOICE.trim().toLowerCase();
  }
  if (process.env.APEXPLAIN_DRAMA_REF_AUDIO?.trim()) {
    next.drama.refAudio = process.env.APEXPLAIN_DRAMA_REF_AUDIO.trim();
  }
  if (process.env.APEXPLAIN_DRAMA_REF_TEXT != null) {
    next.drama.refText = String(process.env.APEXPLAIN_DRAMA_REF_TEXT).trim().slice(0, 4000);
  }
  if (process.env.APEXPLAIN_DRAMA_REFERENCE_ID?.trim()) {
    next.drama.referenceId = process.env.APEXPLAIN_DRAMA_REFERENCE_ID.trim().slice(0, 128);
  }
  if (process.env.APEXPLAIN_TTS_ENGINE_EN?.trim()) {
    next.engines.en = normalizeEngine('en', process.env.APEXPLAIN_TTS_ENGINE_EN);
  }
  if (process.env.APEXPLAIN_TTS_ENGINE_ZH_HK?.trim()) {
    next.engines['zh-HK'] = normalizeEngine('zh-HK', process.env.APEXPLAIN_TTS_ENGINE_ZH_HK);
  }
  return next;
}

export function loadTtsSettings() {
  const file = ttsSettingsPath();
  let fromFile = {};
  try {
    if (fs.existsSync(file)) {
      fromFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (e) {
    throw new ApexError(`tts.json is not valid JSON: ${e.message}`, {
      code: 'bad_json',
      path: file,
      rule: 'json',
    });
  }
  return applyTtsEnvOverrides(normalizeTtsSettings(fromFile));
}

export function saveTtsSettings(partial = {}) {
  let fromFile = {};
  const file = ttsSettingsPath();
  try {
    if (fs.existsSync(file)) fromFile = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    fromFile = {};
  }
  const base = normalizeTtsSettings(fromFile);
  const next = normalizeTtsSettings({
    engines: { ...base.engines, ...(partial.engines || {}) },
    drama: { ...base.drama, ...(partial.drama || {}) },
    vocello: { ...base.vocello, ...(partial.vocello || {}) },
    kokoro: { ...base.kokoro, ...(partial.kokoro || {}) },
  });
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true });
  const body = {
    engines: next.engines,
    drama: next.drama,
    vocello: next.vocello,
    kokoro: next.kokoro,
  };
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n', { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
  return applyTtsEnvOverrides(next);
}

export function publicTtsSettings(cfg = loadTtsSettings()) {
  const listed = listDramaVoices(cfg.drama || {});
  return {
    engines: { ...cfg.engines },
    drama: {
      ...cfg.drama,
      voices: { ...(cfg.drama.voices || {}) },
    },
    vocello: { ...cfg.vocello },
    kokoro: { ...cfg.kokoro },
    kokoroVoices: KOKORO_VOICES.slice(),
    vocelloLanguages: VOCELLO_LANGUAGES.slice(),
    dramaLanguages: DRAMA_LANGUAGES.slice(),
    dramaVoices: listed.map((v) => ({
      id: v.id,
      label: v.label,
      builtin: !!v.builtin,
      ready: !!v.ready,
      duration: v.duration || 0,
      refText: v.refText || '',
    })),
    engineOptions: {
      en: ENGINE_BY_LANG.en.slice(),
      'zh-HK': ENGINE_BY_LANG['zh-HK'].slice(),
      'zh-CN': ENGINE_BY_LANG['zh-CN'].slice(),
    },
  };
}

/** Fingerprint for voice cache invalidation when Settings change. */
export function ttsCacheFingerprint(cfg = loadTtsSettings()) {
  const voices = cfg.drama?.voices || {};
  const library = Object.keys(voices)
    .sort()
    .map((id) => {
      const v = voices[id] || {};
      return [id, v.label || '', v.refAudio || '', v.refText || ''];
    });
  return {
    engines: { ...cfg.engines },
    dramaBaseUrl: cfg.drama.baseUrl,
    dramaLanguage: cfg.drama.language,
    dramaVoice: cfg.drama.voice || 'none',
    dramaReferenceId: cfg.drama.referenceId || '',
    dramaRefAudio: cfg.drama.refAudio || '',
    dramaRefText: cfg.drama.refText || '',
    dramaVoicesLibrary: library,
    vocelloBrief: cfg.vocello.voiceBrief,
    vocelloSeed: cfg.vocello.seed,
    vocelloDelivery: cfg.vocello.delivery || '',
    vocelloLanguage: cfg.vocello.language,
    kokoroVoice: cfg.kokoro.voice,
    kokoroSpeed: cfg.kokoro.speed,
  };
}
