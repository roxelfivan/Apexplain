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
import { loadTtsSettings, resolveTtsEngine, ttsCacheFingerprint } from './tts/config.js';
import { DRAMA_MODEL } from './tts/drama.js';
import { hasSpeakableAfterStrip, stripDramaMarkup } from './tts/drama-markup.js';
import { concatAudio, trimSilence, writeWav, readWav } from './wav.js';
import { TTS_MODEL, TTS_SAMPLE_RATE, ttsDtype } from './models.js';

const PIPELINE = 5;
const round = (v) => Math.round(v * 1000) / 1000;

function normalizeSpeakerId(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase();
}

export function voicePaths(project, id) {
  const dir = path.join(project.paths.build, 'voice');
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

/** Effective narrator voice id for an engine (hash + synthesize). */
export function resolveNarrationVoice(video, engine, ttsCfg = loadTtsSettings()) {
  if (engine === 'drama') return video.voice || 'drama';
  if (engine === 'vocello') return video.voice || 'vocello';
  return video.voice || ttsCfg.kokoro?.voice || 'af_heart';
}

/** Effective playback speed including pace. */
export function resolveNarrationSpeed(video, engine, ttsCfg = loadTtsSettings()) {
  if (engine === 'kokoro') {
    return (video.speed || ttsCfg.kokoro?.speed || 1) * (video.pace || 1);
  }
  return (video.speed || 1) * (video.pace || 1);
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
        sceneSpeaker: normalizeSpeakerId(scene?.attrs?.speaker) || '',
        chunks: chunks.map((c) => [
          c.gapBefore,
          c.text,
          c.marks || [],
          normalizeSpeakerId(c.speakerId) || '',
        ]),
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

async function renderScene({ scene, chunks, hash, video, tts, paths, log, signal }) {
  throwIfAborted(signal);
  const files = voicePaths({ paths }, scene.id);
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
        log(
          `voice ${scene.id}: chunk ${ci + 1}/${chunks.length}` +
            (engine === 'drama' && speakerId ? ` speaker=${speakerId}` : ''),
        );
        await new Promise((r) => setImmediate(r));
        const genOpts = { voice, speed };
        if (engine === 'drama' && speakerId) genOpts.speakerId = speakerId;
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

    const acc = sentenceAcc.get(si) || { index: si, start, end: start + dur, texts: [] };
    if (!sentenceAcc.has(si)) acc.start = start;
    acc.end = start + dur;
    if (captionText) acc.texts.push(captionText);
    sentenceAcc.set(si, acc);
  }

  const sentences = [...sentenceAcc.values()]
    .sort((a, b) => a.index - b.index)
    .map((s) => ({
      index: s.index,
      start: round(s.start),
      dur: round(s.end - s.start),
      text: s.texts.reduce((a, b) => joinSpoken(a, b), ''),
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
export async function synthesize(project, { force = false, log = () => {}, signal } = {}) {
  throwIfAborted(signal);
  const { script, video, paths } = project;
  fs.mkdirSync(path.join(paths.build, 'voice'), { recursive: true });

  const estimate = estimateLength(project);
  if (estimate) log(`voice: ${estimateLine(estimate)}`);

  const ttsCfg = loadTtsSettings();
  const engineMeta = engineMetaFor(video, ttsCfg);

  const result = {};
  const todo = [];

  for (const scene of script.scenes) {
    const chunks = sceneVoiceChunks(scene, video);
    const hash = speechHash(scene, chunks, video, engineMeta);
    const files = voicePaths(project, scene.id);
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
export function verifyVoiceDuration(project, id, { toleranceMs = 50 } = {}) {
  const files = voicePaths(project, id);
  if (!fs.existsSync(files.wav) || !fs.existsSync(files.json)) {
    throw new ApexError(`missing voice for scene "${id}"`, {
      code: 'missing_voice',
      path: `build/voice/${id}.wav`,
      rule: 'voice',
    });
  }
  const info = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  const wav = readWav(files.wav);
  const deltaMs = Math.abs(wav.duration - info.duration) * 1000;
  return { id, wav: wav.duration, json: info.duration, deltaMs, ok: deltaMs <= toleranceMs };
}
