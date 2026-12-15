/**
 * Build a single mono WAV matching the timeline (lead + voice + hold per scene).
 * Creative visual mode also mixes HyperFrames bundled SFX on cuts/reveals.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { TTS_SAMPLE_RATE } from './models.js';
import { concatAudio, readWav, resampleMono, writeWav } from './wav.js';
import { voicePaths } from './voice.js';
import { resolveVisualMode } from './hyperframes/visual.js';
import { materializeSfx, mixSfxOnto, planCreativeSfx } from './hyperframes/sfx.js';

/**
 * Concatenate scene voice WAVs with timeline lead/hold gaps.
 * @param {{ paths: { build: string }, video?: object }} project
 * @param {{ scenes: array, duration: number }} timeline
 * @param {{ outFile?: string, sampleRate?: number, voiceSubdir?: string, log?: function, sfx?: boolean }} [opts]
 * @returns {string} absolute path of the written WAV
 */
export function buildSoundtrack(
  project,
  timeline,
  {
    outFile,
    sampleRate = TTS_SAMPLE_RATE,
    voiceSubdir = 'voice',
    log = () => {},
    sfx,
  } = {},
) {
  const pieces = [];
  let cursor = 0;
  const subdir = voiceSubdir || 'voice';

  const silence = (sec) => new Float32Array(Math.max(0, Math.round(sec * sampleRate)));

  for (const sc of timeline.scenes) {
    const targetStart = Math.round(sc.start * sampleRate);
    if (cursor < targetStart) {
      pieces.push(silence((targetStart - cursor) / sampleRate));
      cursor = targetStart;
    }

    const leadSamples = silence(sc.lead || 0);
    pieces.push(leadSamples);
    cursor += leadSamples.length;

    if (sc.voice?.dur > 0) {
      const files = voicePaths(project, sc.id, { subdir });
      if (!fs.existsSync(files.wav)) {
        throw new ApexError(`missing voice wav for "${sc.id}"`, {
          code: 'missing_voice',
          path: `build/${subdir}/${sc.id}.wav`,
          rule: 'voice',
        });
      }
      const wav = readWav(files.wav);
      let samples = wav.samples;
      if (wav.sampleRate !== sampleRate) {
        samples = resampleMono(samples, wav.sampleRate, sampleRate);
      }
      pieces.push(samples);
      cursor += samples.length;
    }

    const sceneEnd = Math.round((sc.start + sc.dur) * sampleRate);
    if (cursor < sceneEnd) {
      pieces.push(silence((sceneEnd - cursor) / sampleRate));
      cursor = sceneEnd;
    }
  }

  const totalFrames = Math.round(timeline.duration * sampleRate);
  if (cursor < totalFrames) pieces.push(silence((totalFrames - cursor) / sampleRate));

  let audio = concatAudio(pieces);
  audio = audio.subarray(0, Math.min(audio.length, totalFrames));

  const wantSfx =
    sfx !== false &&
    process.env.APEXPLAIN_SFX !== '0' &&
    resolveVisualMode(project.video) === 'creative';

  if (wantSfx) {
    const cues = planCreativeSfx(timeline);
    const names = cues.map((c) => c.name);
    const sfxDir = path.join(project.paths.build, 'sfx');
    const sfxMap = materializeSfx(names, sfxDir, { sampleRate, log });
    audio = mixSfxOnto(audio, sampleRate, cues, sfxMap, { log });
  }

  const out = outFile || path.join(project.paths.build, 'soundtrack.wav');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  writeWav(out, audio, sampleRate);
  return out;
}
