/**
 * Per-chunk listen / recreate / replace for voice finetuning.
 * Scene audio stays one WAV; previews live under build/voice/_preview/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { joinSpoken } from './script.js';
import { loadProject } from './project.js';
import { loadSpeechEngine } from './tts/index.js';
import { DRAMA_LANGUAGES, loadTtsSettings, resolveProjectTtsEngine } from './tts/config.js';
import { applyDramaEmotion, stripDramaMarkup } from './tts/drama-markup.js';
import { concatAudio, encodeWavBuffer, readWav, trimSilence, writeWav } from './wav.js';
import { TTS_SAMPLE_RATE } from './models.js';
import {
  engineMetaFor,
  normalizeSpeakerId,
  resolveChunkVoice,
  resolveNarrationSpeed,
  resolveNarrationVoice,
  sceneVoiceChunks,
  speechHash,
  voicePaths,
  writeJsonAtomic,
} from './voice.js';

const round = (v) => Math.round(v * 1000) / 1000;

export function previewPaths(project, sceneId, index) {
  const dir = path.join(project.paths.build, 'voice', '_preview');
  const base = `${sceneId}-${index}`;
  return {
    dir,
    wav: path.join(dir, `${base}.wav`),
    json: path.join(dir, `${base}.json`),
  };
}

function readVoiceInfo(project, sceneId) {
  const files = voicePaths(project, sceneId);
  if (!fs.existsSync(files.json) || !fs.existsSync(files.wav)) {
    throw new ApexError(`missing voice for scene "${sceneId}"`, {
      code: 'missing_voice',
      path: `build/voice/${sceneId}.wav`,
      rule: 'voice',
      hint: 'Run Make (or voice) first so scene audio exists.',
    });
  }
  let info;
  try {
    info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  } catch (e) {
    throw new ApexError(`bad voice JSON for scene "${sceneId}": ${e.message}`, {
      code: 'bad_voice_json',
      path: `build/voice/${sceneId}.json`,
      rule: 'voice',
    });
  }
  return { files, info };
}

function findChunk(info, index) {
  const chunk = (info.chunks || []).find((c) => c.index === index);
  if (!chunk) {
    throw new ApexError(`chunk ${index} not found in scene "${info.id}"`, {
      code: 'missing_chunk',
      path: `build/voice/${info.id}.json`,
      rule: 'chunk',
    });
  }
  return chunk;
}

function rebuildMarksAndSentences(chunks) {
  const marks = {};
  /** @type {Map<number, { index: number, start: number, end: number, texts: string[] }>} */
  const sentenceAcc = new Map();
  for (const c of chunks) {
    for (const name of c.marks || []) {
      marks[name] = round(c.start);
    }
    const si = c.sentenceIndex ?? 0;
    const captionText = c.caption ?? stripDramaMarkup(c.text || '');
    const speakerId =
      c.speakerId != null && String(c.speakerId).trim()
        ? String(c.speakerId).trim().toLowerCase()
        : '';
    const acc = sentenceAcc.get(si) || {
      index: si,
      start: c.start,
      end: c.end,
      texts: [],
      speakerId: '',
    };
    if (!sentenceAcc.has(si)) acc.start = c.start;
    acc.end = c.end;
    if (captionText) acc.texts.push(captionText);
    if (!acc.speakerId && speakerId) acc.speakerId = speakerId;
    sentenceAcc.set(si, acc);
  }
  const sentences = [...sentenceAcc.values()]
    .sort((a, b) => a.index - b.index)
    .map((s) => ({
      index: s.index,
      start: round(s.start),
      dur: round(s.end - s.start),
      text: s.texts.reduce((a, b) => joinSpoken(a, b), ''),
      ...(s.speakerId ? { speakerId: s.speakerId } : {}),
    }));
  return { marks, sentences };
}

/**
 * List every measured chunk across scenes that have voice on disk.
 */
export function listVoiceChunks(project) {
  const voiceDir = path.join(project.paths.build, 'voice');
  if (!fs.existsSync(voiceDir)) return { chunks: [], scenes: [] };

  const sceneIds = (project.script?.scenes || []).map((s) => s.id);
  const known = new Set(sceneIds);
  // Also include orphan voice files so finetune still works mid-edit.
  for (const name of fs.readdirSync(voiceDir)) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (id.startsWith('_')) continue;
    known.add(id);
  }

  const order = [...sceneIds];
  for (const id of known) {
    if (!order.includes(id)) order.push(id);
  }

  const chunks = [];
  const scenes = [];
  for (const sceneId of order) {
    const files = voicePaths(project, sceneId);
    if (!fs.existsSync(files.json) || !fs.existsSync(files.wav)) continue;
    let info;
    try {
      info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
    } catch {
      continue;
    }
    scenes.push({ id: sceneId, duration: info.duration ?? 0, chunkCount: (info.chunks || []).length });
    for (const c of info.chunks || []) {
      const speakerId =
        c.speakerId != null && String(c.speakerId).trim()
          ? String(c.speakerId).trim().toLowerCase()
          : '';
      chunks.push({
        sceneId,
        index: c.index,
        text: c.text || '',
        caption: c.caption ?? stripDramaMarkup(c.text || ''),
        start: c.start,
        end: c.end,
        dur: c.dur,
        marks: c.marks || [],
        sentenceIndex: c.sentenceIndex ?? 0,
        ...(speakerId ? { speakerId } : {}),
      });
    }
  }
  return { chunks, scenes };
}

/** Slice one chunk from the scene WAV; returns Float32 samples + rate. */
export function readChunkAudio(project, sceneId, index) {
  const { files, info } = readVoiceInfo(project, sceneId);
  const chunk = findChunk(info, index);
  const wav = readWav(files.wav);
  const sr = wav.sampleRate || info.sampleRate || TTS_SAMPLE_RATE;
  const start = Math.max(0, Math.round(chunk.start * sr));
  const end = Math.min(wav.samples.length, Math.round(chunk.end * sr));
  if (end <= start) {
    throw new ApexError(`chunk ${index} in "${sceneId}" has empty audio span`, {
      code: 'empty_chunk',
      path: `build/voice/${sceneId}.wav`,
      rule: 'chunk',
    });
  }
  return {
    sampleRate: sr,
    samples: wav.samples.subarray(start, end),
    duration: (end - start) / sr,
    text: chunk.text,
    caption: chunk.caption,
  };
}

/** Write samples as a WAV Buffer (in memory) for HTTP streaming. */
export function chunkAudioToWavBuffer(samples, sampleRate) {
  return encodeWavBuffer(samples, sampleRate);
}

function ttsOpts(video, tts) {
  const ttsCfg = tts?.ttsSettings || loadTtsSettings();
  const lang = video.lang || 'en';
  const engine = tts?.engine || resolveProjectTtsEngine({ ...video, lang }, ttsCfg);
  return {
    engine,
    speed: resolveNarrationSpeed(video, engine, ttsCfg),
    voice: resolveNarrationVoice(video, engine, ttsCfg),
    ttsCfg,
  };
}

/**
 * Generate a new TTS take for one chunk; write preview WAV + metadata.
 * Optional `language` (Drama hint) and `emotion` (direction preset) for finetune.
 */
export async function recreateChunk(
  project,
  sceneId,
  index,
  { text, language, emotion, speaker, log = () => {} } = {},
) {
  const { info } = readVoiceInfo(project, sceneId);
  const chunk = findChunk(info, index);
  const baseText = text != null ? String(text) : chunk.text;
  const rawText = applyDramaEmotion(baseText, emotion);
  if (!rawText.trim()) {
    throw new ApexError('chunk text is empty', {
      code: 'empty_text',
      path: `script.md#${sceneId}`,
      rule: 'chunk',
    });
  }

  const video = project.video;
  let ttsCfg = loadTtsSettings();
  let langHint = language != null ? String(language).trim() : '';
  if (langHint && !DRAMA_LANGUAGES.includes(langHint)) {
    throw new ApexError(`invalid Drama language hint "${langHint}"`, {
      code: 'bad_language',
      path: 'language',
      rule: 'chunk',
      hint: `Use one of: ${DRAMA_LANGUAGES.join(', ')}`,
    });
  }
  if (langHint && langHint !== 'auto') {
    ttsCfg = {
      ...ttsCfg,
      drama: { ...ttsCfg.drama, language: langHint },
    };
  } else if (!langHint) {
    langHint = ttsCfg.drama?.language || 'auto';
  }

  const scene = (project.script?.scenes || []).find((s) => s.id === sceneId);
  const speakerId = normalizeSpeakerId(
    speaker != null && String(speaker).trim() !== ''
      ? speaker
      : chunk.speakerId || scene?.attrs?.speaker || ttsCfg.drama?.voice || '',
  );

  const tts = await loadSpeechEngine(video, { log, settings: ttsCfg });
  try {
    const { engine, speed, voice } = ttsOpts(video, tts);
    const chunkVoice = resolveChunkVoice(video, engine, ttsCfg, speakerId);
    const speak = engine === 'drama' ? rawText : stripDramaMarkup(rawText);
    if (!/[\p{L}\p{N}]/u.test(speak)) {
      throw new ApexError('chunk text has nothing speakable after stripping markup', {
        code: 'empty_text',
        path: `script.md#${sceneId}`,
        rule: 'chunk',
      });
    }
    const genOpts = { voice: chunkVoice || voice, speed };
    if (engine === 'drama' && langHint && langHint !== 'auto') {
      genOpts.language = langHint;
    }
    if (engine === 'drama') {
      const dramaId = chunkVoice && chunkVoice !== 'none' ? chunkVoice : speakerId;
      if (dramaId && dramaId !== 'none') genOpts.speakerId = dramaId;
    }
    const optBits = [];
    if (engine === 'drama' && langHint) optBits.push(`lang=${langHint}`);
    if (engine === 'drama' && speakerId && speakerId !== 'none') optBits.push(`speaker=${speakerId}`);
    if (engine === 'kokoro' && chunkVoice && chunkVoice !== voice) optBits.push(`voice=${chunkVoice}`);
    if (emotion) optBits.push(`emotion=${emotion}`);
    log(
      `voice ${sceneId}: recreating chunk ${index + 1}` +
        (optBits.length ? ` (${optBits.join(', ')})` : '') +
        '…',
    );
    const audio = await tts.generate(speak, genOpts);
    const samples = trimSilence(audio.audio, audio.sampling_rate || TTS_SAMPLE_RATE);
    const sr = TTS_SAMPLE_RATE;
    const prev = previewPaths(project, sceneId, index);
    fs.mkdirSync(prev.dir, { recursive: true });
    writeWav(prev.wav, samples, sr);
    const meta = {
      sceneId,
      index,
      text: rawText,
      caption: stripDramaMarkup(rawText),
      duration: round(samples.length / sr),
      sampleRate: sr,
      language: langHint || null,
      emotion: emotion ? String(emotion) : '',
      speakerId: speakerId && speakerId !== 'none' ? speakerId : '',
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(prev.json, meta);
    log(`voice ${sceneId}: chunk ${index + 1} preview ${meta.duration}s`);
    return meta;
  } finally {
    if (tts?.close) await tts.close();
  }
}

function readPreview(project, sceneId, index) {
  const prev = previewPaths(project, sceneId, index);
  if (!fs.existsSync(prev.wav) || !fs.existsSync(prev.json)) {
    throw new ApexError(`no preview for ${sceneId} chunk ${index}; Recreate first`, {
      code: 'missing_preview',
      path: `build/voice/_preview/${sceneId}-${index}.wav`,
      rule: 'chunk',
      hint: 'Click Recreate, listen, then Replace.',
    });
  }
  const meta = JSON.parse(fs.readFileSync(prev.json, 'utf8'));
  const wav = readWav(prev.wav);
  return { prev, meta, wav };
}

/**
 * Patch old chunk text → new text inside the ## sceneId block of script.md.
 * Returns the new script source.
 */
export function patchScriptChunkText(scriptSource, sceneId, oldText, newText) {
  if (oldText === newText) return { source: scriptSource, changed: false };

  const lines = String(scriptSource).replace(/\r\n?/g, '\n').split('\n');
  const heading = new RegExp(`^##\\s+${escapeRegExp(sceneId)}(?:\\s|\\{|$)`);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (heading.test(lines[i].trim()) || heading.test(lines[i])) {
      start = i;
      continue;
    }
    if (start >= 0 && /^##\s+/.test(lines[i].trim())) {
      end = i;
      break;
    }
  }
  if (start < 0) {
    throw new ApexError(`scene "## ${sceneId}" not found in script.md`, {
      code: 'missing_scene',
      path: 'script.md',
      rule: 'chunk',
    });
  }

  const before = lines.slice(0, start + 1);
  const bodyLines = lines.slice(start + 1, end);
  const after = lines.slice(end);
  const body = bodyLines.join('\n');

  const occurrences = countOccurrences(body, oldText);
  if (occurrences === 0) {
    // Whitespace-flexible fallback: collapse runs of whitespace for match, then
    // replace the first spanning match in the original body.
    const flexed = flexReplace(body, oldText, newText);
    if (!flexed) {
      throw new ApexError(
        `could not find chunk text in scene "${sceneId}" to update script.md — edit Script tab instead`,
        {
          code: 'script_patch_miss',
          path: 'script.md',
          rule: 'chunk',
          hint: 'Chunk text must appear contiguously in the scene narration.',
        },
      );
    }
    const next = [...before, flexed, ...after].join('\n');
    return { source: next.endsWith('\n') ? next : next + '\n', changed: true };
  }
  if (occurrences > 1) {
    throw new ApexError(
      `chunk text appears ${occurrences} times in scene "${sceneId}"; edit Script tab to disambiguate`,
      {
        code: 'script_patch_ambiguous',
        path: 'script.md',
        rule: 'chunk',
      },
    );
  }

  const patchedBody = body.replace(oldText, newText);
  const next = [...before, patchedBody, ...after].join('\n');
  return { source: next.endsWith('\n') ? next : next + '\n', changed: true };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countOccurrences(hay, needle) {
  if (!needle) return 0;
  let n = 0;
  let from = 0;
  while (true) {
    const i = hay.indexOf(needle, from);
    if (i < 0) break;
    n++;
    from = i + Math.max(1, needle.length);
  }
  return n;
}

/** Match oldText ignoring whitespace differences; replace that span with newText. */
function flexReplace(body, oldText, newText) {
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const target = norm(oldText);
  if (!target) return null;
  // Walk body with two pointers over non-whitespace correspondence.
  let bi = 0;
  while (bi < body.length) {
    while (bi < body.length && /\s/.test(body[bi])) bi++;
    if (bi >= body.length) break;
    let bj = bi;
    let ti = 0;
    let matched = true;
    while (ti < target.length) {
      while (bj < body.length && /\s/.test(body[bj])) bj++;
      while (ti < target.length && target[ti] === ' ') ti++;
      if (ti >= target.length) break;
      if (bj >= body.length || body[bj] !== target[ti]) {
        matched = false;
        break;
      }
      bj++;
      ti++;
    }
    if (matched && ti >= target.length) {
      while (bj < body.length && /\s/.test(body[bj]) && bj > bi) {
        // keep trailing newline ownership with surrounding text — stop at first non-ws end
        break;
      }
      return body.slice(0, bi) + newText + body.slice(bj);
    }
    bi++;
  }
  return null;
}

/**
 * Splice preview audio into the scene WAV and update voice JSON.
 * When text changed, patch script.md and refresh speechHash so Make cache-hits.
 */
export async function replaceChunk(project, sceneId, index, { log = () => {} } = {}) {
  const { files, info } = readVoiceInfo(project, sceneId);
  const chunk = findChunk(info, index);
  const { prev, meta, wav: previewWav } = readPreview(project, sceneId, index);

  const sceneWav = readWav(files.wav);
  const sr = sceneWav.sampleRate || info.sampleRate || TTS_SAMPLE_RATE;
  let newSamples = previewWav.samples;
  if (previewWav.sampleRate && previewWav.sampleRate !== sr) {
    // Preview should already be TTS_SAMPLE_RATE; refuse mismatch rather than silent drift.
    throw new ApexError(
      `preview sample rate ${previewWav.sampleRate} != scene ${sr}`,
      { code: 'sample_rate', path: prev.wav, rule: 'chunk' },
    );
  }

  const oldStart = Math.max(0, Math.round(chunk.start * sr));
  const oldEnd = Math.min(sceneWav.samples.length, Math.round(chunk.end * sr));
  const before = sceneWav.samples.subarray(0, oldStart);
  const after = sceneWav.samples.subarray(oldEnd);
  const spliced = concatAudio([before, newSamples, after]);

  const oldDur = chunk.dur;
  const newDur = round(newSamples.length / sr);
  const delta = newDur - oldDur;
  const newText = meta.text != null ? String(meta.text) : chunk.text;
  const textChanged = newText !== chunk.text;

  const chunks = (info.chunks || []).map((c) => ({ ...c }));
  const idx = chunks.findIndex((c) => c.index === index);
  const speakerFromPreview =
    meta.speakerId != null && String(meta.speakerId).trim()
      ? String(meta.speakerId).trim().toLowerCase()
      : chunks[idx].speakerId || '';
  chunks[idx] = {
    ...chunks[idx],
    start: round(chunk.start),
    end: round(chunk.start + newDur),
    dur: newDur,
    text: newText,
    caption: stripDramaMarkup(newText),
    ...(speakerFromPreview ? { speakerId: speakerFromPreview } : {}),
  };
  for (let i = idx + 1; i < chunks.length; i++) {
    chunks[i] = {
      ...chunks[i],
      start: round(chunks[i].start + delta),
      end: round(chunks[i].end + delta),
    };
  }

  const { marks, sentences } = rebuildMarksAndSentences(chunks);
  const duration = round(spliced.length / sr);

  let scriptSource = null;
  let hash = info.hash;

  if (textChanged) {
    const currentScript = fs.readFileSync(project.paths.script, 'utf8');
    const patched = patchScriptChunkText(currentScript, sceneId, chunk.text, newText);
    fs.writeFileSync(project.paths.script, patched.source);
    scriptSource = patched.source;
    // Reload so speechHash matches Make's view of the script.
    const reloaded = loadProject(project.paths.root);
    const scene = reloaded.script.scenes.find((s) => s.id === sceneId);
    if (!scene) {
      throw new ApexError(`scene "${sceneId}" missing after script patch`, {
        code: 'missing_scene',
        path: 'script.md',
        rule: 'chunk',
      });
    }
    const voiceChunks = sceneVoiceChunks(scene, reloaded.video);
    hash = speechHash(scene, voiceChunks, reloaded.video, engineMetaFor(reloaded.video));
    Object.assign(project, reloaded);
  }

  const nextInfo = {
    ...info,
    hash,
    duration,
    sampleRate: sr,
    chunks,
    marks,
    sentences,
  };
  writeWav(files.wav, spliced, sr);
  nextInfo.bytes = fs.statSync(files.wav).size;
  writeJsonAtomic(files.json, nextInfo);

  try {
    fs.rmSync(prev.wav, { force: true });
    fs.rmSync(prev.json, { force: true });
  } catch {
    /* ignore */
  }

  log(
    `voice ${sceneId}: replaced chunk ${index + 1}` +
      (textChanged ? ' (text updated)' : ' (new take)') +
      ` · ${oldDur}s → ${newDur}s`,
  );

  return {
    ok: true,
    sceneId,
    index,
    info: nextInfo,
    textChanged,
    script: scriptSource,
    chunk: chunks[idx],
  };
}
