/**
 * One-sentence voice clone for the Live voice tab.
 * Uses the Drama engine Export WAV already calls for a spoken line.
 * The worker stays loaded so the next sentence does not reload the model.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { ffmpegPath } from './ffmpeg.js';
import { applyDramaEmotion } from './tts/drama-markup.js';
import { loadTtsSettings } from './tts/config.js';
import { createDramaWorker } from './tts/drama.js';
import { DRAMA_VOICE_NONE, listDramaVoices } from './tts/drama-voices.js';
import { encodeWavBuffer } from './wav.js';

const LANGS = new Set(['en', 'zh-HK', 'zh-CN']);
const MAX_CHARS = 2000;

let worker = null;
let workerKey = '';
let queue = Promise.resolve();

function settingsKey(cfg) {
  const drama = cfg.drama || {};
  return [drama.baseUrl || '', drama.backend || ''].join('|');
}

/** Drop the cached worker. Tests call this so a mock engine does not linger. */
export async function resetLiveVoiceWorker() {
  const current = worker;
  worker = null;
  workerKey = '';
  if (current?.close) await current.close();
}

async function ensureWorker(cfg, lang) {
  const key = settingsKey(cfg);
  if (worker && workerKey === key) return worker;
  if (worker?.close) await worker.close();
  worker = createDramaWorker({ log: () => {}, settings: cfg, videoLang: lang });
  workerKey = key;
  return worker;
}

async function synthesizeNow({ text, voiceId, lang, emotion } = {}) {
  const line = String(text || '').replace(/\s+/g, ' ').trim();
  if (!line) {
    throw new ApexError('Say a sentence first — the transcript is empty', {
      code: 'missing_text',
      path: 'text',
      rule: 'required',
    });
  }
  if (line.length > MAX_CHARS) {
    throw new ApexError(`Sentence is too long (max ${MAX_CHARS} characters)`, {
      code: 'bad_text',
      path: 'text',
      rule: 'length',
    });
  }

  const id = String(voiceId || '').trim();
  if (!id || id === DRAMA_VOICE_NONE) {
    throw new ApexError('Pick a voice clone', {
      code: 'missing_voice',
      path: 'voiceId',
      rule: 'required',
    });
  }

  const cfg = loadTtsSettings();
  const known = listDramaVoices(cfg.drama).some((v) => v.id === id);
  if (!known) {
    throw new ApexError(`Unknown voice clone "${id}"`, {
      code: 'unknown_voice',
      path: 'voiceId',
      rule: 'voice',
    });
  }

  const language = LANGS.has(lang) ? lang : 'zh-HK';
  const spoken = applyDramaEmotion(line, emotion);
  const engine = await ensureWorker(cfg, language);
  const audio = await engine.generate(spoken, { speakerId: id, language });
  const samples = audio?.audio || audio?.samples;
  const rate = audio?.sampling_rate || audio?.sampleRate;
  if (!samples || !rate) {
    throw new ApexError('Drama returned no audio', {
      code: 'bad_audio',
      path: 'voice',
      rule: 'audio',
    });
  }
  return {
    wav: encodeWavBuffer(samples, rate),
    voiceId: id,
    language,
    text: line,
  };
}

function safeName(value) {
  return String(value || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .trim();
}

/** `Thomas_你好世界.wav` — clone label plus the first 5 characters of the sentence. */
export function liveCloneWavName(label, text) {
  const voice = safeName(label) || 'voice';
  const compact = safeName(String(text || '').replace(/\s+/g, ' '));
  const head = Array.from(compact).slice(0, 5).join('') || 'take';
  return `${voice}_${head}.wav`;
}

/**
 * Write a clone WAV into a folder the user already chose.
 * A second take with the same name gets `-2`, `-3`, and so on.
 */
export function saveLiveWav(dir, label, text, wav) {
  const folder = path.resolve(String(dir || ''));
  let stat;
  try {
    stat = fs.statSync(folder);
  } catch {
    stat = null;
  }
  if (!stat?.isDirectory()) {
    throw new ApexError('Choose a folder for the WAV file', {
      code: 'bad_folder',
      path: 'saveDir',
      rule: 'directory',
    });
  }
  const filename = liveCloneWavName(label, text);
  const stem = filename.slice(0, -4);
  let file = path.join(folder, filename);
  let n = 2;
  while (fs.existsSync(file)) {
    file = path.join(folder, `${stem}-${n}.wav`);
    n += 1;
  }
  fs.writeFileSync(file, wav);
  const mp3 = file.replace(/\.wav$/i, '.mp3');
  const encoded = spawnSync(
    ffmpegPath(),
    ['-hide_banner', '-y', '-i', file, '-codec:a', 'libmp3lame', '-q:a', '4', mp3],
    { encoding: 'utf8' },
  );
  if (encoded.status !== 0 || !fs.existsSync(mp3)) {
    throw new ApexError(
      `Could not make a WhatsApp MP3: ${String(encoded.stderr || 'ffmpeg failed').slice(-200)}`,
      { code: 'bad_audio', path: 'mp3', rule: 'ffmpeg' },
    );
  }
  return {
    file,
    filename: path.basename(file),
    mp3,
    mp3Name: path.basename(mp3),
  };
}

/**
 * Synthesize one spoken line with a Drama voice clone.
 * Requests run one at a time on the warm worker.
 */
export function synthesizeLiveVoice(opts) {
  const run = queue.then(() => synthesizeNow(opts));
  queue = run.then(
    () => {},
    () => {},
  );
  return run;
}
