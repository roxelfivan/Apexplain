/**
 * HyperFrames bundled SFX for creative renders (offline, no HeyGen login).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { REPO_ROOT } from './paths.js';
import { ffmpegPath } from '../ffmpeg.js';
import { readWav, writeWav, resampleMono } from '../wav.js';
import { TTS_SAMPLE_RATE } from '../models.js';

const require = createRequire(import.meta.url);

/** Directory of HyperFrames bundled SFX (manifest + mp3). */
export function bundledSfxDir() {
  try {
    const pkg = path.dirname(require.resolve('hyperframes/package.json', { paths: [REPO_ROOT] }));
    const dir = path.join(pkg, 'dist/skills/media-use/audio/assets/sfx');
    if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  } catch {
    /* fall through */
  }
  const fallback = path.join(
    REPO_ROOT,
    'node_modules/hyperframes/dist/skills/media-use/audio/assets/sfx',
  );
  return fs.existsSync(path.join(fallback, 'manifest.json')) ? fallback : null;
}

function loadManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Copy named SFX into destDir as .wav (decoded for mixing).
 * @returns {Map<string, { wav: string, duration: number }>}
 */
export function materializeSfx(names, destDir, { sampleRate = TTS_SAMPLE_RATE, log = () => {} } = {}) {
  const srcDir = bundledSfxDir();
  const out = new Map();
  if (!srcDir) {
    log('sfx: bundled HyperFrames library not found — skipping');
    return out;
  }
  const manifest = loadManifest(srcDir) || {};
  fs.mkdirSync(destDir, { recursive: true });
  const ff = ffmpegPath();
  const unique = [...new Set(names.filter(Boolean))];

  for (const name of unique) {
    const entry = manifest[name];
    if (!entry?.file) continue;
    const mp3 = path.join(srcDir, entry.file);
    if (!fs.existsSync(mp3)) continue;
    const wav = path.join(destDir, `${name}.wav`);
    if (!fs.existsSync(wav)) {
      const r = spawnSync(
        ff,
        ['-hide_banner', '-loglevel', 'error', '-y', '-i', mp3, '-ac', '1', '-ar', String(sampleRate), wav],
        { encoding: 'utf8' },
      );
      if (r.status !== 0 || !fs.existsSync(wav)) {
        log(`sfx: failed to decode ${name}`);
        continue;
      }
    }
    let duration = Number(entry.duration) || 0;
    try {
      const w = readWav(wav);
      let samples = w.samples;
      if (w.sampleRate !== sampleRate) {
        samples = resampleMono(samples, w.sampleRate, sampleRate);
        writeWav(wav, samples, sampleRate);
      }
      duration = samples.length / sampleRate;
    } catch {
      /* keep manifest duration */
    }
    out.set(name, { wav, duration });
  }
  return out;
}

/**
 * Build SFX cue list for a measured timeline (hits one frame after scene starts / item pops).
 * @returns {{ name: string, at: number, volume: number }[]}
 */
export function planCreativeSfx(timeline) {
  const cues = [];
  const scenes = timeline?.scenes || [];
  if (!scenes.length) return cues;

  // Opening impact
  cues.push({ name: 'impact-bass-1', at: 0.05, volume: 0.38 });

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const start = Number(sc.start) || 0;
    if (i > 0) {
      cues.push({ name: i % 2 === 0 ? 'whoosh' : 'whoosh-short', at: start + 0.03, volume: 0.3 });
    }
    // Pop on each speech beat so SFX tracks visual reveals.
    const sents = Array.isArray(sc.sentences) ? sc.sentences : [];
    if (sents.length) {
      sents.forEach((sent, si) => {
        const popAt = start + (Number(sent.start) || 0) + 0.04;
        cues.push({
          name: si === 0 ? 'pop' : si % 2 === 0 ? 'whoosh-short' : 'pop',
          at: popAt,
          volume: si === 0 ? 0.32 : 0.22,
        });
      });
    } else {
      const popAt = start + Math.min(0.85, (sc.dur || 1) * 0.25);
      cues.push({ name: 'pop', at: popAt, volume: 0.32 });
    }

    // Riser into a middle "payoff" scene (≈ 40–60% into the film)
    if (scenes.length >= 4 && i === Math.floor(scenes.length * 0.45)) {
      const riserDur = 10.03;
      const peak = start + 0.15;
      cues.push({ name: 'riser', at: Math.max(0, peak - riserDur), volume: 0.26 });
      cues.push({ name: 'impact-bass-1', at: peak, volume: 0.4 });
    }
  }

  // Closing impact
  const last = scenes[scenes.length - 1];
  if (last) {
    cues.push({ name: 'impact-bass-1', at: (Number(last.start) || 0) + 0.08, volume: 0.34 });
  }

  return cues;
}

/**
 * Mix mono SFX cues onto an existing mono soundtrack buffer (in-place gain sum).
 */
export function mixSfxOnto(
  bedSamples,
  sampleRate,
  cues,
  sfxMap,
  { log = () => {} } = {},
) {
  if (!cues?.length || !sfxMap?.size) return bedSamples;
  const out = bedSamples.slice();
  let mixed = 0;
  for (const cue of cues) {
    const asset = sfxMap.get(cue.name);
    if (!asset?.wav || !fs.existsSync(asset.wav)) continue;
    let wav;
    try {
      wav = readWav(asset.wav);
    } catch {
      continue;
    }
    let samples = wav.samples;
    if (wav.sampleRate !== sampleRate) {
      samples = resampleMono(samples, wav.sampleRate, sampleRate);
    }
    const gain = cue.volume == null ? 0.32 : cue.volume;
    const offset = Math.max(0, Math.round((Number(cue.at) || 0) * sampleRate));
    for (let i = 0; i < samples.length && offset + i < out.length; i++) {
      out[offset + i] += samples[i] * gain;
    }
    mixed += 1;
  }
  // Soft clip / peak protect
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.98) {
    const scale = 0.95 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
  }
  log(`sfx: mixed ${mixed} cue${mixed === 1 ? '' : 's'} onto soundtrack`);
  return out;
}
