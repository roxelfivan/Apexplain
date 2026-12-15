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
  resolveProjectTtsEngine,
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

/** Speakers ids missing from script.md ({speaker=} / @id:). */
export function findMissingSpeakerCast(scriptMd, speakerIds = []) {
  const text = String(scriptMd || '');
  const missing = [];
  for (const id of speakerIds) {
    const sid = normalizeSpeakerId(id);
    if (!sid) continue;
    const reAttr = new RegExp(`\\{speaker\\s*=\\s*${sid}\\b`, 'i');
    const reAt = new RegExp(`@${sid}\\s*:`, 'i');
    if (!reAttr.test(text) && !reAt.test(text)) missing.push(sid);
  }
  return missing;
}

/**
 * Deterministically ensure every Speakers-tab id appears in script.md
 * via ## scene {speaker=id} and/or @id: lines. Used after Autogenerate
 * so casting does not depend on the LLM alone.
 */
export function applySpeakerCastToScript(scriptMd, speakerIds = []) {
  const ids = [...new Set((speakerIds || []).map((id) => normalizeSpeakerId(id)).filter(Boolean))];
  const original = String(scriptMd || '');
  if (!ids.length) return { script: original, changed: false, applied: [] };
  if (!findMissingSpeakerCast(original, ids).length) {
    return { script: original, changed: false, applied: [] };
  }

  const headingRe = /^##\s+([^\s{]+)\s*(?:\{([^}]*)\})?\s*$/;
  const lines = original.split('\n');
  const sceneLineIdx = [];
  for (let i = 0; i < lines.length; i++) {
    if (headingRe.test(lines[i].trim())) sceneLineIdx.push(i);
  }
  if (!sceneLineIdx.length) return { script: original, changed: false, applied: [] };

  const applied = [];
  const missing = findMissingSpeakerCast(lines.join('\n'), ids);
  const queue = missing.slice();
  let rr = 0;

  for (const li of sceneLineIdx) {
    const trimmed = lines[li].trim();
    const m = headingRe.exec(trimmed);
    if (!m) continue;
    if (/\bspeaker\s*=/i.test(trimmed)) continue;
    const sid = queue.length ? queue.shift() : ids[rr++ % ids.length];
    const sceneId = m[1];
    const attrs = (m[2] || '').trim();
    const merged = attrs ? `speaker=${sid}, ${attrs}` : `speaker=${sid}`;
    lines[li] = `## ${sceneId} {${merged}}`;
    applied.push(sid);
  }

  let out = lines.join('\n');
  let still = findMissingSpeakerCast(out, ids);
  for (let s = 0; s < still.length; s++) {
    const sid = still[s];
    // Prefer a scene that does not already mention this id; fall back to scene 0.
    const hi = sceneLineIdx[Math.min(s + 1, sceneLineIdx.length - 1)] ?? sceneLineIdx[0];
    let insertAt = hi + 1;
    while (
      insertAt < lines.length &&
      (!lines[insertAt].trim() ||
        lines[insertAt].trim().startsWith('>') ||
        lines[insertAt].trim().startsWith('#'))
    ) {
      insertAt++;
    }
    if (insertAt < lines.length && !/^##\s+/.test(lines[insertAt].trim())) {
      if (!new RegExp(`@${sid}\\s*:`, 'i').test(lines[insertAt])) {
        lines[insertAt] = `@${sid}: ${lines[insertAt].replace(/^@[a-z0-9-]+:\s*/i, '')}`;
        applied.push(sid);
      }
    } else {
      // No narration yet — set scene default speaker on the heading.
      const trimmed = lines[hi].trim();
      const m = headingRe.exec(trimmed);
      if (m && !/\bspeaker\s*=/i.test(trimmed)) {
        const attrs = (m[2] || '').trim();
        const merged = attrs ? `speaker=${sid}, ${attrs}` : `speaker=${sid}`;
        lines[hi] = `## ${m[1]} {${merged}}`;
        applied.push(sid);
      }
    }
    out = lines.join('\n');
  }

  out = lines.join('\n');
  const left = findMissingSpeakerCast(out, ids);
  return {
    script: out,
    changed: applied.length > 0,
    applied: [...new Set(applied)],
    missing: left,
  };
}

/**
 * Validate Speakers-tab cast vs script markup and engine voice maps.
 * Throws when Speakers are configured but script casting is incomplete/extra,
 * or when Drama/Kokoro refs are missing.
 */
export function checkProjectSpeakers(project, { ttsCfg = loadTtsSettings() } = {}) {
  const { script, video } = project;
  const engine = resolveProjectTtsEngine(video, ttsCfg);
  const speakersMap =
    video.speakers && typeof video.speakers === 'object' && !Array.isArray(video.speakers)
      ? video.speakers
      : {};
  const configured = Object.keys(speakersMap)
    .map((id) => normalizeSpeakerId(id))
    .filter(Boolean)
    .sort();
  const speakerIds = collectSpeakerIds(script, video);
  const notes = [];

  // Speakers tab is the cast source of truth when the script uses speaker markup
  // or when Speakers map real Drama/Kokoro voices (not drama:"none" placeholders).
  const hasVoiceMaps = configured.some((id) => {
    const e = speakersMap[id] || {};
    const drama = normalizeSpeakerId(e.drama);
    const kokoro = String(e.kokoro || '').trim();
    return (drama && drama !== 'none') || Boolean(kokoro);
  });
  const castingActive = speakerIds.length > 0 || hasVoiceMaps;
  if (configured.length && castingActive) {
    const missing = configured.filter((id) => !speakerIds.includes(id));
    const extras = speakerIds.filter((id) => !configured.includes(id));
    // #region agent log
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'495139'},body:JSON.stringify({sessionId:'495139',location:'voice.js:checkProjectSpeakers',message:'Speakers tab vs script cast check',data:{engine,configured,speakerIds,missing,extras,hasVoiceMaps,castingActive,dramaMapped:configured.map((id)=>({id,drama:speakersMap[id]?.drama||null,kokoro:speakersMap[id]?.kokoro||null}))},timestamp:Date.now(),hypothesisId:'SPEAKERS',runId:'post-fix'})}).catch(()=>{});
    // #endregion
    if (missing.length || extras.length) {
      const bits = [];
      if (missing.length) bits.push(`missing cast for Speakers-tab id(s): ${missing.join(', ')}`);
      if (extras.length) bits.push(`script uses id(s) not in Speakers tab: ${extras.join(', ')}`);
      throw new ApexError(
        `voice must stay confined to Speakers tab — ${bits.join('; ')}. Add ## scene {speaker=id} or @id: for every Speakers id (${configured.join(', ')}).`,
        {
          code: 'bad_speaker',
          path: 'script.md',
          rule: 'speakers_cast',
          hint: 'Run Autogenerate with Speakers configured, or edit script.md so every Speakers-tab id appears as {speaker=} / @id:.',
        },
      );
    }
  }

  if (!speakerIds.length) return { ok: true, speakerIds, notes, engine };

  if (engine === 'vocello') {
    notes.push(
      `speakers ${speakerIds.join(', ')} ignored — Vocello uses a single designed voice (map Drama/Kokoro on Speakers to use per-speaker voices)`,
    );
    return { ok: true, speakerIds, notes, engine };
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
    return { ok: true, speakerIds, notes, engine };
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
  return { ok: true, speakerIds, notes, engine };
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
  const engine = resolveProjectTtsEngine(video, ttsCfg);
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
  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'495139'},body:JSON.stringify({sessionId:'495139',location:'voice.js:resolveChunkVoice',message:'Vocello chunk voice forced to narrator',data:{engine,speakerId:sid,entry,narrator,ignoredDrama:entry?.drama||null,ignoredKokoro:entry?.kokoro||null},timestamp:Date.now(),hypothesisId:'B'})}).catch(()=>{});
  // #endregion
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
  const engine = engineMeta.engine || resolveProjectTtsEngine(video, ttsCfg);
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
  const engine = tts?.engine || resolveProjectTtsEngine(video, ttsCfg);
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
    const speakerPerChunk = speakIdx.map((ci) => {
      const speakerId =
        normalizeSpeakerId(chunks[ci].speakerId) ||
        normalizeSpeakerId(scene?.attrs?.speaker) ||
        '';
      return {
        ci,
        speakerId,
        resolvedVoice: resolveChunkVoice(video, engine, ttsCfg, speakerId),
      };
    });
    // #region agent log
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'495139'},body:JSON.stringify({sessionId:'495139',location:'voice.js:synthesize',message:'Per-chunk Speakers voice resolution',data:{sceneId:scene.id,engine,voice,speed,chunkCount:speakIdx.length,speakers:video.speakers||null,speakerPerChunk},timestamp:Date.now(),hypothesisId:'SPEAKERS',runId:'post-fix'})}).catch(()=>{});
    // #endregion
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
        const speakerId = speakerPerChunk[j].speakerId;
        const chunkVoice = speakerPerChunk[j].resolvedVoice;
        const voiceTag =
          engine === 'drama' && speakerId
            ? ` speaker=${speakerId}→${chunkVoice}`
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

  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '01dbbf' },
    body: JSON.stringify({
      sessionId: '01dbbf',
      runId: 'pre-fix',
      hypothesisId: 'C',
      location: 'voice.js:synthesize',
      message: 'synthesize plan',
      data: {
        voiceSubdir: subdir,
        force: !!force,
        sceneIds: script.scenes.map((s) => s.id),
        todo: todo.map((t) => ({
          id: t.scene.id,
          chunkCount: t.chunks.length,
          firstChunk: String(t.chunks[0]?.text || '').slice(0, 120),
          spokenHead: String(t.scene.spoken || t.scene.text || '').slice(0, 120),
        })),
        cachedIds: Object.keys(result),
      },
      timestamp: Date.now(),
    }),
  }).catch(() => {});
  // #endregion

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
