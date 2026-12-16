/**
 * Drama voice presets + user voice library (local clone refs for MLX / Omni).
 * Built-ins (MTR Cantonese, 林雪) use Fish Audio library ids + a cached sample for local cloning.
 * User imports live under ~/.cache/apexplain/voices/<slug>/ and tts.json drama.voices.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ApexError } from '../errors.js';
import { cacheRoot } from '../models.js';
import { asciiSlug } from '../slug.js';

const require = createRequire(import.meta.url);

export const DRAMA_VOICE_NONE = 'none';
export const DRAMA_VOICE_MTR = 'mtr-cantonese';
export const DRAMA_VOICE_LAM_SUET = 'lam-suet';
export const DRAMA_VOICE_HK_SHAONV = 'hk-shaonv';
export const DRAMA_VOICE_JIA_LAN = 'jia-lan';
export const DRAMA_VOICE_CHIHAYA_ANON = 'chihaya-anon';
export const MAX_USER_DRAMA_VOICES = 12;
export const MAX_REF_AUDIO_BYTES = 25 * 1024 * 1024;
/** Soft guidance / hard cap for reference duration (seconds). */
export const REF_AUDIO_SOFT_MIN_S = 2;
export const REF_AUDIO_SOFT_MAX_S = 30;
export const REF_AUDIO_HARD_MAX_S = 60;

export const DRAMA_VOICE_PRESETS = {
  [DRAMA_VOICE_NONE]: {
    id: DRAMA_VOICE_NONE,
    label: 'Default (no clone)',
    referenceId: '',
    refText: '',
    builtin: true,
  },
  [DRAMA_VOICE_MTR]: {
    id: DRAMA_VOICE_MTR,
    label: 'MTR Cantonese',
    referenceId: 'cd860b06748049c190fd0a6d2d92aeb6',
    fishUrl: 'https://fish.audio/m/cd860b06748049c190fd0a6d2d92aeb6/',
    /** Fallback transcript if Fish API is unreachable after first cache. */
    refText:
      '下一站，金鐘。乘客可以轉乘港島線、荃灣線 , 或南港島線。右邊嘅車門將會打開。金鐘，呢個係東鐵線嘅尾站，多謝乘搭港鐵。',
    builtin: true,
  },
  [DRAMA_VOICE_LAM_SUET]: {
    id: DRAMA_VOICE_LAM_SUET,
    label: '林雪',
    referenceId: 'a9237c8735574944a617e372b0edd61e',
    fishUrl: 'https://fish.audio/m/a9237c8735574944a617e372b0edd61e/',
    /** Fallback transcript if Fish API is unreachable after first cache. */
    refText:
      '喂喂，搞咩啊，你又迟到啦。等咗你成个钟头啦，仲唔快啲嚟。你睇下而家几点啊，下次早啲出门得唔得啊。',
    builtin: true,
  },
  [DRAMA_VOICE_HK_SHAONV]: {
    id: DRAMA_VOICE_HK_SHAONV,
    label: '香港少女',
    referenceId: '603fcce79ddf487194d9421d059aba0b',
    fishUrl: 'https://fish.audio/m/603fcce79ddf487194d9421d059aba0b/',
    refText:
      'Hello～大家好！我叫Kimi啊，係一个香港女仔嗯...今年就20歲啦，咁...平時就鍾意落老蘭飲酒啦，其實～，我都...成日同啲唔同嘅男仔去爆房嘅。啲friend都話我係一個性格開朗...，但係有少少姣嘅女仔，不過我唔係特登嘅，可能...係發自本能咯。我好鍾意人地，屌我嘅嗨，可能有少少性癮，講講下又有啲濕添！',
    builtin: true,
  },
  [DRAMA_VOICE_JIA_LAN]: {
    id: DRAMA_VOICE_JIA_LAN,
    label: '嘉岚3.0',
    referenceId: 'fbe02f8306fc4d3d915e9871722a39d5',
    fishUrl: 'https://fish.audio/m/fbe02f8306fc4d3d915e9871722a39d5/',
    refText:
      '我跟你们说啊，我之前玩那个手机游戏，你知道吗？就是那种很吓人的那种。然后我就，我我我特别害怕，但是又特别想玩，你们懂吗？就是那种又害怕又想尝试的感觉。然后我就一直在纠结要不要下载。',
    builtin: true,
  },
  [DRAMA_VOICE_CHIHAYA_ANON]: {
    id: DRAMA_VOICE_CHIHAYA_ANON,
    label: '千早爱音',
    referenceId: 'c5c17c9709384ba9a4b294662a2af0b1',
    fishUrl: 'https://fish.audio/m/c5c17c9709384ba9a4b294662a2af0b1/',
    refText:
      'みなさん、こんにちは！今日のライブに来てくださって、本当にありがとうございます！皆さんの応援のおかげで、私たちの夢がまた一歩前に進みました。これからも精一杯頑張りますので、応援よろしくお願いします！',
    builtin: true,
  },
};

const RESERVED_VOICE_IDS = new Set([...Object.keys(DRAMA_VOICE_PRESETS), 'custom']);

/** Built-in Fish clone presets (excludes default/no-clone). */
export function fishDramaVoicePresetIds() {
  return Object.keys(DRAMA_VOICE_PRESETS).filter(
    (id) => id !== DRAMA_VOICE_NONE && DRAMA_VOICE_PRESETS[id].referenceId,
  );
}

export function dramaVoicesRoot() {
  return path.join(cacheRoot(), 'voices');
}

export function dramaVoiceDir(voiceId) {
  return path.join(dramaVoicesRoot(), String(voiceId || '').trim());
}

export function dramaVoicePaths(voiceId) {
  const dir = dramaVoiceDir(voiceId);
  return {
    dir,
    wav: path.join(dir, 'reference.wav'),
    mp3: path.join(dir, 'reference.mp3'),
    text: path.join(dir, 'reference.txt'),
    meta: path.join(dir, 'meta.json'),
  };
}

function ffmpegBin() {
  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) return p;
  } catch {
    /* ignore */
  }
  return 'ffmpeg';
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

/**
 * Ensure local WAV + transcript for a preset (downloads from Fish public API once).
 */
export async function ensureDramaVoicePreset(voiceId, { log = () => {} } = {}) {
  const preset = DRAMA_VOICE_PRESETS[voiceId];
  if (!preset || voiceId === DRAMA_VOICE_NONE) {
    return { ok: true, voiceId: DRAMA_VOICE_NONE, refAudio: '', refText: '', referenceId: '' };
  }
  const paths = dramaVoicePaths(voiceId);
  fs.mkdirSync(paths.dir, { recursive: true });

  let refText = preset.refText || '';
  if (fs.existsSync(paths.text)) {
    refText = fs.readFileSync(paths.text, 'utf8').trim() || refText;
  }

  if (!fs.existsSync(paths.wav) || fs.statSync(paths.wav).size < 1024) {
    log(`Fetching Drama voice sample: ${preset.label}…`);
    const model = await fetchJson(`https://api.fish.audio/model/${preset.referenceId}`);
    const sample = (model.samples || [])[0];
    if (!sample?.audio) {
      throw new Error(`No sample audio for voice ${preset.referenceId}`);
    }
    if (sample.text) refText = String(sample.text).trim();
    const audioRes = await fetch(sample.audio);
    if (!audioRes.ok) throw new Error(`Sample download HTTP ${audioRes.status}`);
    const buf = Buffer.from(await audioRes.arrayBuffer());
    fs.writeFileSync(paths.mp3, buf);
    const ff = ffmpegBin();
    const r = spawnSync(
      ff,
      ['-y', '-i', paths.mp3, '-ac', '1', '-ar', '44100', paths.wav],
      { encoding: 'utf8' },
    );
    if (r.status !== 0 || !fs.existsSync(paths.wav)) {
      throw new Error(`ffmpeg convert failed: ${(r.stderr || r.error?.message || '').slice(0, 300)}`);
    }
    fs.writeFileSync(paths.text, `${refText}\n`, 'utf8');
    fs.writeFileSync(
      paths.meta,
      JSON.stringify(
        {
          id: preset.referenceId,
          title: preset.label,
          refText,
          source: model.title || preset.label,
          fetchedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    );
    log(`Cached voice ref → ${paths.wav}`);
  }

  if (!refText && fs.existsSync(paths.text)) {
    refText = fs.readFileSync(paths.text, 'utf8').trim();
  }

  return {
    ok: true,
    voiceId,
    label: preset.label,
    referenceId: preset.referenceId,
    refAudio: paths.wav,
    refText,
  };
}

export function isBuiltinDramaVoice(voiceId) {
  return Boolean(DRAMA_VOICE_PRESETS[String(voiceId || '').trim()]);
}

export function slugifyDramaVoiceId(raw) {
  const s = asciiSlug(raw, 40);
  if (!s || RESERVED_VOICE_IDS.has(s) || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(s)) {
    throw new ApexError('voice id must be a short slug (a-z, 0-9, hyphen)', {
      code: 'bad_drama_voice',
      path: 'drama.voices',
      rule: 'slug',
    });
  }
  return s;
}

function readMeta(paths) {
  try {
    if (fs.existsSync(paths.meta)) return JSON.parse(fs.readFileSync(paths.meta, 'utf8'));
  } catch {
    /* ignore */
  }
  return {};
}

function probeWavDurationSeconds(wavPath) {
  try {
    const buf = fs.readFileSync(wavPath);
    if (buf.length < 44) return 0;
    const rate = buf.readUInt32LE(24) || 44100;
    const channels = buf.readUInt16LE(22) || 1;
    const bits = buf.readUInt16LE(34) || 16;
    let dataSize = buf.readUInt32LE(40);
    const dataIdx = buf.indexOf(Buffer.from('data'));
    if (dataIdx >= 12 && dataIdx < buf.length - 8) {
      dataSize = buf.readUInt32LE(dataIdx + 4);
    }
    const bytesPerSec = (rate * channels * bits) / 8;
    if (!bytesPerSec) return 0;
    return dataSize / bytesPerSec;
  } catch {
    return 0;
  }
}

function normalizeRefAudioBuffer(buffer, destWav, { originalName = 'upload.bin' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 256) {
    throw new ApexError('reference audio is empty or too small', {
      code: 'bad_drama_voice',
      path: 'data',
      rule: 'required',
    });
  }
  if (buffer.length > MAX_REF_AUDIO_BYTES) {
    throw new ApexError(`reference audio exceeds ${MAX_REF_AUDIO_BYTES / (1024 * 1024)} MB`, {
      code: 'bad_drama_voice',
      path: 'data',
      rule: 'size',
    });
  }
  fs.mkdirSync(path.dirname(destWav), { recursive: true });
  const ext = path.extname(originalName || '').toLowerCase() || '.bin';
  const tmpIn = `${destWav}.src${ext}`;
  fs.writeFileSync(tmpIn, buffer);
  const ff = ffmpegBin();
  const r = spawnSync(
    ff,
    ['-y', '-i', tmpIn, '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', destWav],
    { encoding: 'utf8' },
  );
  try {
    fs.unlinkSync(tmpIn);
  } catch {
    /* ignore */
  }
  if (r.status !== 0 || !fs.existsSync(destWav) || fs.statSync(destWav).size < 1024) {
    throw new ApexError(`ffmpeg convert failed: ${(r.stderr || r.error?.message || '').slice(0, 300)}`, {
      code: 'bad_drama_voice',
      path: 'data',
      rule: 'ffmpeg',
    });
  }
  const duration = probeWavDurationSeconds(destWav);
  if (duration > REF_AUDIO_HARD_MAX_S) {
    try {
      fs.unlinkSync(destWav);
    } catch {
      /* ignore */
    }
    throw new ApexError(`reference audio longer than ${REF_AUDIO_HARD_MAX_S}s`, {
      code: 'bad_drama_voice',
      path: 'data',
      rule: 'duration',
    });
  }
  return { duration, path: destWav };
}

/**
 * Public list: builtins + user library entries from dramaCfg.voices / disk.
 */
export function listDramaVoices(dramaCfg = {}) {
  const voicesMap = dramaCfg.voices && typeof dramaCfg.voices === 'object' ? dramaCfg.voices : {};
  const out = [
    {
      id: DRAMA_VOICE_NONE,
      label: DRAMA_VOICE_PRESETS[DRAMA_VOICE_NONE].label,
      builtin: true,
      ready: true,
      refText: '',
      duration: 0,
    },
  ];
  for (const id of fishDramaVoicePresetIds()) {
    const preset = DRAMA_VOICE_PRESETS[id];
    const paths = dramaVoicePaths(id);
    const ready = fs.existsSync(paths.wav);
    const entry = {
      id,
      label: preset.label,
      builtin: true,
      ready,
      refText: preset.refText || '',
      duration: 0,
      fishUrl: preset.fishUrl,
    };
    if (ready) {
      entry.duration = probeWavDurationSeconds(paths.wav);
      if (fs.existsSync(paths.text)) entry.refText = fs.readFileSync(paths.text, 'utf8').trim();
    }
    out.push(entry);
  }

  const seen = new Set(out.map((v) => v.id));
  for (const [id, entry] of Object.entries(voicesMap)) {
    const voiceId = String(id || '').trim();
    if (!voiceId || seen.has(voiceId) || RESERVED_VOICE_IDS.has(voiceId)) continue;
    const paths = dramaVoicePaths(voiceId);
    const meta = readMeta(paths);
    const label =
      (entry && typeof entry.label === 'string' && entry.label.trim()) ||
      meta.label ||
      meta.title ||
      voiceId;
    const refAudio =
      (entry && typeof entry.refAudio === 'string' && entry.refAudio.trim()) ||
      (fs.existsSync(paths.wav) ? paths.wav : '');
    const refText =
      (entry && typeof entry.refText === 'string' && entry.refText.trim()) ||
      (fs.existsSync(paths.text) ? fs.readFileSync(paths.text, 'utf8').trim() : '') ||
      '';
    const ready = Boolean(refAudio && fs.existsSync(refAudio));
    out.push({
      id: voiceId,
      label,
      builtin: false,
      ready,
      refAudio: ready ? refAudio : '',
      refText,
      duration: ready ? probeWavDurationSeconds(refAudio) : 0,
    });
    seen.add(voiceId);
  }

  // Disk-only imports not yet in tts.json
  try {
    const root = dramaVoicesRoot();
    if (fs.existsSync(root)) {
      for (const name of fs.readdirSync(root)) {
        if (seen.has(name) || RESERVED_VOICE_IDS.has(name) || isBuiltinDramaVoice(name)) continue;
        const paths = dramaVoicePaths(name);
        if (!fs.existsSync(paths.wav)) continue;
        const meta = readMeta(paths);
        out.push({
          id: name,
          label: meta.label || meta.title || name,
          builtin: false,
          ready: true,
          refAudio: paths.wav,
          refText: fs.existsSync(paths.text) ? fs.readFileSync(paths.text, 'utf8').trim() : '',
          duration: probeWavDurationSeconds(paths.wav),
        });
        seen.add(name);
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

export function countUserDramaVoices(dramaCfg = {}) {
  return listDramaVoices(dramaCfg).filter((v) => !v.builtin && v.id !== DRAMA_VOICE_NONE).length;
}

/**
 * Import a user reference clip into the voice library.
 * @returns {{ id, label, refAudio, refText, duration }}
 */
export function importDramaVoice({
  name,
  label,
  buffer,
  filename = 'reference.wav',
  refText,
  dramaCfg = {},
} = {}) {
  const display =
    (typeof label === 'string' && label.trim()) ||
    (typeof name === 'string' && name.trim()) ||
    '';
  if (!display) {
    throw new ApexError('voice name is required', {
      code: 'bad_drama_voice',
      path: 'name',
      rule: 'required',
    });
  }
  const text = String(refText || '').trim();
  if (!text) {
    throw new ApexError('exact transcript (refText) is required for voice clone', {
      code: 'bad_drama_voice',
      path: 'refText',
      rule: 'required',
    });
  }
  if (text.length > 4000) {
    throw new ApexError('refText too long (max 4000)', {
      code: 'bad_drama_voice',
      path: 'refText',
      rule: 'length',
    });
  }
  if (countUserDramaVoices(dramaCfg) >= MAX_USER_DRAMA_VOICES) {
    throw new ApexError(`at most ${MAX_USER_DRAMA_VOICES} custom voices`, {
      code: 'bad_drama_voice',
      path: 'drama.voices',
      rule: 'limit',
    });
  }

  const rawSlug = String(name || display)
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const id = slugifyDramaVoiceId(rawSlug || 'voice');
  if (RESERVED_VOICE_IDS.has(id) || isBuiltinDramaVoice(id)) {
    throw new ApexError(`voice id "${id}" is reserved`, {
      code: 'bad_drama_voice',
      path: 'name',
      rule: 'reserved',
    });
  }
  const paths = dramaVoicePaths(id);
  if (fs.existsSync(paths.wav) || (dramaCfg.voices && dramaCfg.voices[id])) {
    throw new ApexError(`voice "${id}" already exists`, {
      code: 'bad_drama_voice',
      path: 'name',
      rule: 'unique',
    });
  }

  fs.mkdirSync(paths.dir, { recursive: true });
  const { duration } = normalizeRefAudioBuffer(buffer, paths.wav, { originalName: filename });
  fs.writeFileSync(paths.text, `${text}\n`, 'utf8');
  fs.writeFileSync(
    paths.meta,
    JSON.stringify(
      {
        id,
        label: display,
        refText: text,
        duration,
        importedAt: new Date().toISOString(),
        sourceFilename: path.basename(filename || 'upload'),
      },
      null,
      2,
    ),
    'utf8',
  );

  return {
    id,
    label: display,
    refAudio: paths.wav,
    refText: text,
    duration,
    builtin: false,
    ready: true,
  };
}

export function deleteDramaVoice(voiceId) {
  const id = String(voiceId || '').trim();
  if (!id || RESERVED_VOICE_IDS.has(id) || isBuiltinDramaVoice(id)) {
    throw new ApexError('cannot delete built-in voice', {
      code: 'bad_drama_voice',
      path: 'id',
      rule: 'builtin',
    });
  }
  const dir = dramaVoiceDir(id);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true, id };
}

export function renameDramaVoice(voiceId, label) {
  const id = String(voiceId || '').trim();
  if (!id || isBuiltinDramaVoice(id) || RESERVED_VOICE_IDS.has(id)) {
    throw new ApexError('cannot rename built-in voice', {
      code: 'bad_drama_voice',
      path: 'id',
      rule: 'builtin',
    });
  }
  const nextLabel = String(label || '').trim();
  if (!nextLabel) {
    throw new ApexError('label is required', {
      code: 'bad_drama_voice',
      path: 'label',
      rule: 'required',
    });
  }
  const paths = dramaVoicePaths(id);
  if (!fs.existsSync(paths.wav)) {
    throw new ApexError(`voice "${id}" not found`, {
      code: 'bad_drama_voice',
      path: 'id',
      rule: 'missing',
    });
  }
  const meta = { ...readMeta(paths), id, label: nextLabel };
  fs.writeFileSync(paths.meta, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  return {
    id,
    label: nextLabel,
    refAudio: paths.wav,
    refText: fs.existsSync(paths.text) ? fs.readFileSync(paths.text, 'utf8').trim() : '',
    builtin: false,
    ready: true,
  };
}

export function getDramaVoiceAudioPath(voiceId) {
  const id = String(voiceId || '').trim();
  if (!id || id === DRAMA_VOICE_NONE) return '';
  const paths = dramaVoicePaths(id);
  if (fs.existsSync(paths.wav)) return paths.wav;
  return '';
}

/**
 * Resolve clone refs for a speaker id (library, builtin, or dramaCfg overrides).
 * @param {string} speakerId
 * @param {object} dramaCfg
 * @param {{ requireAudio?: boolean }} [opts]
 */
export function resolveDramaSpeaker(speakerId, dramaCfg = {}, opts = {}) {
  const requireAudio = opts.requireAudio !== false;
  const voiceId = String(speakerId || dramaCfg.voice || DRAMA_VOICE_NONE).trim() || DRAMA_VOICE_NONE;
  const resolved = resolveDramaVoiceClone({ ...dramaCfg, voice: voiceId });
  if (voiceId !== DRAMA_VOICE_NONE && requireAudio && !resolved.refAudio) {
    throw new ApexError(
      `Drama voice "${voiceId}" has no local reference audio — import it in Settings → Voice clone, or pick Default`,
      {
        code: 'missing_drama_voice',
        path: 'drama.voice',
        rule: 'ref_audio',
      },
    );
  }
  if (resolved.refAudio && !resolved.refText) {
    throw new ApexError(`Drama voice "${voiceId}" needs a transcript (refText)`, {
      code: 'missing_drama_voice',
      path: 'drama.refText',
      rule: 'required',
    });
  }
  return resolved;
}

export function resolveDramaVoiceClone(dramaCfg = {}) {
  const voiceId = String(dramaCfg.voice || DRAMA_VOICE_NONE).trim() || DRAMA_VOICE_NONE;
  const preset = DRAMA_VOICE_PRESETS[voiceId] || DRAMA_VOICE_PRESETS[DRAMA_VOICE_NONE];
  const voicesMap = dramaCfg.voices && typeof dramaCfg.voices === 'object' ? dramaCfg.voices : {};
  const library = voicesMap[voiceId] && typeof voicesMap[voiceId] === 'object' ? voicesMap[voiceId] : null;

  const envOrCfgAudio = String(dramaCfg.refAudio || '').trim();
  const envOrCfgText = String(dramaCfg.refText || '').trim();
  const referenceId = String(
    dramaCfg.referenceId || library?.referenceId || preset.referenceId || '',
  ).trim();

  // Power-user / env absolute ref wins when the file exists (overrides active voice files).
  if (envOrCfgAudio && fs.existsSync(envOrCfgAudio)) {
    return {
      voiceId: voiceId === DRAMA_VOICE_NONE ? 'custom' : voiceId,
      referenceId,
      refAudio: envOrCfgAudio,
      refText:
        envOrCfgText ||
        (library && String(library.refText || '').trim()) ||
        preset.refText ||
        '',
    };
  }

  if (voiceId === DRAMA_VOICE_NONE) {
    return { voiceId: DRAMA_VOICE_NONE, referenceId: '', refAudio: '', refText: '' };
  }

  const paths = dramaVoicePaths(voiceId);
  const libAudio =
    (library && typeof library.refAudio === 'string' && library.refAudio.trim()) || '';
  const refAudio = [libAudio, paths.wav].find((p) => p && fs.existsSync(p)) || '';
  const refText =
    envOrCfgText ||
    (library && String(library.refText || '').trim()) ||
    (fs.existsSync(paths.text) ? fs.readFileSync(paths.text, 'utf8').trim() : '') ||
    preset.refText ||
    '';

  return {
    voiceId,
    referenceId,
    refAudio,
    refText,
  };
}
