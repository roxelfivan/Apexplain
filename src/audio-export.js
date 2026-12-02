/**
 * Export the script narration as a single WAV (timeline-accurate soundtrack).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { makeVoiceOnly } from './make.js';
import { displayPath, loadProject } from './project.js';
import { buildSoundtrack } from './soundtrack.js';
import { buildMeasuredTimeline } from './timeline.js';
import { voicePaths } from './voice.js';

/**
 * Load on-disk voice JSON for every script scene.
 * @returns {Record<string, { duration: number, marks: object, sentences: array, chunks?: array }>}
 */
export function loadVoicesFromDisk(project) {
  const voices = {};
  const missing = [];
  for (const scene of project.script.scenes) {
    const files = voicePaths(project, scene.id);
    if (!fs.existsSync(files.json) || !fs.existsSync(files.wav)) {
      missing.push(scene.id);
      continue;
    }
    try {
      const info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
      voices[scene.id] = {
        duration: info.duration ?? 0,
        marks: info.marks || {},
        sentences: info.sentences || [],
        chunks: info.chunks || [],
      };
    } catch (e) {
      throw new ApexError(`bad voice JSON for scene "${scene.id}": ${e.message}`, {
        code: 'bad_voice_json',
        path: `build/voice/${scene.id}.json`,
        rule: 'voice',
      });
    }
  }
  if (missing.length) {
    throw new ApexError(
      `missing voice for scene${missing.length === 1 ? '' : 's'} ${missing.join(', ')} — run Make (or voice) first`,
      {
        code: 'missing_voice',
        path: 'build/voice',
        rule: 'voice',
        hint: 'apexplain make <dir> --voice-only  (or Export WAV, which synthesizes automatically)',
      },
    );
  }
  return voices;
}

/**
 * Build build/script.wav (+ out/script.wav) from on-disk voice + measured timeline.
 * When voice is missing, synthesizes first (same as make --voice-only) unless synthesize=false.
 */
export async function exportScriptWav(
  dir,
  { log = () => {}, force = false, synthesize = true, signal } = {},
) {
  let project = loadProject(dir);
  let voices;
  try {
    voices = loadVoicesFromDisk(project);
  } catch (e) {
    if (!synthesize || e?.code !== 'missing_voice') throw e;
    log('export: no voice on disk — synthesizing (voice-only)…');
    await makeVoiceOnly(dir, { force, log, signal });
    project = loadProject(dir);
    voices = loadVoicesFromDisk(project);
  }

  const timeline = buildMeasuredTimeline(project, voices);
  fs.mkdirSync(project.paths.build, { recursive: true });
  fs.mkdirSync(project.paths.out, { recursive: true });

  const buildFile = path.join(project.paths.build, 'script.wav');
  const outFile = path.join(project.paths.out, 'script.wav');
  buildSoundtrack(project, timeline, { outFile: buildFile });
  fs.copyFileSync(buildFile, outFile);
  // Keep soundtrack.wav in sync for render reuse.
  const soundtrack = path.join(project.paths.build, 'soundtrack.wav');
  fs.copyFileSync(buildFile, soundtrack);

  const duration = timeline.duration;
  log(`export wav ${displayPath(outFile)} (${duration.toFixed(1)}s)`);
  return {
    ok: true,
    dir: project.paths.root,
    file: outFile,
    buildFile,
    duration,
    scenes: timeline.scenes.length,
    message: `ok: wrote ${displayPath(outFile)} (${duration.toFixed(1)}s)`,
  };
}
