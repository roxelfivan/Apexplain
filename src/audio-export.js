/**
 * Export the script narration as a single WAV (timeline-accurate soundtrack).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { makeVoiceOnly } from './make.js';
import { displayPath, loadProject } from './project.js';
import { parseScript } from './script.js';
import { buildSoundtrack } from './soundtrack.js';
import { buildMeasuredTimeline } from './timeline.js';
import { voicePaths } from './voice.js';

/** True when exact-speech.md has real ## scene content (not only comments/stub). */
export function exactSpeechIsActive(text) {
  const stripped = String(text || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  return /^##\s+\S+/m.test(stripped);
}

/**
 * Build a project view that uses Exact Speech as the TTS script.
 * Uses the same scenes.json for layout cues when scene ids match.
 */
export function projectWithExactSpeech(dir) {
  const project = loadProject(dir);
  const raw = project.exactSpeechText || '';
  if (!exactSpeechIsActive(raw)) {
    throw new ApexError('Exact Speech is empty — fill Exact Speech tab or use script.md', {
      code: 'missing_exact_speech',
      path: 'exact-speech.md',
      rule: 'required',
      hint: 'Autogenerate with a storyboard, or paste script.md-format narration into Exact Speech.',
    });
  }
  let script;
  try {
    script = parseScript(raw);
  } catch (e) {
    throw new ApexError(`Exact Speech parse failed: ${e.message}`, {
      code: 'bad_exact_speech',
      path: 'exact-speech.md',
      rule: 'script',
      hint: e.hint || 'Use the same format as script.md (## scene-id blocks).',
    });
  }
  if (!script.scenes?.length) {
    throw new ApexError('Exact Speech has no ## scenes', {
      code: 'bad_exact_speech',
      path: 'exact-speech.md',
      rule: 'scenes',
    });
  }
  return { ...project, script, speechSource: 'exact' };
}

/**
 * Load on-disk voice JSON for every script scene.
 * @returns {Record<string, { duration: number, marks: object, sentences: array, chunks?: array }>}
 */
export function loadVoicesFromDisk(project, { voiceSubdir = 'voice' } = {}) {
  const voices = {};
  const missing = [];
  for (const scene of project.script.scenes) {
    const files = voicePaths(project, scene.id, { subdir: voiceSubdir });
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
        path: `build/${voiceSubdir}/${scene.id}.json`,
        rule: 'voice',
      });
    }
  }
  if (missing.length) {
    throw new ApexError(
      `missing voice for scene${missing.length === 1 ? '' : 's'} ${missing.join(', ')} — run Make (or voice) first`,
      {
        code: 'missing_voice',
        path: `build/${voiceSubdir}`,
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
 * speechSource 'exact' uses exact-speech.md and build/voice-exact/ (does not overwrite Make voice).
 */
export async function exportScriptWav(
  dir,
  {
    log = () => {},
    force = false,
    synthesize = true,
    signal,
    speechSource = 'script',
  } = {},
) {
  const source = speechSource === 'exact' ? 'exact' : 'script';
  const voiceSubdir = source === 'exact' ? 'voice-exact' : 'voice';
  // Exact Speech must not reuse script.md voice cache.
  const forceSynth = force || source === 'exact';

  let project = source === 'exact' ? projectWithExactSpeech(dir) : loadProject(dir);
  if (source === 'exact') {
    log('export: using Exact Speech (exact-speech.md)…');
  }

  let voices;
  try {
    if (forceSynth) throw Object.assign(new Error('force'), { code: 'missing_voice' });
    voices = loadVoicesFromDisk(project, { voiceSubdir });
  } catch (e) {
    if (!synthesize || e?.code !== 'missing_voice') throw e;
    log(
      source === 'exact'
        ? 'export: synthesizing Exact Speech…'
        : 'export: no voice on disk — synthesizing (voice-only)…',
    );
    await makeVoiceOnly(dir, {
      force: forceSynth,
      log,
      signal,
      project,
      voiceSubdir,
    });
    project = source === 'exact' ? projectWithExactSpeech(dir) : loadProject(dir);
    voices = loadVoicesFromDisk(project, { voiceSubdir });
  }

  const timeline = buildMeasuredTimeline(project, voices);
  fs.mkdirSync(project.paths.build, { recursive: true });
  fs.mkdirSync(project.paths.out, { recursive: true });

  const buildFile = path.join(project.paths.build, 'script.wav');
  const outFile = path.join(project.paths.out, 'script.wav');
  buildSoundtrack(project, timeline, { outFile: buildFile, voiceSubdir });
  fs.copyFileSync(buildFile, outFile);
  // Keep soundtrack.wav in sync for render reuse only when using script.md voice.
  if (source === 'script') {
    const soundtrack = path.join(project.paths.build, 'soundtrack.wav');
    fs.copyFileSync(buildFile, soundtrack);
  }

  const duration = timeline.duration;
  log(`export wav ${displayPath(outFile)} (${duration.toFixed(1)}s, source=${source})`);
  return {
    ok: true,
    dir: project.paths.root,
    file: outFile,
    buildFile,
    duration,
    scenes: timeline.scenes.length,
    speechSource: source,
    message: `ok: wrote ${displayPath(outFile)} (${duration.toFixed(1)}s, source=${source})`,
  };
}
