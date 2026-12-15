/**
 * Export the script narration as a single WAV (timeline-accurate soundtrack).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { ffmpegPath } from './ffmpeg.js';
import { makeVoiceOnly } from './make.js';
import { displayPath, loadProject } from './project.js';
import { parseScript } from './script.js';
import { buildSoundtrack } from './soundtrack.js';
import { buildMeasuredTimeline } from './timeline.js';
import { voicePaths } from './voice.js';

/** Strip comments + H1 titles; leftover body is real Exact Speech content. */
export function exactSpeechBody(text) {
  return String(text || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^#[^#\n].*$/gm, '')
    .trim();
}

/** True when Exact Speech has spoken content (## scenes or free-form prose). */
export function exactSpeechIsActive(text) {
  return exactSpeechBody(text).length > 0;
}

/**
 * Exact Speech may be script.md-format (## scenes) or free-form prose.
 * Plain prose is wrapped into one ## scene so TTS/export can parse it.
 */
export function normalizeExactSpeechMarkdown(raw, fallbackSceneId = 'exact') {
  const body = exactSpeechBody(raw);
  if (!body) return '';
  if (/^##\s+\S+/m.test(body)) {
    return body.endsWith('\n') ? body : `${body}\n`;
  }
  const id = String(fallbackSceneId || 'exact')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w.-]+/g, '') || 'exact';
  return `## ${id}\n\n${body}\n`;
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
      hint: 'Paste the exact wording (free-form or ## scene blocks), or Autogenerate from a storyboard.',
    });
  }
  const fallbackId = project.script.scenes[0]?.id || 'exact';
  const normalized = normalizeExactSpeechMarkdown(raw, fallbackId);
  let script;
  try {
    script = parseScript(normalized);
  } catch (e) {
    throw new ApexError(`Exact Speech parse failed: ${e.message}`, {
      code: 'bad_exact_speech',
      path: 'exact-speech.md',
      rule: 'script',
      hint: e.hint || 'Use free-form wording, or the same ## scene-id format as script.md.',
    });
  }
  if (!script.scenes?.length) {
    throw new ApexError('Exact Speech has no spoken scenes', {
      code: 'bad_exact_speech',
      path: 'exact-speech.md',
      rule: 'scenes',
    });
  }
  return { ...project, script, speechSource: 'exact' };
}

/** Convert a WAV on disk to MP3 (WhatsApp-friendly) via ffmpeg. */
export function wavToMp3(wavFile, mp3File = String(wavFile).replace(/\.wav$/i, '.mp3')) {
  if (!wavFile || !fs.existsSync(wavFile)) {
    throw new ApexError('missing WAV for MP3 convert', {
      code: 'missing_file',
      path: wavFile || 'script.wav',
      rule: 'exists',
    });
  }
  const encoded = spawnSync(
    ffmpegPath(),
    ['-hide_banner', '-y', '-i', wavFile, '-codec:a', 'libmp3lame', '-q:a', '4', mp3File],
    { encoding: 'utf8' },
  );
  if (encoded.status !== 0 || !fs.existsSync(mp3File)) {
    throw new ApexError(
      `Could not make MP3: ${String(encoded.stderr || encoded.error?.message || 'ffmpeg failed').slice(-200)}`,
      { code: 'bad_audio', path: path.basename(mp3File), rule: 'ffmpeg' },
    );
  }
  return mp3File;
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
    format = 'wav',
  } = {},
) {
  const source = speechSource === 'exact' ? 'exact' : 'script';
  const voiceSubdir = source === 'exact' ? 'voice-exact' : 'voice';
  const audioFormat = format === 'mp3' ? 'mp3' : 'wav';
  // Exact Speech must not reuse script.md voice cache.
  const forceSynth = force || source === 'exact';

  let project = source === 'exact' ? projectWithExactSpeech(dir) : loadProject(dir);
  // #region agent log
  {
    const scenes = (project.script?.scenes || []).map((s) => ({
      id: s.id,
      spokenHead: String(s.spoken || s.text || '').trim().slice(0, 100),
      spokenLen: String(s.spoken || s.text || '').trim().length,
    }));
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '01dbbf' },
      body: JSON.stringify({
        sessionId: '01dbbf',
        runId: 'post-fix',
        hypothesisId: 'A',
        location: 'audio-export.js:exportScriptWav',
        message: 'export project loaded for synth',
        data: {
          source,
          voiceSubdir,
          forceSynth,
          audioFormat,
          projectSpeechSource: project.speechSource || null,
          sceneCount: scenes.length,
          scenes: scenes.slice(0, 6),
          exactTextLen: String(project.exactSpeechText || '').trim().length,
          exactNormalizedHead: String(project.script?.scenes?.[0]?.spoken || '').slice(0, 120),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
  }
  // #endregion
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

  let file = outFile;
  let mp3File = null;
  if (audioFormat === 'mp3') {
    log('export: converting WAV → MP3…');
    mp3File = wavToMp3(outFile, path.join(project.paths.out, 'script.mp3'));
    fs.copyFileSync(mp3File, path.join(project.paths.build, 'script.mp3'));
    file = mp3File;
    log(`export mp3 ${displayPath(mp3File)} (source=${source})`);
  }

  // #region agent log
  {
    const firstVoice = project.script.scenes[0]
      ? voicePaths(project, project.script.scenes[0].id, { subdir: voiceSubdir })
      : null;
    let firstVoiceText = null;
    try {
      if (firstVoice && fs.existsSync(firstVoice.json)) {
        const info = JSON.parse(fs.readFileSync(firstVoice.json, 'utf8'));
        firstVoiceText = String(info.chunks?.[0]?.text || info.sentences?.[0]?.text || '').slice(
          0,
          120,
        );
      }
    } catch {
      firstVoiceText = 'read-failed';
    }
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '01dbbf' },
      body: JSON.stringify({
        sessionId: '01dbbf',
        runId: 'post-fix',
        hypothesisId: 'A',
        location: 'audio-export.js:exportScriptWav:done',
        message: 'export audio written',
        data: {
          source,
          voiceSubdir,
          audioFormat,
          duration,
          outBytes: fs.existsSync(outFile) ? fs.statSync(outFile).size : 0,
          mp3Bytes: mp3File && fs.existsSync(mp3File) ? fs.statSync(mp3File).size : 0,
          firstSceneId: project.script.scenes[0]?.id || null,
          firstVoiceText,
          firstSpoken: String(project.script.scenes[0]?.spoken || '').slice(0, 120),
          spokenMatchesExactHead:
            source === 'exact' &&
            String(firstVoiceText || '')
              .replace(/\s+/g, '')
              .includes(
                String(project.exactSpeechText || '')
                  .replace(/<!--[\s\S]*?-->/g, '')
                  .replace(/^#[^#\n].*$/gm, '')
                  .trim()
                  .slice(0, 20)
                  .replace(/\s+/g, ''),
              ),
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
  }
  // #endregion
  return {
    ok: true,
    dir: project.paths.root,
    file,
    wavFile: outFile,
    buildFile,
    mp3File,
    format: audioFormat,
    duration,
    scenes: timeline.scenes.length,
    speechSource: source,
    message: `ok: wrote ${displayPath(file)} (${duration.toFixed(1)}s, source=${source}, format=${audioFormat})`,
  };
}
