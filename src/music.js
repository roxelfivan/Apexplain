/**
 * Background music: validate video.json/music, decode/loop/duck onto soundtrack.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ApexError } from './errors.js';
import { ffmpegPath } from './ffmpeg.js';
import { TTS_SAMPLE_RATE } from './models.js';
import { readWav, resampleMono, writeWav } from './wav.js';
import { ASSET_MUSIC_EXTS, resolveMusicPath } from './assets.js';

const REL_RE = /^assets\/([^/]+)$/;

function clamp01(n, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(1, Math.max(0, v));
}

function clampNonNeg(n, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return fallback;
  return v;
}

/**
 * Normalize optional video.json/music. Returns null when disabled/absent.
 * @returns {null | { file: string, volume: number, loop: boolean, duck: number, fadeIn: number, fadeOut: number }}
 */
export function validateMusic(raw) {
  if (raw === undefined || raw === null || raw === false) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApexError('video.json/music must be an object or null', {
      code: 'bad_video',
      path: 'video.json/music',
      rule: 'object',
      hint: 'Example: "music": { "file": "assets/bed.mp3", "volume": 0.6 }',
    });
  }
  if (raw.enabled === false) return null;
  const fileRaw = typeof raw.file === 'string' ? raw.file.trim().replace(/\\/g, '/') : '';
  if (!fileRaw) return null;
  const m = REL_RE.exec(fileRaw);
  if (!m) {
    throw new ApexError('music.file must look like "assets/name.mp3"', {
      code: 'bad_video',
      path: 'video.json/music/file',
      rule: 'asset_path',
      hint: `Use assets/<file> with extension: ${[...ASSET_MUSIC_EXTS].join(', ')}`,
    });
  }
  const ext = path.extname(m[1]).toLowerCase();
  if (!ASSET_MUSIC_EXTS.has(ext)) {
    throw new ApexError(`unsupported music type "${ext || '(none)'}"`, {
      code: 'bad_video',
      path: 'video.json/music/file',
      rule: 'asset_type',
      hint: `Use one of: ${[...ASSET_MUSIC_EXTS].join(', ')}.`,
    });
  }
  return {
    file: `assets/${m[1]}`,
    volume: clamp01(raw.volume, 0.6),
    loop: raw.loop === false ? false : true,
    duck: clamp01(raw.duck, 0.35),
    fadeIn: clampNonNeg(raw.fadeIn, 0.8),
    fadeOut: clampNonNeg(raw.fadeOut, 1.2),
  };
}

/** Decode music file to mono WAV at sampleRate; returns sample Float32Array. */
export function decodeMusicToMono(absPath, destWav, { sampleRate = TTS_SAMPLE_RATE, log = () => {} } = {}) {
  const ff = ffmpegPath();
  fs.mkdirSync(path.dirname(destWav), { recursive: true });
  const r = spawnSync(
    ff,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-i',
      absPath,
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      destWav,
    ],
    { encoding: 'utf8' },
  );
  if (r.status !== 0 || !fs.existsSync(destWav)) {
    throw new ApexError(`failed to decode background music`, {
      code: 'music_decode',
      path: absPath,
      rule: 'ffmpeg',
      hint: r.stderr?.trim() || 'Check the music file is a valid audio clip.',
    });
  }
  const wav = readWav(destWav);
  let samples = wav.samples;
  if (wav.sampleRate !== sampleRate) {
    samples = resampleMono(samples, wav.sampleRate, sampleRate);
    writeWav(destWav, samples, sampleRate);
  }
  log(`music: decoded ${path.basename(absPath)} (${(samples.length / sampleRate).toFixed(1)}s)`);
  return samples;
}

function applyEdgeFades(samples, sampleRate, fadeIn, fadeOut) {
  const out = samples.slice();
  const inN = Math.min(out.length, Math.round(fadeIn * sampleRate));
  const outN = Math.min(out.length, Math.round(fadeOut * sampleRate));
  for (let i = 0; i < inN; i++) out[i] *= i / Math.max(1, inN);
  for (let i = 0; i < outN; i++) {
    const idx = out.length - 1 - i;
    out[idx] *= i / Math.max(1, outN);
  }
  return out;
}

/** Tile (or trim) music to exact frame count. */
export function loopMusicToLength(source, totalFrames, { loop = true } = {}) {
  if (!source?.length || totalFrames <= 0) return new Float32Array(Math.max(0, totalFrames));
  if (!loop) {
    const out = new Float32Array(totalFrames);
    out.set(source.subarray(0, Math.min(source.length, totalFrames)));
    return out;
  }
  const out = new Float32Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) out[i] = source[i % source.length];
  return out;
}

/**
 * Soft-duck music where the bed (VO) is audible.
 * Uses a short pad around speech plus a release ramp so gaps between
 * sentences restore full music (binary pad alone kept BGM ducked forever).
 * @param {Float32Array} music
 * @param {Float32Array} bedVo
 * @param {number} duck gain multiplier while speech is present (0–1)
 */
export function duckMusicUnderVoice(
  music,
  bedVo,
  duck,
  { threshold = 0.02, padSamples = 0, releaseSamples = 0 } = {},
) {
  if (!music?.length || duck >= 0.999) return music;
  const out = music.slice();
  const n = Math.min(out.length, bedVo?.length || 0);
  const pad = Math.max(0, Math.round(padSamples));
  const release = Math.max(0, Math.round(releaseSamples));
  // Mark voiced regions with a short pad (attack + tiny hold).
  const voiced = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (Math.abs(bedVo[i]) >= threshold) {
      const a = Math.max(0, i - pad);
      const b = Math.min(n, i + pad + 1);
      voiced.fill(1, a, b);
    }
  }
  let gain = 1;
  const step = release > 0 ? (1 - duck) / release : 1 - duck;
  for (let i = 0; i < n; i++) {
    if (voiced[i]) {
      gain = duck;
    } else if (gain < 1) {
      gain = release > 0 ? Math.min(1, gain + step) : 1;
    }
    out[i] *= gain;
  }
  return out;
}

/**
 * Mix looped background music onto VO(+SFX) bed. Returns new buffer.
 */
export function mixMusicOnto(
  bedSamples,
  sampleRate,
  projectRoot,
  music,
  { buildDir, log = () => {} } = {},
) {
  if (!music?.file || !bedSamples?.length) return bedSamples;
  let resolved;
  try {
    resolved = resolveMusicPath(projectRoot, music.file);
  } catch (err) {
    log(`music: skip — ${err.message || err}`);
    return bedSamples;
  }
  if (!fs.existsSync(resolved.abs)) {
    log(`music: file missing ${music.file} — skip`);
    return bedSamples;
  }

  const destWav = path.join(buildDir || path.join(projectRoot, 'build'), 'music-bed.wav');
  const decoded = decodeMusicToMono(resolved.abs, destWav, { sampleRate, log });
  let looped = loopMusicToLength(decoded, bedSamples.length, { loop: music.loop !== false });
  const vol = music.volume == null ? 0.6 : music.volume;
  for (let i = 0; i < looped.length; i++) looped[i] *= vol;
  looped = applyEdgeFades(looped, sampleRate, music.fadeIn ?? 0.8, music.fadeOut ?? 1.2);
  const duck = music.duck == null ? 0.35 : music.duck;
  const padSamples = Math.round(0.05 * sampleRate);
  const releaseSamples = Math.round(0.28 * sampleRate);
  looped = duckMusicUnderVoice(looped, bedSamples, duck, {
    padSamples,
    releaseSamples,
  });

  // #region agent log
  {
    let duckedFrames = 0;
    let fullFrames = 0;
    let musicEnergy = 0;
    for (let i = 0; i < looped.length; i++) {
      const expectedFull = Math.abs(decoded[i % decoded.length]) * vol;
      if (expectedFull < 0.01) continue;
      const ratio = Math.abs(looped[i]) / expectedFull;
      if (ratio < duck + 0.08) duckedFrames++;
      else if (ratio > 0.85) fullFrames++;
      musicEnergy += looped[i] * looped[i];
    }
    const total = duckedFrames + fullFrames || 1;
    const payload = {
      sessionId: 'fd11f8',
      runId: 'music-duck',
      hypothesisId: 'H3',
      location: 'music.js:mixMusicOnto',
      message: 'music mix duck stats',
      data: {
        file: music.file,
        vol,
        duck,
        padSamples,
        releaseSamples,
        bedSec: +(bedSamples.length / sampleRate).toFixed(2),
        musicSec: +(decoded.length / sampleRate).toFixed(2),
        duckedPct: +((100 * duckedFrames) / total).toFixed(1),
        fullVolPct: +((100 * fullFrames) / total).toFixed(1),
        musicRms: +Math.sqrt(musicEnergy / Math.max(1, looped.length)).toFixed(4),
        underSpeechGain: +(vol * duck).toFixed(3),
      },
      timestamp: Date.now(),
    };
    try {
      fs.appendFileSync(
        '/Users/ivanleung/Program/Project/apexplain/.cursor/debug-fd11f8.log',
        `${JSON.stringify(payload)}\n`,
      );
    } catch {
      /* ignore */
    }
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': 'fd11f8' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }
  // #endregion

  const out = bedSamples.slice();
  for (let i = 0; i < out.length; i++) out[i] += looped[i];
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.98) {
    const scale = 0.95 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
  }
  log(`music: mixed ${music.file} (vol=${vol.toFixed(2)}, duck=${duck.toFixed(2)})`);
  return out;
}
