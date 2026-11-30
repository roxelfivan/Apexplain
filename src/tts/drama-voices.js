/**
 * Drama voice presets (local clone refs for MLX / Omni).
 * MTR Cantonese uses Fish Audio library id + a cached sample for local cloning.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { cacheRoot } from '../models.js';

const require = createRequire(import.meta.url);

export const DRAMA_VOICE_NONE = 'none';
export const DRAMA_VOICE_MTR = 'mtr-cantonese';

export const DRAMA_VOICE_PRESETS = {
  [DRAMA_VOICE_NONE]: {
    id: DRAMA_VOICE_NONE,
    label: 'Default (no clone)',
    referenceId: '',
    refText: '',
  },
  [DRAMA_VOICE_MTR]: {
    id: DRAMA_VOICE_MTR,
    label: 'MTR Cantonese',
    referenceId: 'cd860b06748049c190fd0a6d2d92aeb6',
    fishUrl: 'https://fish.audio/m/cd860b06748049c190fd0a6d2d92aeb6/',
    /** Fallback transcript if Fish API is unreachable after first cache. */
    refText:
      '下一站，金鐘。乘客可以轉乘港島線、荃灣線 , 或南港島線。右邊嘅車門將會打開。金鐘，呢個係東鐵線嘅尾站，多謝乘搭港鐵。',
  },
};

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

export function resolveDramaVoiceClone(dramaCfg = {}) {
  const voiceId = String(dramaCfg.voice || DRAMA_VOICE_NONE).trim() || DRAMA_VOICE_NONE;
  const preset = DRAMA_VOICE_PRESETS[voiceId] || DRAMA_VOICE_PRESETS[DRAMA_VOICE_NONE];
  const customAudio = String(dramaCfg.refAudio || '').trim();
  const customText = String(dramaCfg.refText || '').trim();
  const referenceId = String(dramaCfg.referenceId || preset.referenceId || '').trim();

  if (customAudio && fs.existsSync(customAudio)) {
    return {
      voiceId: voiceId === DRAMA_VOICE_NONE ? 'custom' : voiceId,
      referenceId,
      refAudio: customAudio,
      refText: customText || preset.refText || '',
    };
  }

  if (voiceId !== DRAMA_VOICE_NONE) {
    const paths = dramaVoicePaths(voiceId);
    const refText =
      customText ||
      (fs.existsSync(paths.text) ? fs.readFileSync(paths.text, 'utf8').trim() : '') ||
      preset.refText ||
      '';
    return {
      voiceId,
      referenceId,
      refAudio: fs.existsSync(paths.wav) ? paths.wav : '',
      refText,
    };
  }

  return { voiceId: DRAMA_VOICE_NONE, referenceId: '', refAudio: '', refText: '' };
}
