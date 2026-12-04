/**
 * Per-scene TTS with disk cache. No Whisper — cue times come from
 * measured chunk WAV durations (sentence + #marker boundaries).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ApexError, throwIfAborted } from './errors.js';
import { joinSpoken, speechChunks } from './script.js';
import { estimateLength, estimateLine } from './timeline.js';
import { loadSpeechEngine } from './tts/index.js';
import {
  KOKORO_VOICES,
  loadTtsSettings,
  resolveTtsEngine,
  ttsCacheFingerprint,
} from './tts/config.js';
import { DRAMA_MODEL } from './tts/drama.js';
import { hasSpeakableAfterStrip, stripDramaMarkup } from './tts/drama-markup.js';
import { listDramaVoices } from './tts/drama-voices.js';
import { concatAudio, trimSilence, writeWav, readWav } from './wav.js';
import { TTS_MODEL, TTS_SAMPLE_RATE, ttsDtype } from './models.js';

const PIPELINE = 5;
const round = (v) => Math.round(v * 1000) / 1000;

export function normalizeSpeakerId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

/** Collect unique speaker ids from scene attrs + @id: chunks. */
export function collectSpeakerIds(script, video = {}) {
  const ids = new Set();
  for (const scene of script?.scenes || []) {
    const sceneSpeaker = normalizeSpeakerId(scene?.attrs?.speaker);
    if (sceneSpeaker) ids.add(sceneSpeaker);
    for (const c of sceneVoiceChunks(scene, video)) {
      const sid = normalizeSpeakerId(c.speakerId);
      if (sid) ids.add(sid);
    }
  }
  return [...ids].sort();
}

/**
 * Validate speaker ids against the active TTS engine / project speakers map.
 * Throws ApexError when Drama refs are missing; returns notes for soft warnings.
 */
export function checkProjectSpeakers(project, { ttsCfg = loadTtsSettings() } = {}) {
  const { script, video } = project;
  const engine = resolveTtsEngine(video.lang || 'en', ttsCfg);
  const speakerIds = collectSpeakerIds(script, video);
  const notes = [];
  if (!speakerIds.length) return { ok: true, speakerIds, notes };

  const speakersMap =
    video.speakers && typeof video.speakers === 'object' && !Array.isArray(video.speakers)
      ? video.speakers
      : {};

  if (engine === 'vocello') {
    notes.push(
      `speakers ${speakerIds.join(', ')} ignored — Vocello uses a single designed voice`,
    );
    return { ok: true, speakerIds, notes };
  }

  if (engine === 'kokoro') {
    const bad = [];
    for (const id of speakerIds) {
      const mapped = speakersMap[id]?.kokoro || speakersMap[id]?.voice || '';
      if (mapped && !KOKORO_VOICES.includes(mapped)) {
        bad.push(`${id}→${mapped}`);
      }
    }
    if (bad.length) {
      throw new ApexError(
        `unknown Kokoro voice in speakers map: ${bad.join(', ')}. Use one of: ${KOKORO_VOICES.slice(0, 8).join(', ')}, …`,
        {
          code: 'bad_speaker',
          path: 'video.json/speakers',
          rule: 'kokoro_voice',
          hint: 'Pick a Kokoro voice id from Settings → Narration.',
        },
      );
    }
    return { ok: true, speakerIds, notes };
  }

  // Drama: each speaker id (or mapped drama voice) must exist in the library / presets.
  const listed = listDramaVoices(ttsCfg.drama || {});
  const known = new Set(listed.map((v) => v.id));
  known.add('none');
  const missing = [];
  for (const id of speakerIds) {
    const mapped = normalizeSpeakerId(speakersMap[id]?.drama || speakersMap[id]?.voice || id);
    if (!mapped || mapped === 'none') continue;
    if (!known.has(mapped)) {
      missing.push(mapped === id ? id : `${id}→${mapped}`);
      continue;
    }
    const entry = listed.find((v) => v.id === mapped);
    if (entry && !entry.ready && process.env.APEXPLAIN_TTS !== 'mock') {
      missing.push(`${mapped} (no reference audio)`);
    }
  }
  if (missing.length) {
    const knownList = [...known].filter((k) => k !== 'none').slice(0, 12).join(', ');
    throw new ApexError(
      `unknown or unready Drama speaker(s): ${missing.join(', ')}. Known: ${knownList || '(import in Settings → Voice clone)'}`,
      {
        code: 'bad_speaker',
        path: 'script.md',
        rule: 'drama_voice',
        hint: 'Import the clone in Settings → Voice clone, or map the id in video.json speakers.',
      },
    );
  }
  return { ok: true, speakerIds, notes };
}

export function voicePaths(project, id, { subdir = 'voice' } = {}) {
  const dir = path.join(project.paths.build, subdir || 'voice');
  return {
    dir,
    wav: path.join(dir, `${id}.wav`),
    json: path.join(dir, `${id}.json`),
  };
}

export function sceneVoiceChunks(scene, video) {
  const pace = video.pace || 1;
  const chunks = speechChunks(scene.units, {
    sentenceGap: video.sentenceGap ?? 0.3,
    paragraphGap: video.paragraphGap ?? 0.55,
    pace,
    splitOnMarks: true,
  });
  const sceneSpeaker = normalizeSpeakerId(scene?.attrs?.speaker);
  if (!sceneSpeaker) return chunks;
  return chunks.map((c) => ({
    ...c,
    speakerId: normalizeSpeakerId(c.speakerId) || sceneSpeaker,
  }));
}

/** Cache / hash metadata for the active TTS engine (single source of truth). */
export function engineMetaFor(video, ttsCfg = loadTtsSettings()) {
  const engine = resolveTtsEngine(video.lang || 'en', ttsCfg);
  return {
    engine,
    model: engine === 'drama' ? DRAMA_MODEL : engine === 'vocello' ? 'vocello' : TTS_MODEL,
    dtype:
      process.env.APEXPLAIN_TTS === 'mock'
        ? 'mock'
        : engine === 'drama'
          ? 'mlx-4bit'
          : engine === 'vocello'
            ? 'mlx'
            : ttsDtype(),
    baseUrl: engine === 'drama' ? ttsCfg.drama?.baseUrl : null,
    ttsFingerprint: ttsCacheFingerprint(ttsCfg),
  };
}

/** True when video.json explicitly set `voice` (not just the validateVideo default). */
function hasExplicitVoice(video) {
  return video?.raw != null && Object.prototype.hasOwnProperty.call(video.raw, 'voice');
}

/** True when video.json explicitly set `speed` (not just the validateVideo default). */
function hasExplicitSpeed(video) {
  return video?.raw != null && Object.prototype.hasOwnProperty.call(video.raw, 'speed');
}

/** Effective narrator voice id for an engine (hash + synthesize). */
export function resolveNarrationVoice(video, engine, ttsCfg = loadTtsSettings()) {
  if (engine === 'drama') return video.voice || 'drama';
  if (engine === 'vocello') return video.voice || 'vocello';
  // Settings Kokoro voice wins unless the project explicitly sets video.json/voice.
  if (hasExplicitVoice(video) && video.voice) return video.voice;
  return ttsCfg.kokoro?.voice || video.voice || 'af_heart';
}

/** Effective playback speed including pace. */
export function resolveNarrationSpeed(video, engine, ttsCfg = loadTtsSettings()) {
  const pace = video.pace || 1;
  if (engine === 'kokoro') {
    // Settings Kokoro speed wins unless the project explicitly sets video.json/speed.
    const base = hasExplicitSpeed(video)
      ? video.speed
      : ttsCfg.kokoro?.speed ?? video.speed ?? 1;
    return (Number.isFinite(base) ? base : 1) * pace;
  }
  return (video.speed || 1) * pace;
}

/**
 * Resolve the engine voice / Drama clone id for a chunk speaker.
 * Falls back to the project narrator when the speaker is unmapped.
 */
export function resolveChunkVoice(video, engine, ttsCfg = loadTtsSettings(), speakerId = '') {
  const sid = normalizeSpeakerId(speakerId);
  const entry = sid && video.speakers?.[sid] ? video.speakers[sid] : null;
  const narrator = resolveNarrationVoice(video, engine, ttsCfg);

  if (engine === 'kokoro') {
    const mapped = entry?.kokoro || entry?.voice || '';
    if (mapped && KOKORO_VOICES.includes(mapped)) return mapped;
    // Bare speaker id that matches a Kokoro voice (e.g. @am_michael:).
    if (sid && KOKORO_VOICES.includes(sid)) return sid;
    return narrator;
  }

  if (engine === 'drama') {
    const mapped = normalizeSpeakerId(entry?.drama || entry?.voice || '');
    if (mapped) return mapped;
    // Bare speaker id is treated as a Drama library / preset id.
    if (sid) return sid;
    return normalizeSpeakerId(ttsCfg.drama?.voice) || 'none';
  }

  // Vocello: single designed voice — ignore per-speaker casting.
  return narrator;
}

/** Stable fingerprint of video.json speakers for the voice cache. */
export function speakersFingerprint(video) {
  const speakers = video?.speakers || {};
  return Object.keys(speakers)
    .sort()
    .map((id) => {
      const s = speakers[id] || {};
      return [id, s.label || '', s.kokoro || '', s.drama || '', s.voice || ''];
    });
}

export function speechHash(scene, chunks, video, engineMeta = {}) {
  const ttsCfg = loadTtsSettings();
  const ttsFp = engineMeta.ttsFingerprint || ttsCacheFingerprint(ttsCfg);
  const lang = video.lang || 'en';
  const engine = engineMeta.engine || resolveTtsEngine(lang, ttsCfg);
  const effectiveVoice = resolveNarrationVoice(video, engine, {
    kokoro: { voice: ttsFp.kokoroVoice || ttsCfg.kokoro?.voice, speed: ttsFp.kokoroSpeed },
  });
  const effectiveSpeed = resolveNarrationSpeed(video, engine, {
    kokoro: { speed: ttsFp.kokoroSpeed ?? ttsCfg.kokoro?.speed },
  });
  const hashCfg = {
    kokoro: { voice: ttsFp.kokoroVoice || ttsCfg.kokoro?.voice, speed: ttsFp.kokoroSpeed },
    drama: ttsCfg.drama,
  };
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        PIPELINE,
        lang,
        engine,
        model: engineMeta.model || null,
        dtype: process.env.APEXPLAIN_TTS === 'mock' ? 'mock' : engineMeta.dtype || null,
        baseUrl: engineMeta.baseUrl || ttsFp.dramaBaseUrl || null,
        voice: effectiveVoice,
        speed: effectiveSpeed,
        tts: ttsFp,
        speakers: speakersFingerprint(video),
        sceneSpeaker: normalizeSpeakerId(scene?.attrs?.speaker) || '',
        chunks: chunks.map((c) => {
          const sid = normalizeSpeakerId(c.speakerId) || '';
          return [
            c.gapBefore,
            c.text,
            c.marks || [],
            sid,
            resolveChunkVoice(video, engine, hashCfg, sid),
          ];
        }),
      }),
    )
    .digest('hex')
    .slice(0, 16);
}

/** Write JSON via a temp file + rename so readers never see a half-written file. */
export function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
  }
}

function readCached(files) {
  try {
    if (!fs.existsSync(files.json) || !fs.existsSync(files.wav)) return null;
    const info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
    // A crash between the WAV write and the JSON write can leave a truncated
    // WAV beside a stale JSON — treat a size mismatch as a cache miss.
    if (info?.bytes != null && fs.statSync(files.wav).size !== info.bytes) return null;
    return info;
  } catch {
    return null;
  }
}

async function renderScene({
  scene,
  chunks,
  hash,
  video,
  tts,
  paths,
  log,
  signal,
  voiceSubdir = 'voice',
}) {
  throwIfAborted(signal);
  const files = voicePaths({ paths }, scene.id, { subdir: voiceSubdir });
  fs.mkdirSync(files.dir, { recursive: true });

  if (!chunks.length) {
    const info = {
      hash,
      id: scene.id,
      duration: 0,
      chunks: [],
      marks: {},
      sentences: [],
    };
    if (fs.existsSync(files.wav)) fs.rmSync(files.wav);
    writeJsonAtomic(files.json, info);
    return info;
  }


  const sr = TTS_SAMPLE_RATE;
  const ttsCfg = tts?.ttsSettings || loadTtsSettings();
  const lang = video.lang || 'en';
  const engine = tts?.engine || resolveTtsEngine(lang, ttsCfg);
  const speed = resolveNarrationSpeed(video, engine, ttsCfg);
  const voice = resolveNarrationVoice(video, engine, ttsCfg);
  const pieces = [];
  let cursor = 0;
  const chunkInfo = [];
  const marks = {};
  /** @type {Map<number, { index: number, start: number, end: number, texts: string[] }>} */
  const sentenceAcc = new Map();

  // Speakable chunk indices. Drama keeps performance markup; other engines strip it.
  const ttsTextFor = (raw) => (engine === 'drama' ? raw : stripDramaMarkup(raw));
  const speakIdx = [];
  for (let ci = 0; ci < chunks.length; ci++) {
    const raw = chunks[ci].text;
    if (engine === 'drama' ? /[\p{L}\p{N}]/u.test(raw) : hasSpeakableAfterStrip(raw)) {
      speakIdx.push(ci);
    }
  }

  /** @type {Map<number, { audio: Float32Array, sampling_rate: number }>} */
  const audioByCi = new Map();
  if (speakIdx.length && tts) {
    const texts = speakIdx.map((i) => ttsTextFor(chunks[i].text));
    if (engine === 'vocello' && speakIdx.length > 1 && typeof tts.generateMany === 'function') {
      throwIfAborted(signal);
      log(`voice ${scene.id}: generating ${speakIdx.length} chunks (shared Vocello seed)…`);
      await new Promise((r) => setImmediate(r));
      const audios = await tts.generateMany(texts, { voice, speed });
      for (let j = 0; j < speakIdx.length; j++) {
        throwIfAborted(signal);
        audioByCi.set(speakIdx[j], audios[j]);
        log(`voice ${scene.id}: chunk ${speakIdx[j] + 1}/${chunks.length} done`);
        await new Promise((r) => setImmediate(r));
      }
    } else {
      for (let j = 0; j < speakIdx.length; j++) {
        throwIfAborted(signal);
        const ci = speakIdx[j];
        const speakerId =
          normalizeSpeakerId(chunks[ci].speakerId) ||
          normalizeSpeakerId(scene?.attrs?.speaker) ||
          '';
        const chunkVoice = resolveChunkVoice(video, engine, ttsCfg, speakerId);
        const voiceTag =
          engine === 'drama' && speakerId
            ? ` speaker=${speakerId}`
            : engine === 'kokoro' && speakerId && chunkVoice !== voice
              ? ` voice=${chunkVoice}`
              : '';
        log(`voice ${scene.id}: chunk ${ci + 1}/${chunks.length}${voiceTag}`);
        await new Promise((r) => setImmediate(r));
        const genOpts = { voice: chunkVoice || voice, speed };
        if (engine === 'drama') {
          const dramaId = chunkVoice && chunkVoice !== 'none' ? chunkVoice : speakerId;
          if (dramaId && dramaId !== 'none') genOpts.speakerId = dramaId;
        }
        const audio = await tts.generate(texts[j], genOpts);
        audioByCi.set(ci, audio);
        log(`voice ${scene.id}: chunk ${ci + 1}/${chunks.length} done`);
        await new Promise((r) => setImmediate(r));
      }
    }
  }

  for (let ci = 0; ci < chunks.length; ci++) {
    const chunk = chunks[ci];
    const gap = ci === 0 ? 0 : chunk.gapBefore;
    if (gap > 0) {
      pieces.push(new Float32Array(Math.round(gap * sr)));
      cursor += Math.round(gap * sr);
    }

    const audio = audioByCi.get(ci);
    if (!audio) continue;

    const samples = trimSilence(audio.audio, audio.sampling_rate || sr);
    const start = cursor / sr;
    const dur = samples.length / sr;
    pieces.push(samples);
    cursor += samples.length;

    for (const name of chunk.marks || []) {
      marks[name] = round(start);
    }

    const si = chunk.sentenceIndex ?? 0;
    const captionText = stripDramaMarkup(chunk.text);
    const speakerId =
      normalizeSpeakerId(chunk.speakerId) || normalizeSpeakerId(scene?.attrs?.speaker) || '';
    chunkInfo.push({
      index: ci,
      start: round(start),
      end: round(start + dur),
      dur: round(dur),
      text: chunk.text,
      caption: captionText,
      marks: chunk.marks || [],
      sentence: !!chunk.sentence,
      sentenceIndex: si,
      ...(speakerId ? { speakerId } : {}),
    });

    const acc = sentenceAcc.get(si) || { index: si, start, end: start + dur, texts: [], speakerId: '' };
    if (!sentenceAcc.has(si)) acc.start = start;
    acc.end = start + dur;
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

  writeWav(files.wav, concatAudio(pieces), sr);

  const info = {
    hash,
    id: scene.id,
    duration: round(cursor / sr),
    sampleRate: sr,
    bytes: fs.statSync(files.wav).size,
    chunks: chunkInfo,
    marks,
    sentences,
  };
  writeJsonAtomic(files.json, info);
  return info;
}

/**
 * Synthesize all scenes. Returns { [id]: voiceInfo }.
 */
export async function synthesize(
  project,
  { force = false, log = () => {}, signal, voiceSubdir = 'voice' } = {},
) {
  throwIfAborted(signal);
  const { script, video, paths } = project;
  const subdir = voiceSubdir || 'voice';
  fs.mkdirSync(path.join(paths.build, subdir), { recursive: true });

  const estimate = estimateLength(project);
  if (estimate) log(`voice: ${estimateLine(estimate)}`);

  const ttsCfg = loadTtsSettings();
  const engineMeta = engineMetaFor(video, ttsCfg);

  const result = {};
  const todo = [];

  for (const scene of script.scenes) {
    const chunks = sceneVoiceChunks(scene, video);
    const hash = speechHash(scene, chunks, video, engineMeta);
    const files = voicePaths(project, scene.id, { subdir });
    const cached = readCached(files);
    // Prefer prevailing on-disk voice (including Chunks-tab replaces) over resynth.
    // Only synthesize when missing or --force — so Make video keeps finetuned takes.
    if (!force && cached && fs.existsSync(files.wav)) {
      result[scene.id] = cached;
      if (cached.hash === hash) {
        log(`voice ${scene.id}: cache hit (${cached.duration}s)`);
      } else {
        log(
          `voice ${scene.id}: reuse existing (${cached.duration}s; script/settings differ — --force to resynth)`,
        );
      }
    } else {
      todo.push({ scene, chunks, hash });
    }
  }

  if (!todo.length) return result;

  const needsSpeech = todo.some((t) => t.chunks.length);
  const tts = needsSpeech ? await loadSpeechEngine(video, { log, settings: ttsCfg }) : null;

  try {
    for (const { scene, chunks, hash } of todo) {
      throwIfAborted(signal);
      const t0 = Date.now();
      const info = await renderScene({
        scene,
        chunks,
        hash,
        video,
        tts,
        paths,
        log,
        signal,
        voiceSubdir: subdir,
      });
      result[scene.id] = info;
      log(
        `voice ${scene.id}: ${info.duration}s` +
          (chunks.length ? ` (${chunks.length} chunk${chunks.length === 1 ? '' : 's'})` : '') +
          `, made in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
      );
    }
  } finally {
    if (tts?.close) await tts.close();
  }

  return result;
}

/**
 * Verify WAV duration matches voice JSON within toleranceMs.
 */
export function verifyVoiceDuration(project, id, { toleranceMs = 50, voiceSubdir = 'voice' } = {}) {
  const files = voicePaths(project, id, { subdir: voiceSubdir });
  if (!fs.existsSync(files.wav) || !fs.existsSync(files.json)) {
    throw new ApexError(`missing voice for scene "${id}"`, {
      code: 'missing_voice',
      path: `build/${voiceSubdir || 'voice'}/${id}.wav`,
      rule: 'voice',
    });
  }
  const info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  const wav = readWav(files.wav);
  const deltaMs = Math.abs(wav.duration - info.duration) * 1000;
  return { id, wav: wav.duration, json: info.duration, deltaMs, ok: deltaMs <= toleranceMs };
}
