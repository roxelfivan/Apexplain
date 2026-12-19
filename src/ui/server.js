/**
 * Local web UI for Apexplain (default http://127.0.0.1:3847).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApexError, cancelledError } from '../errors.js';
import { doctor } from '../doctor.js';
import { generateExplainer, slugifyName } from '../generate.js';
import { transitionAlias } from '../hyperframes/registry.js';
import {
  applyHtmlPreviewComment,
  applyHtmlPreviewLayout,
  reviewFreeformHtml,
} from '../review-html.js';
import {
  adoptNewHtmlIntoScenes,
  generateNewHtml,
  getNewHtmlAdoptStatus,
  renderNewHtmlPageFromProject,
} from '../new-html.js';
import { ensurePhotoFirstImages } from '../llm/parse.js';
import { initProject } from '../init.js';
import { llmReady } from '../llm/complete.js';
import { LLM_PROVIDERS, publicLlmSettings, saveLlmSettings } from '../llm/config.js';
import { loadGemma, probeGemma } from '../llm/gemma.js';
import {
  defaultVoiceForLang,
  DRAMA_LANGUAGES,
  loadTtsSettings,
  publicTtsSettings,
  resolveProjectTtsEngine,
  resolveTtsEngine,
  saveTtsSettings,
} from '../tts/config.js';
import {
  deleteDramaVoice,
  ensureDramaVoicePreset,
  fishDramaVoicePresetIds,
  getDramaVoiceAudioPath,
  importDramaVoice,
  listDramaVoices,
  renameDramaVoice,
} from '../tts/drama-voices.js';
import { make } from '../make.js';
import {
  cancelDramaDownload,
  clearDrama,
  clearKokoro,
  clearVocello,
  exportDrama,
  exportKokoro,
  exportVocello,
  getDramaDownloadStats,
  importDrama,
  importKokoro,
  importVocello,
  modelsSnapshot,
  setupDrama,
  setupKokoro,
  setupVocello,
  startDramaServer,
  stopDramaServer,
} from '../model-manager.js';
import { assignAssetsWithLlm, tagProjectAssets } from '../asset-tags.js';
import {
  deleteAssetFile,
  deleteMusicFile,
  listAssets,
  listMusicAssets,
  resolveAssetPath,
  resolveMusicPath,
  writeAssetFile,
  writeMusicFile,
} from '../assets.js';
import { packageVersion, projectPaths, ROOT } from '../paths.js';
import { loadProject } from '../project.js';
import {
  assignEmojiToScenes,
  ensureTwemojiNotice,
  loadTwemojiCatalog,
  probeTwemoji,
  resolveTwemojiRef,
  setupTwemoji,
  TWEMOJI_NOTICE,
} from '../twemoji.js';
import { DRAMA_EMOTION_PRESETS } from '../tts/drama-markup.js';
import { exportScriptWav, wavToMp3 } from '../audio-export.js';
import { saveLiveWav, synthesizeLiveVoice } from '../live-voice.js';
import { transcribeRecording } from '../speech-local.js';
import {
  chunkAudioToWavBuffer,
  listVoiceChunks,
  previewPaths,
  readChunkAudio,
  recreateChunk,
  replaceChunk,
} from '../voice-chunks.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');

function videosRoot() {
  return process.env.APEXPLAIN_VIDEOS || path.join(ROOT, 'videos');
}

function safeProjectName(name) {
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
    throw new ApexError('project name must be letters, numbers, _ or -', {
      code: 'bad_name',
      path: 'name',
      rule: 'pattern',
    });
  }
  return name;
}

function projectDir(name) {
  const n = safeProjectName(name);
  const dir = path.resolve(videosRoot(), n);
  const root = path.resolve(videosRoot());
  if (!dir.startsWith(root + path.sep) && dir !== root) {
    throw new ApexError('invalid project path', { code: 'bad_path', rule: 'path' });
  }
  return dir;
}

function readRawBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new ApexError('recording is too large', { code: 'bad_audio', path: 'audio', rule: 'size' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new ApexError(`bad JSON body: ${e.message}`, { code: 'bad_json', rule: 'json' }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(text);
}

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.mp4')) return 'video/mp4';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.jpg') || file.endsWith('.jpeg')) return 'image/jpeg';
  if (file.endsWith('.webp')) return 'image/webp';
  if (file.endsWith('.gif')) return 'image/gif';
  if (file.endsWith('.wav')) return 'audio/wav';
  if (file.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

function listProjects() {
  const root = videosRoot();
  fs.mkdirSync(root, { recursive: true });
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const dir = path.join(root, d.name);
      const paths = projectPaths(dir);
      let title = d.name;
      let lang = 'en';
      let hasVideo = false;
      try {
        if (fs.existsSync(paths.video)) {
          const v = JSON.parse(fs.readFileSync(paths.video, 'utf8'));
          title = v.title || title;
          lang = v.lang || 'en';
        }
        hasVideo = fs.existsSync(paths.outVideo);
      } catch {
        /* ignore */
      }
      return { name: d.name, title, lang, hasVideo };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

function startSse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  if (res.socket) res.socket.setNoDelay(true);
  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const log = async (line) => {
    send('log', { line: String(line) });
    await new Promise((r) => setImmediate(r));
  };
  log.update = (msg) => {
    send('progress', { line: String(msg) });
  };
  log.download = (payload) => {
    send('download', payload && typeof payload === 'object' ? payload : { label: String(payload) });
  };
  return { send, log };
}

async function streamApiJob(res, fn) {
  const { send, log } = startSse(res);
  send('status', { state: 'started' });
  try {
    const result = await fn(log);
    send('status', { state: 'done' });
    send('done', { ok: true, result: result || null, models: await modelsSnapshot() });
  } catch (err) {
    send('status', { state: 'error' });
    send('error', {
      message: err.message,
      path: err.path,
      rule: err.rule,
      hint: err.hint,
      code: err.code,
    });
  }
  res.end();
}

async function handleApi(req, res, url) {
  try {
    if (req.method === 'GET' && url.pathname === '/api/meta') {
      return sendJson(res, 200, {
        ok: true,
        version: packageVersion(),
        videosRoot: videosRoot(),
        doctor: doctor({ lang: 'en' }),
        doctorZh: doctor({ lang: 'zh-HK' }),
        doctorZhCn: doctor({ lang: 'zh-CN' }),
        llm: { ...publicLlmSettings(), ready: llmReady(), gemma: probeGemma() },
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/models') {
      return sendJson(res, 200, await modelsSnapshot());
    }

    if (req.method === 'POST' && url.pathname === '/api/models/kokoro/setup') {
      return streamApiJob(res, (log) => setupKokoro({ log }));
    }
    if (req.method === 'POST' && url.pathname === '/api/models/vocello/setup') {
      return streamApiJob(res, (log) => setupVocello({ log }));
    }
    if (req.method === 'POST' && url.pathname === '/api/models/drama/setup') {
      return streamApiJob(res, (log) => setupDrama({ log }));
    }
    if (req.method === 'GET' && url.pathname === '/api/models/drama/download') {
      return sendJson(res, 200, { ok: true, download: getDramaDownloadStats() });
    }
    if (req.method === 'POST' && url.pathname === '/api/models/drama/download/cancel') {
      return streamApiJob(res, (log) => cancelDramaDownload({ log }));
    }
    if (req.method === 'POST' && url.pathname === '/api/models/kokoro/clear') {
      return sendJson(res, 200, { ok: true, probe: clearKokoro(), models: await modelsSnapshot() });
    }
    if (req.method === 'POST' && url.pathname === '/api/models/vocello/clear') {
      return streamApiJob(res, (log) => clearVocello({ log }));
    }
    if (req.method === 'POST' && url.pathname === '/api/models/drama/clear') {
      return sendJson(res, 200, { ok: true, probe: clearDrama(), models: await modelsSnapshot() });
    }
    if (req.method === 'POST' && url.pathname === '/api/models/drama/serve/start') {
      return streamApiJob(res, (log) => startDramaServer({ log, waitHealth: true }));
    }
    if (req.method === 'POST' && url.pathname === '/api/models/drama/serve/stop') {
      return streamApiJob(res, (log) => stopDramaServer({ log }));
    }

    const modelIo = url.pathname.match(/^\/api\/models\/(kokoro|vocello|drama)\/(export|import)$/);
    if (modelIo && req.method === 'POST') {
      const [, engine, action] = modelIo;
      const body = await readBody(req);
      const dest = body.path;
      let lastSave;
      let probe;
      if (engine === 'kokoro' && action === 'export') lastSave = exportKokoro(dest);
      else if (engine === 'kokoro' && action === 'import') probe = importKokoro(dest);
      else if (engine === 'vocello' && action === 'export') lastSave = exportVocello(dest);
      else if (engine === 'vocello' && action === 'import') probe = importVocello(dest);
      else if (engine === 'drama' && action === 'export') lastSave = exportDrama(dest);
      else probe = importDrama(dest);
      return sendJson(res, 200, {
        ok: true,
        lastSave: lastSave || null,
        probe: probe || null,
        models: await modelsSnapshot(),
      });
    }

    if (req.method === 'GET' && url.pathname === '/api/settings') {
      return sendJson(res, 200, {
        ok: true,
        ...publicLlmSettings(),
        tts: publicTtsSettings(),
        providers: LLM_PROVIDERS.map((p) => ({
          id: p.id,
          label: p.label,
          requiresApiKey: p.requiresApiKey,
          defaultEndpoint: p.defaultEndpoint,
          defaultModel: p.defaultModel,
          modelPresets: p.modelPresets,
          helpText: p.helpText,
          apiKeyPlaceholder: p.apiKeyPlaceholder,
        })),
        ready: llmReady(),
        gemma: probeGemma(),
      });
    }

    if (req.method === 'PUT' && url.pathname === '/api/settings') {
      const body = await readBody(req);
      const saved = saveLlmSettings({
        provider: body.provider,
        apiEndpoint: body.apiEndpoint,
        model: body.model,
        apiKey: body.apiKey,
        clearApiKey: !!body.clearApiKey,
      });
      let tts = publicTtsSettings();
      if (body.tts && typeof body.tts === 'object') {
        // Preserve voices map unless the client sends one (library managed via /api/tts/voices).
        const cur = loadTtsSettings();
        const nextTts = { ...body.tts };
        if (nextTts.drama && typeof nextTts.drama === 'object' && nextTts.drama.voices == null) {
          nextTts.drama = { ...nextTts.drama, voices: cur.drama.voices || {} };
        }
        tts = publicTtsSettings(saveTtsSettings(nextTts));
      }
      return sendJson(res, 200, {
        ok: true,
        ...publicLlmSettings(saved),
        tts,
        ready: llmReady(saved),
        gemma: probeGemma(),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/live-transcribe') {
      const lang = url.searchParams.get('lang') || req.headers['x-live-lang'] || 'zh-HK';
      try {
        const audio = await readRawBody(req);
        const result = transcribeRecording(audio, String(lang));
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        const client =
          err.code === 'missing_audio' ||
          err.code === 'bad_audio' ||
          err.code === 'missing_text' ||
          err.code === 'speech_denied' ||
          err.code === 'speech_failed' ||
          err.code === 'speech_compile';
        return sendJson(res, client ? 400 : 500, {
          ok: false,
          error: err.message,
          path: err.path,
          rule: err.rule,
          hint: err.hint,
          code: err.code,
        });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/live-folder') {
      const picked = spawnSync(
        'osascript',
        ['-e', 'POSIX path of (choose folder with prompt "Save clone WAV files")'],
        { encoding: 'utf8' },
      );
      if (picked.status !== 0) {
        const canceled = /cancel/i.test(`${picked.stderr || ''} ${picked.stdout || ''}`);
        return sendJson(res, canceled ? 200 : 400, {
          ok: !canceled ? false : true,
          canceled,
          error: canceled ? 'Folder choice canceled' : 'Could not choose a folder',
          code: canceled ? 'canceled' : 'bad_folder',
        });
      }
      const folder = String(picked.stdout || '').trim().replace(/\/$/, '');
      if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
        return sendJson(res, 400, { ok: false, error: 'That folder is not available', code: 'bad_folder' });
      }
      return sendJson(res, 200, { ok: true, path: folder });
    }

    if (req.method === 'POST' && url.pathname === '/api/live-voice') {
      const body = await readBody(req);
      try {
        const { wav, text, voiceId } = await synthesizeLiveVoice({
          text: body.text,
          voiceId: body.voiceId,
          lang: body.lang,
          emotion: body.emotion,
        });
        let saved = null;
        if (body.saveDir) {
          const voices = listDramaVoices(loadTtsSettings().drama);
          const label = voices.find((voice) => voice.id === voiceId)?.label || voiceId;
          saved = saveLiveWav(body.saveDir, label, text, wav);
        }
        const filename = saved?.filename || 'clone.wav';
        const headers = {
          'Content-Type': 'audio/wav',
          'Content-Length': wav.length,
          'Cache-Control': 'no-store',
          'Content-Disposition': `inline; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        };
        if (saved) {
          headers['X-Live-Filename'] = encodeURIComponent(saved.filename);
          headers['X-Live-Saved'] = encodeURIComponent(saved.file);
          if (saved.mp3Name) headers['X-Live-Mp3'] = encodeURIComponent(saved.mp3Name);
        }
        res.writeHead(200, headers);
        res.end(wav);
      } catch (err) {
        const client =
          err.code === 'missing_text' ||
          err.code === 'bad_text' ||
          err.code === 'missing_voice' ||
          err.code === 'unknown_voice' ||
          err.code === 'missing_drama_voice' ||
          err.code === 'bad_folder' ||
          err.code === 'bad_audio';
        sendJson(res, client ? 400 : 500, {
          ok: false,
          error: err.message,
          path: err.path,
          rule: err.rule,
          hint: err.hint,
          code: err.code,
        });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/tts/voices') {
      const cfg = loadTtsSettings();
      return sendJson(res, 200, {
        ok: true,
        voice: cfg.drama.voice || 'none',
        voices: listDramaVoices(cfg.drama),
        tts: publicTtsSettings(cfg),
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/tts/voices') {
      const body = await readBody(req);
      const b64 = body.data;
      if (typeof b64 !== 'string' || !b64) {
        throw new ApexError('upload needs base64 data', {
          code: 'bad_drama_voice',
          path: 'data',
          rule: 'required',
        });
      }
      const buffer = Buffer.from(b64, 'base64');
      const cfg = loadTtsSettings();
      const imported = importDramaVoice({
        name: body.name || body.label,
        label: body.label || body.name,
        filename: body.filename || 'reference.wav',
        refText: body.refText,
        buffer,
        dramaCfg: cfg.drama,
      });
      const voices = { ...(cfg.drama.voices || {}) };
      voices[imported.id] = {
        label: imported.label,
        refAudio: imported.refAudio,
        refText: imported.refText,
      };
      const saved = saveTtsSettings({
        drama: {
          voices,
          voice: body.setActive ? imported.id : cfg.drama.voice,
        },
      });
      return sendJson(res, 200, {
        ok: true,
        voice: imported,
        voices: listDramaVoices(saved.drama),
        tts: publicTtsSettings(saved),
      });
    }

    const voiceOne = url.pathname.match(/^\/api\/tts\/voices\/([^/]+)$/);
    if (voiceOne && req.method === 'DELETE') {
      const id = decodeURIComponent(voiceOne[1]);
      deleteDramaVoice(id);
      const cfg = loadTtsSettings();
      const voices = { ...(cfg.drama.voices || {}) };
      delete voices[id];
      const nextVoice = cfg.drama.voice === id ? 'none' : cfg.drama.voice;
      const saved = saveTtsSettings({ drama: { voices, voice: nextVoice } });
      return sendJson(res, 200, {
        ok: true,
        id,
        voices: listDramaVoices(saved.drama),
        tts: publicTtsSettings(saved),
      });
    }

    if (voiceOne && req.method === 'PATCH') {
      const id = decodeURIComponent(voiceOne[1]);
      const body = await readBody(req);
      const renamed = renameDramaVoice(id, body.label);
      const cfg = loadTtsSettings();
      const voices = { ...(cfg.drama.voices || {}) };
      if (voices[id]) {
        voices[id] = { ...voices[id], label: renamed.label };
      } else {
        voices[id] = {
          label: renamed.label,
          refAudio: renamed.refAudio,
          refText: renamed.refText,
        };
      }
      const saved = saveTtsSettings({ drama: { voices } });
      return sendJson(res, 200, {
        ok: true,
        voice: renamed,
        voices: listDramaVoices(saved.drama),
        tts: publicTtsSettings(saved),
      });
    }

    const voiceAudio = url.pathname.match(/^\/api\/tts\/voices\/([^/]+)\/audio$/);
    if (voiceAudio && req.method === 'GET') {
      const id = decodeURIComponent(voiceAudio[1]);
      if (fishDramaVoicePresetIds().includes(id)) {
        try {
          await ensureDramaVoicePreset(id);
        } catch {
          /* fall through to missing-audio check */
        }
      }
      const audioPath = getDramaVoiceAudioPath(id);
      if (!audioPath || !fs.existsSync(audioPath)) {
        throw new ApexError(`voice audio missing for ${id}`, {
          code: 'missing_drama_voice',
          path: 'id',
          rule: 'ref_audio',
        });
      }
      const buf = fs.readFileSync(audioPath);
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length,
      });
      return res.end(buf);
    }

    if (req.method === 'POST' && url.pathname === '/api/settings/gemma/download') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      const logLine = async (line) => {
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
      };
      send('status', { state: 'started' });
      try {
        await loadGemma({ log: logLine, allowHf: true });
        const gemma = probeGemma();
        send('status', { state: 'done' });
        send('done', { ok: gemma.ok, gemma });
      } catch (err) {
        send('status', { state: 'error' });
        send('error', { message: err.message, path: err.path, rule: err.rule, hint: err.hint });
      }
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/projects') {
      return sendJson(res, 200, { ok: true, projects: listProjects(), root: videosRoot() });
    }

    if (req.method === 'POST' && url.pathname === '/api/projects') {
      const body = await readBody(req);
      const title = (body.title || '').trim() || body.name;
      let name = (body.name || '').trim() || slugifyName(title);
      try {
        name = safeProjectName(name);
      } catch (e) {
        const fixed = slugifyName(name || title);
        throw new ApexError(
          `project name must be letters, numbers, _ or - (try "${fixed}")`,
          { code: 'bad_name', path: 'name', rule: 'pattern', hint: `Use folder name: ${fixed}` },
        );
      }
      const dir = projectDir(name);
      const result = initProject(dir, {
        title: title || name,
        lang: body.lang || 'en',
        size: body.size || '16:9',
        theme: body.theme || 'studio',
        targetSeconds: body.targetSeconds,
      });
      return sendJson(res, 200, { ...result, name });
    }

    const deleteMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (deleteMatch && req.method === 'DELETE') {
      const name = decodeURIComponent(deleteMatch[1]);
      const dir = projectDir(name);
      if (!fs.existsSync(dir)) {
        throw new ApexError(`project not found: ${name}`, {
          code: 'missing_project',
          path: name,
          rule: 'exists',
        });
      }
      fs.rmSync(dir, { recursive: true, force: true });
      return sendJson(res, 200, { ok: true, removed: name });
    }

    async function runProjectGenerate(dir, body, { log = () => {}, signal } = {}) {
      const paths = projectPaths(dir);
      const video = JSON.parse(fs.readFileSync(paths.video, 'utf8'));
      // Prefer Speakers from the client (UI tab) so unsaved casting is not wiped.
      if (body.speakers && typeof body.speakers === 'object' && !Array.isArray(body.speakers)) {
        video.speakers = body.speakers;
      } else if (body.video != null) {
        try {
          const fromBody =
            typeof body.video === 'string' ? JSON.parse(body.video) : body.video;
          if (fromBody?.speakers && typeof fromBody.speakers === 'object') {
            video.speakers = fromBody.speakers;
          }
        } catch {
          /* ignore bad body.video */
        }
      }
      const title = (body.title || video.title || path.basename(dir)).trim();
      const lang = body.lang || video.lang || 'en';
      video.title = title;
      video.voice = video.voice || defaultVoiceForLang(lang);
      const rawTarget =
        body.targetSeconds !== undefined && body.targetSeconds !== null && body.targetSeconds !== ''
          ? Number(body.targetSeconds)
          : Number(video.targetSeconds);
      video.targetSeconds = Number.isFinite(rawTarget)
        ? Math.round(Math.min(600, Math.max(15, rawTarget)))
        : 60;
      let storyboard =
        body.storyboard != null
          ? String(body.storyboard)
          : fs.existsSync(paths.storyboard)
            ? fs.readFileSync(paths.storyboard, 'utf8')
            : '';
      if (body.storyboard != null) {
        fs.writeFileSync(
          paths.storyboard,
          storyboard.endsWith('\n') ? storyboard : storyboard + '\n',
        );
      }
      const speakersForGen =
        video.speakers && typeof video.speakers === 'object' && !Array.isArray(video.speakers)
          ? video.speakers
          : null;
      const {
        script,
        scenes,
        exactSpeech,
        registry,
        source,
        subject,
        outline,
        intent,
        assetsAssigned,
        emojiAssigned,
        storyboardText,
      } = await generateExplainer({
        title,
        lang,
        storyboard,
        targetSeconds: video.targetSeconds,
        projectRoot: dir,
        speakers: speakersForGen,
        size: video.size || '16:9',
        // SoftIn slides only when UI checkbox / video.visual=slides (default HyperFrames).
        visual: video.visual,
        slidesMode:
          String(video.visual || '')
            .trim()
            .toLowerCase() === 'slides',
        log,
        signal,
      });
      // Always persist speakers map (including empty → omit) so Autogenerate never resets Speakers.
      if (speakersForGen && Object.keys(speakersForGen).length) video.speakers = speakersForGen;
      else delete video.speakers;
      // Creative Autogenerate always emits registry → video.json (SoftIn may omit).
      if (registry && typeof registry === 'object') {
        // Keep video.json caption choices across Autogenerate.
        const keepCaptionSkin = Boolean(video.captionSkin);
        const keepCaptionsOff = video.captions === false || video.captions === 'off';
        if (registry.captionSkin && !keepCaptionSkin) {
          video.captionSkin = registry.captionSkin;
          if (registry.captionSkin !== 'pill' && !keepCaptionsOff) {
            video.captions = true;
          }
        }
        if (registry.transition) {
          video.transition = transitionAlias(registry.transition) || registry.transition;
        }
        if (registry.overlays?.length) video.overlays = registry.overlays;
      }
      const videoText = JSON.stringify(video, null, 2) + '\n';
      const scenesText = JSON.stringify(scenes, null, 2) + '\n';
      const exactSpeechText =
        exactSpeech != null && String(exactSpeech).trim()
          ? String(exactSpeech).endsWith('\n')
            ? String(exactSpeech)
            : String(exactSpeech) + '\n'
          : '';
      fs.writeFileSync(paths.video, videoText);
      // Persist preflight-normalized board (## instruction promoted/kept).
      if (storyboardText != null && String(storyboardText).trim()) {
        const boardOut = String(storyboardText).endsWith('\n')
          ? String(storyboardText)
          : String(storyboardText) + '\n';
        fs.writeFileSync(paths.storyboard, boardOut);
      }
      fs.writeFileSync(paths.script, script.endsWith('\n') ? script : script + '\n');
      fs.writeFileSync(paths.scenes, scenesText);
      if (exactSpeechText) {
        fs.writeFileSync(paths.exactSpeech, exactSpeechText);
      }
      loadProject(dir);
      return {
        ok: true,
        video: videoText,
        script,
        scenes: scenesText,
        exactSpeech: exactSpeechText || (fs.existsSync(paths.exactSpeech)
          ? fs.readFileSync(paths.exactSpeech, 'utf8')
          : ''),
        storyboard: fs.existsSync(paths.storyboard) ? fs.readFileSync(paths.storyboard, 'utf8') : '',
        source: source || null,
        subject: subject || null,
        intent: intent || null,
        outline: Array.isArray(outline) ? outline.map((b) => b.heading) : null,
        llm: source || null,
        assetsAssigned: assetsAssigned || 0,
        emojiAssigned: emojiAssigned || 0,
      };
    }

    const generateMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/generate$/);
    if (generateMatch && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(generateMatch[1]));
      const body = await readBody(req);
      const logs = [];
      const result = await runProjectGenerate(dir, body, {
        log: (line) => logs.push(String(line)),
      });
      return sendJson(res, 200, { ...result, logs });
    }

    // Review Free-form HTML: polish formatting (LLM) + compile HyperFrames preview.
    const reviewHtmlStream = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/review-html-stream$/,
    );
    if (reviewHtmlStream && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(reviewHtmlStream[1]));
      const body = await readBody(req).catch(() => ({}));
      const ac = new AbortController();
      const onDisconnect = () => {
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started' });
      try {
        const result = await reviewFreeformHtml(dir, {
          log: logLine,
          signal: ac.signal,
          polish: body?.polish !== false,
        });
        send('status', { state: 'done' });
        send('done', result);
      } catch (err) {
        const cancelled =
          err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'Review Free-form HTML stopped.',
            code: 'cancelled',
            rule: 'abort',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    // New HTML adopt status (missing / ready / adopted).
    const newHtmlStatus = url.pathname.match(/^\/api\/projects\/([^/]+)\/new-html-status$/);
    if (newHtmlStatus && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(newHtmlStatus[1]));
      try {
        return sendJson(res, 200, getNewHtmlAdoptStatus(dir));
      } catch (err) {
        return sendJson(res, err.code === 'bad_json' ? 400 : 500, {
          error: err.message,
          message: err.message,
          path: err.path,
          rule: err.rule,
          hint: err.hint,
          code: err.code,
        });
      }
    }

    // Adopt New HTML → live scenes.json (Free-form HTML).
    const adoptNewHtml = url.pathname.match(/^\/api\/projects\/([^/]+)\/adopt-new-html$/);
    if (adoptNewHtml && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(adoptNewHtml[1]));
      try {
        const logs = [];
        const result = adoptNewHtmlIntoScenes(dir, {
          log: (line) => logs.push(String(line)),
        });
        return sendJson(res, 200, { ...result, logs });
      } catch (err) {
        const status =
          err.code === 'missing_file' ||
          err.code === 'no_freeform' ||
          err.code === 'bad_layout' ||
          err.code === 'bad_json'
            ? 400
            : 500;
        return sendJson(res, status, {
          error: err.message,
          message: err.message,
          path: err.path,
          rule: err.rule,
          hint: err.hint,
          code: err.code,
        });
      }
    }

    // Serve New HTML viewer — rebuild from new-html-scenes.json when present so
    // image undistort + current presentation CSS apply without re-running the LLM.
    const newHtmlFile = url.pathname.match(/^\/api\/projects\/([^/]+)\/new-html(?:\.html)?$/);
    if (newHtmlFile && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(newHtmlFile[1]));
      let body;
      try {
        body = renderNewHtmlPageFromProject(dir);
      } catch {
        body = null;
      }
      if (!body) {
        const file = path.join(dir, 'new-html.html');
        if (!fs.existsSync(file)) {
          return sendJson(res, 404, {
            error: 'new-html.html not found',
            hint: 'Run New HTML first.',
            code: 'missing_file',
          });
        }
        body = fs.readFileSync(file, 'utf8');
      }
      const buf = Buffer.from(String(body), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': buf.length,
      });
      res.end(buf);
      return;
    }

    // New HTML: separate rearrange agent → new-html.html (scenes.json untouched).
    const newHtmlStream = url.pathname.match(/^\/api\/projects\/([^/]+)\/new-html-stream$/);
    if (newHtmlStream && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(newHtmlStream[1]));
      const ac = new AbortController();
      const onDisconnect = () => {
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started' });
      try {
        const result = await generateNewHtml(dir, {
          log: logLine,
          signal: ac.signal,
        });
        send('status', { state: 'done' });
        send('done', result);
      } catch (err) {
        const cancelled =
          err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'New HTML stopped.',
            code: 'cancelled',
            rule: 'abort',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    // Apply interactive drag/size layout to one free-form scene (no LLM).
    const reviewHtmlLayout = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/html-preview-layout$/,
    );
    if (reviewHtmlLayout && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(reviewHtmlLayout[1]));
      const body = await readBody(req).catch(() => ({}));
      try {
        const logs = [];
        const result = applyHtmlPreviewLayout(dir, {
          sceneId: body?.sceneId,
          html: body?.html,
          layouts: body?.layouts,
          log: (line) => logs.push(String(line)),
        });
        return sendJson(res, 200, { ...result, logs });
      } catch (err) {
        return sendJson(res, err.code === 'bad_request' || err.code === 'bad_layout' || err.code === 'no_freeform' ? 400 : 500, {
          error: err.message,
          message: err.message,
          path: err.path,
          rule: err.rule,
          hint: err.hint,
          code: err.code,
        });
      }
    }

    // Apply a user comment to one free-form scene, then recompile preview.
    const reviewHtmlComment = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/review-html-comment-stream$/,
    );
    if (reviewHtmlComment && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(reviewHtmlComment[1]));
      const body = await readBody(req).catch(() => ({}));
      const ac = new AbortController();
      const onDisconnect = () => {
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started' });
      try {
        const result = await applyHtmlPreviewComment(dir, {
          sceneId: body?.sceneId,
          comment: body?.comment,
          log: logLine,
          signal: ac.signal,
        });
        send('status', { state: 'done' });
        send('done', result);
      } catch (err) {
        const cancelled =
          err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'HTML comment apply stopped.',
            code: 'cancelled',
            rule: 'abort',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    const htmlPreview = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/html-preview(?:\/(.*))?$/,
    );
    if (htmlPreview && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(htmlPreview[1]));
      const rel = decodeURIComponent(htmlPreview[2] || 'index.html').replace(/^\/+/, '');
      if (!rel || rel.includes('..') || path.isAbsolute(rel)) {
        return sendJson(res, 400, { error: 'bad preview path', code: 'bad_path' });
      }
      const root = path.join(dir, 'build', 'hyperframes');
      const file = path.join(root, rel);
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return sendJson(res, 404, { error: 'preview not found', code: 'missing_preview' });
      }
      res.writeHead(200, {
        'Content-Type': contentType(file),
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
      return;
    }

    // Streaming Autogenerate (live progress + model thinking in Output).
    const generateStream = url.pathname.match(/^\/api\/projects\/([^/]+)\/generate-stream$/);
    if (generateStream && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(generateStream[1]));
      const body = await readBody(req);
      const ac = new AbortController();
      const onDisconnect = () => {
        // Abort without a reason object — ApexError as reason caused uncaught
        // undici rejections that killed the UI process.
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started' });
      try {
        const result = await runProjectGenerate(dir, body, {
          log: logLine,
          signal: ac.signal,
        });
        send('status', { state: 'done' });
        send('done', result);
      } catch (err) {
        const cancelled =
          err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'Autogenerate stopped.',
            code: 'cancelled',
            rule: 'abort',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    const fileMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/files$/);
    if (fileMatch && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(fileMatch[1]));
      const paths = projectPaths(dir);
      return sendJson(res, 200, {
        ok: true,
        name: path.basename(dir),
        video: fs.readFileSync(paths.video, 'utf8'),
        storyboard: fs.existsSync(paths.storyboard) ? fs.readFileSync(paths.storyboard, 'utf8') : '',
        script: fs.readFileSync(paths.script, 'utf8'),
        exactSpeech: fs.existsSync(paths.exactSpeech)
          ? fs.readFileSync(paths.exactSpeech, 'utf8')
          : '',
        scenes: fs.readFileSync(paths.scenes, 'utf8'),
        hasVideo: fs.existsSync(paths.outVideo),
        hasScriptWav: fs.existsSync(path.join(paths.out, 'script.wav')),
      });
    }

    if (fileMatch && req.method === 'PUT') {
      const dir = projectDir(decodeURIComponent(fileMatch[1]));
      const paths = projectPaths(dir);
      const body = await readBody(req);
      if (body.video != null) {
        JSON.parse(body.video);
        fs.writeFileSync(paths.video, body.video.endsWith('\n') ? body.video : body.video + '\n');
      }
      if (body.storyboard != null) {
        fs.writeFileSync(
          paths.storyboard,
          body.storyboard.endsWith('\n') ? body.storyboard : body.storyboard + '\n',
        );
      }
      if (body.script != null) {
        fs.writeFileSync(paths.script, body.script.endsWith('\n') ? body.script : body.script + '\n');
      }
      if (body.exactSpeech != null) {
        fs.writeFileSync(
          paths.exactSpeech,
          body.exactSpeech.endsWith('\n') ? body.exactSpeech : body.exactSpeech + '\n',
        );
      }
      let photoFirstFilled = 0;
      if (body.scenes != null) {
        let scenesObj = JSON.parse(body.scenes);
        const filled = ensurePhotoFirstImages(scenesObj);
        scenesObj = filled.scenes;
        photoFirstFilled = filled.filled || 0;
        const scenesText = JSON.stringify(scenesObj, null, 2) + '\n';
        fs.writeFileSync(paths.scenes, scenesText);
      }
      // Validate after write (also auto-aligns scenes.json keys to script ## ids).
      loadProject(dir);
      const scenesOnDisk = fs.readFileSync(paths.scenes, 'utf8');
      const scenesChanged =
        body.scenes == null ||
        String(body.scenes).trim() !== scenesOnDisk.trim() ||
        photoFirstFilled > 0;
      if (scenesChanged) {
        return sendJson(res, 200, {
          ok: true,
          scenes: scenesOnDisk,
          photoFirstFilled: photoFirstFilled || undefined,
        });
      }
      return sendJson(res, 200, { ok: true });
    }

    const makeMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/make$/);
    if (makeMatch && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(makeMatch[1]));
      const body = await readBody(req);
      const logs = [];
      const result = await make(dir, {
        dryRun: !!body.dryRun,
        estimate: !!body.estimate,
        voiceOnly: !!body.voiceOnly,
        draft: body.draft !== false,
        force: !!body.force,
      });
      // makeFull uses its own log to stderr; capture message only.
      return sendJson(res, 200, { ...result, logs });
    }

    // Streaming make with SSE log lines.
    const makeStream = url.pathname.match(/^\/api\/projects\/([^/]+)\/make-stream$/);
    if (makeStream && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(makeStream[1]));
      const body = await readBody(req);
      const ac = new AbortController();
      // Only treat response close as cancel — req 'close' fires after the POST body
      // is fully read and would abort Make immediately.
      const onDisconnect = () => {
        // Abort without a reason object — ApexError as reason caused uncaught
        // undici rejections that killed the UI process.
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      // Flush after each log so zh-HK Vocello chunks appear one-by-one like English.
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started', dryRun: !!body.dryRun });
      try {
        const result = await make(dir, {
          dryRun: !!body.dryRun,
          voiceOnly: !!body.voiceOnly,
          draft: body.draft !== false,
          force: !!body.force,
          log: logLine,
          signal: ac.signal,
        });
        send('status', { state: 'done' });
        send('done', result);
      } catch (err) {
        const cancelled = err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'Make stopped.',
            code: 'cancelled',
            rule: 'abort',
            hint: 'Stopped from the UI.',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/twemoji') {
      return sendJson(res, 200, { ok: true, ...probeTwemoji(), notice: TWEMOJI_NOTICE });
    }

    if (req.method === 'POST' && url.pathname === '/api/twemoji/setup') {
      ensureTwemojiNotice();
      const logs = [];
      const probe = setupTwemoji({ log: (m) => logs.push(String(m)) });
      return sendJson(res, 200, { ok: true, ...probe, logs });
    }

    if (req.method === 'GET' && url.pathname === '/api/twemoji/search') {
      const q = String(url.searchParams.get('q') || '')
        .trim()
        .toLowerCase();
      const probe = probeTwemoji();
      if (!probe.ok) {
        return sendJson(res, 200, { ok: true, ready: false, results: [], detail: probe.detail });
      }
      const cat = loadTwemojiCatalog();
      const slugs = Object.keys(cat.bySlug);
      let hits = slugs;
      if (q) {
        hits = slugs.filter((s) => s.includes(q) || String(cat.bySlug[s]).includes(q)).slice(0, 48);
      } else {
        hits = ['rocket', 'fire', 'lock', 'lightbulb', 'globe', 'chart', 'gear', 'check', 'star', 'heart', 'team', 'mail']
          .filter((s) => cat.bySlug[s])
          .concat(slugs.filter((s) => !['rocket', 'fire', 'lock'].includes(s)))
          .slice(0, 48);
      }
      return sendJson(res, 200, {
        ok: true,
        ready: true,
        results: hits.map((slug) => ({
          slug,
          hex: cat.bySlug[slug],
          image: `emoji:${slug}`,
          preview: `/api/twemoji/file/${cat.bySlug[slug]}.svg`,
        })),
      });
    }

    const twemojiFile = url.pathname.match(/^\/api\/twemoji\/file\/([^/]+\.svg)$/);
    if (twemojiFile && req.method === 'GET') {
      const hex = decodeURIComponent(twemojiFile[1]).replace(/\.svg$/i, '');
      const resolved = resolveTwemojiRef(`emoji:${hex}`);
      const stat = fs.statSync(resolved.abs);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Length': stat.size,
        'Cache-Control': 'public, max-age=86400',
      });
      fs.createReadStream(resolved.abs).pipe(res);
      return;
    }

    const emojiAssign = url.pathname.match(/^\/api\/projects\/([^/]+)\/emoji\/assign$/);
    if (emojiAssign && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(emojiAssign[1]));
      const paths = projectPaths(dir);
      if (!probeTwemoji().ok) {
        throw new ApexError('Twemoji not installed', {
          code: 'twemoji_missing',
          rule: 'setup',
          hint: 'Run npm run setup:twemoji or Settings → Setup Twemoji',
        });
      }
      const project = loadProject(dir);
      const { scenes, assigned } = assignEmojiToScenes(project.scenes);
      const scenesText = JSON.stringify(scenes, null, 2) + '\n';
      fs.writeFileSync(paths.scenes, scenesText);
      loadProject(dir);
      return sendJson(res, 200, { ok: true, assigned, scenes: scenesText });
    }

    const assetsList = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets$/);
    if (assetsList && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(assetsList[1]));
      const files = listAssets(dir);
      return sendJson(res, 200, {
        ok: true,
        assets: files.map((filename) => ({
          filename,
          relative: `assets/${filename}`,
        })),
      });
    }

    if (assetsList && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(assetsList[1]));
      const body = await readBody(req);
      const filename = body.filename;
      const b64 = body.data;
      if (typeof b64 !== 'string' || !b64) {
        throw new ApexError('upload needs filename + base64 data', {
          code: 'bad_asset',
          path: 'data',
          rule: 'required',
        });
      }
      const buffer = Buffer.from(b64, 'base64');
      const saved = writeAssetFile(dir, filename, buffer);
      return sendJson(res, 200, { ok: true, ...saved });
    }

    const assetsAssign = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets\/assign$/);
    if (assetsAssign && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(assetsAssign[1]));
      const paths = projectPaths(dir);
      const project = loadProject(dir);
      const scriptIds = project.script.scenes.map((s) => s.id);
      const logs = [];
      const { catalog } = await tagProjectAssets(dir, {
        log: (line) => logs.push(String(line)),
      });
      const { scenes, assigned, source, repairs } = await assignAssetsWithLlm(dir, project.scenes, {
        catalog,
        scriptIds,
        log: (line) => logs.push(String(line)),
      });
      const scenesText = JSON.stringify(scenes, null, 2) + '\n';
      fs.writeFileSync(paths.scenes, scenesText);
      loadProject(dir);
      return sendJson(res, 200, {
        ok: true,
        assigned,
        source: source || null,
        repairs: repairs || [],
        scenes: scenesText,
        logs,
      });
    }

    const assetFile = url.pathname.match(/^\/api\/projects\/([^/]+)\/assets\/([^/]+)$/);
    if (assetFile && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(assetFile[1]));
      const filename = decodeURIComponent(assetFile[2]);
      const resolved = resolveAssetPath(dir, `assets/${path.basename(filename)}`);
      if (!fs.existsSync(resolved.abs)) {
        return sendJson(res, 404, { ok: false, error: 'asset not found' });
      }
      const type = contentType(resolved.filename);
      const stat = fs.statSync(resolved.abs);
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(resolved.abs).pipe(res);
      return;
    }

    if (assetFile && req.method === 'DELETE') {
      const dir = projectDir(decodeURIComponent(assetFile[1]));
      const filename = decodeURIComponent(assetFile[2]);
      deleteAssetFile(dir, filename);
      return sendJson(res, 200, { ok: true });
    }

    const musicList = url.pathname.match(/^\/api\/projects\/([^/]+)\/music$/);
    if (musicList && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(musicList[1]));
      const files = listMusicAssets(dir);
      return sendJson(res, 200, {
        ok: true,
        music: files.map((filename) => ({
          filename,
          relative: `assets/${filename}`,
        })),
      });
    }

    if (musicList && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(musicList[1]));
      const body = await readBody(req);
      const filename = body.filename;
      const b64 = body.data;
      if (typeof b64 !== 'string' || !b64) {
        throw new ApexError('upload needs filename + base64 data', {
          code: 'bad_asset',
          path: 'data',
          rule: 'required',
        });
      }
      const buffer = Buffer.from(b64, 'base64');
      const saved = writeMusicFile(dir, filename, buffer);
      return sendJson(res, 200, { ok: true, ...saved });
    }

    const musicFile = url.pathname.match(/^\/api\/projects\/([^/]+)\/music\/([^/]+)$/);
    if (musicFile && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(musicFile[1]));
      const filename = decodeURIComponent(musicFile[2]);
      const resolved = resolveMusicPath(dir, `assets/${path.basename(filename)}`);
      if (!fs.existsSync(resolved.abs)) {
        return sendJson(res, 404, { ok: false, error: 'music not found' });
      }
      const ext = path.extname(resolved.filename).toLowerCase();
      const type =
        ext === '.wav'
          ? 'audio/wav'
          : ext === '.m4a' || ext === '.aac'
            ? 'audio/mp4'
            : ext === '.ogg'
              ? 'audio/ogg'
              : 'audio/mpeg';
      const stat = fs.statSync(resolved.abs);
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(resolved.abs).pipe(res);
      return;
    }

    if (musicFile && req.method === 'DELETE') {
      const dir = projectDir(decodeURIComponent(musicFile[1]));
      const filename = decodeURIComponent(musicFile[2]);
      deleteMusicFile(dir, filename);
      return sendJson(res, 200, { ok: true });
    }

    const chunksList = url.pathname.match(/^\/api\/projects\/([^/]+)\/chunks$/);
    if (chunksList && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(chunksList[1]));
      const project = loadProject(dir);
      const listed = listVoiceChunks(project);
      const tts = publicTtsSettings();
      const speakers = project.video.speakers || {};
      return sendJson(res, 200, {
        ok: true,
        ...listed,
        dramaLanguages: DRAMA_LANGUAGES.slice(),
        emotions: DRAMA_EMOTION_PRESETS.slice(),
        dramaVoices: tts.dramaVoices || [],
        dramaVoice: tts.drama?.voice || 'none',
        kokoroVoices: tts.kokoroVoices || [],
        speakers: Object.entries(speakers).map(([id, s]) => ({
          id,
          label: s.label || id,
          kokoro: s.kokoro || '',
          drama: s.drama || '',
        })),
        lang: project.video.lang || 'en',
        engine: resolveProjectTtsEngine(project.video, loadTtsSettings()),
      });
    }

    const chunkAudio = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/(\d+)\/audio$/,
    );
    if (chunkAudio && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(chunkAudio[1]));
      const sceneId = decodeURIComponent(chunkAudio[2]);
      const index = Number(chunkAudio[3]);
      const project = loadProject(dir);
      const audio = readChunkAudio(project, sceneId, index);
      const buf = chunkAudioToWavBuffer(audio.samples, audio.sampleRate);
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
      });
      res.end(buf);
      return;
    }

    const chunkPreview = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/(\d+)\/preview$/,
    );
    if (chunkPreview && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(chunkPreview[1]));
      const sceneId = decodeURIComponent(chunkPreview[2]);
      const index = Number(chunkPreview[3]);
      const project = loadProject(dir);
      const prev = previewPaths(project, sceneId, index);
      if (!fs.existsSync(prev.wav)) {
        return sendJson(res, 404, {
          ok: false,
          error: 'no preview — Recreate first',
          code: 'missing_preview',
        });
      }
      const stat = fs.statSync(prev.wav);
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(prev.wav).pipe(res);
      return;
    }

    const chunkRecreate = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/(\d+)\/recreate$/,
    );
    if (chunkRecreate && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(chunkRecreate[1]));
      const sceneId = decodeURIComponent(chunkRecreate[2]);
      const index = Number(chunkRecreate[3]);
      const body = await readBody(req);
      const project = loadProject(dir);
      const logs = [];
      const meta = await recreateChunk(project, sceneId, index, {
        text: body.text != null ? String(body.text) : undefined,
        language: body.language != null ? String(body.language) : undefined,
        emotion: body.emotion != null ? String(body.emotion) : undefined,
        speaker:
          body.speaker != null
            ? String(body.speaker)
            : body.dramaVoice != null
              ? String(body.dramaVoice)
              : undefined,
        log: (line) => logs.push(String(line)),
      });
      return sendJson(res, 200, { ok: true, preview: meta, logs });
    }

    const chunkReplace = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/chunks\/([^/]+)\/(\d+)\/replace$/,
    );
    if (chunkReplace && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(chunkReplace[1]));
      const sceneId = decodeURIComponent(chunkReplace[2]);
      const index = Number(chunkReplace[3]);
      const project = loadProject(dir);
      const logs = [];
      const result = await replaceChunk(project, sceneId, index, {
        log: (line) => logs.push(String(line)),
      });
      return sendJson(res, 200, { ...result, logs });
    }

    const scriptWav = url.pathname.match(/^\/api\/projects\/([^/]+)\/script\.wav$/);
    if (scriptWav && req.method === 'GET') {
      const name = decodeURIComponent(scriptWav[1]);
      const dir = projectDir(name);
      let file = path.join(projectPaths(dir).out, 'script.wav');
      if (!fs.existsSync(file)) {
        const built = await exportScriptWav(dir, {
          force: url.searchParams.get('force') === '1',
          speechSource: url.searchParams.get('exact') === '1' ? 'exact' : 'script',
        });
        file = built.wavFile || built.file;
      }
      const stat = fs.statSync(file);
      const safeName = `${name.replace(/[^A-Za-z0-9_-]+/g, '-')}.wav`;
      const asDownload = url.searchParams.get('download') === '1';
      const headers = {
        'Content-Type': 'audio/wav',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      };
      if (asDownload) {
        headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
      } else {
        headers['Content-Disposition'] = `inline; filename="${safeName}"`;
      }
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
      return;
    }

    const scriptMp3 = url.pathname.match(/^\/api\/projects\/([^/]+)\/script\.mp3$/);
    if (scriptMp3 && req.method === 'GET') {
      const name = decodeURIComponent(scriptMp3[1]);
      const dir = projectDir(name);
      const paths = projectPaths(dir);
      let file = path.join(paths.out, 'script.mp3');
      if (!fs.existsSync(file)) {
        const wav = path.join(paths.out, 'script.wav');
        if (!fs.existsSync(wav)) {
          await exportScriptWav(dir, {
            force: url.searchParams.get('force') === '1',
            speechSource: url.searchParams.get('exact') === '1' ? 'exact' : 'script',
            format: 'mp3',
          });
        } else {
          wavToMp3(wav, file);
        }
        file = path.join(paths.out, 'script.mp3');
      }
      const stat = fs.statSync(file);
      const safeName = `${name.replace(/[^A-Za-z0-9_-]+/g, '-')}.mp3`;
      const asDownload = url.searchParams.get('download') === '1';
      const headers = {
        'Content-Type': 'audio/mpeg',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      };
      if (asDownload) {
        headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
      } else {
        headers['Content-Disposition'] = `inline; filename="${safeName}"`;
      }
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
      return;
    }

    const exportWav = url.pathname.match(/^\/api\/projects\/([^/]+)\/export\/wav$/);
    if (exportWav && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(exportWav[1]));
      const body = await readBody(req).catch(() => ({}));
      const logs = [];
      const audioFormat = body?.format === 'mp3' ? 'mp3' : 'wav';
      const result = await exportScriptWav(dir, {
        force: !!body?.force,
        speechSource: body?.speechSource === 'exact' ? 'exact' : 'script',
        format: audioFormat,
        log: (line) => logs.push(String(line)),
      });
      const base = `/api/projects/${encodeURIComponent(path.basename(dir))}`;
      return sendJson(res, 200, {
        ok: true,
        ...result,
        logs,
        url: audioFormat === 'mp3' ? `${base}/script.mp3` : `${base}/script.wav`,
      });
    }

    const exportWavStream = url.pathname.match(/^\/api\/projects\/([^/]+)\/export\/wav-stream$/);
    if (exportWavStream && req.method === 'POST') {
      const dir = projectDir(decodeURIComponent(exportWavStream[1]));
      const body = await readBody(req).catch(() => ({}));
      const ac = new AbortController();
      const onDisconnect = () => {
        // Abort without a reason object — ApexError as reason caused uncaught
        // undici rejections that killed the UI process.
        if (!res.writableEnded && !ac.signal.aborted) ac.abort();
      };
      res.on('close', onDisconnect);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.socket) res.socket.setNoDelay(true);
      const send = (event, data) => {
        if (res.writableEnded) return;
        try {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch {
          onDisconnect();
        }
      };
      const logLine = async (line) => {
        if (ac.signal.aborted) throw cancelledError();
        send('log', { line: String(line) });
        await new Promise((r) => setImmediate(r));
        if (ac.signal.aborted) throw cancelledError();
      };
      send('status', { state: 'started' });
      try {
        const speechSource = body?.speechSource === 'exact' ? 'exact' : 'script';
        const audioFormat = body?.format === 'mp3' ? 'mp3' : 'wav';
        const result = await exportScriptWav(dir, {
          force: !!body?.force,
          speechSource,
          format: audioFormat,
          log: logLine,
          signal: ac.signal,
        });
        send('status', { state: 'done' });
        const base = `/api/projects/${encodeURIComponent(path.basename(dir))}`;
        send('done', {
          ok: true,
          ...result,
          url: audioFormat === 'mp3' ? `${base}/script.mp3` : `${base}/script.wav`,
        });
      } catch (err) {
        const cancelled =
          err?.code === 'cancelled' || err?.name === 'AbortError' || ac.signal.aborted;
        if (cancelled) {
          send('status', { state: 'cancelled' });
          send('error', {
            message: 'Export WAV stopped.',
            code: 'cancelled',
            rule: 'abort',
          });
        } else {
          send('status', { state: 'error' });
          send('error', {
            message: err.message,
            path: err.path,
            rule: err.rule,
            hint: err.hint,
            code: err.code,
          });
        }
      } finally {
        res.off('close', onDisconnect);
        if (!res.writableEnded) res.end();
      }
      return;
    }

    const videoMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/video\.mp4$/);
    if (videoMatch && req.method === 'GET') {
      const dir = projectDir(decodeURIComponent(videoMatch[1]));
      const file = projectPaths(dir).outVideo;
      if (!fs.existsSync(file)) {
        return sendJson(res, 404, { ok: false, error: 'no video yet — run Make first' });
      }
      const stat = fs.statSync(file);
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found' });
  } catch (err) {
    const status = err.code === 'dir_not_empty' || err.code === 'bad_flag' ? 400 : 500;
    sendJson(res, status, {
      ok: false,
      error: err.message,
      path: err.path,
      rule: err.rule,
      hint: err.hint,
      code: err.code,
    });
  }
}

function serveStatic(req, res, url) {
  let rel = url.pathname === '/' ? '/index.html' : url.pathname;
  // Browsers always probe /favicon.ico — map to our SVG so DevTools stays clean.
  if (rel === '/favicon.ico') rel = '/favicon.svg';
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    sendText(res, 404, 'Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType(file) });
  fs.createReadStream(file).pipe(res);
}

/**
 * Start the UI server. Does not exit — keeps the process alive.
 */
export function startUi({ port = 3847, host = '127.0.0.1' } = {}) {
  fs.mkdirSync(videosRoot(), { recursive: true });

  // Client disconnect → AbortController.abort() can leave undici fetch rejections
  // unhandled and kill the UI process. Swallow only abort/cancel noise.
  if (!globalThis.__apexplainUiAbortGuard) {
    globalThis.__apexplainUiAbortGuard = true;
    process.on('unhandledRejection', (reason) => {
      const name = reason?.name || reason?.constructor?.name || '';
      const code = reason?.code || '';
      if (
        name === 'AbortError' ||
        code === 'ABORT_ERR' ||
        code === 'cancelled' ||
        /aborted|AbortError/i.test(String(reason?.message || reason || ''))
      ) {
        return;
      }
      console.error('[ui] unhandledRejection:', reason);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${host}:${port}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  });

  return new Promise((resolve, reject) => {
    server.listen(port, host, () => {
      const bound = server.address();
      const actualPort = typeof bound === 'object' && bound ? bound.port : port;
      const addr = `http://${host}:${actualPort}`;
      process.stdout.write(
        `apexplain ui ${packageVersion()}\n` +
          `open ${addr}\n` +
          `projects folder: ${videosRoot()}\n` +
          `press Ctrl+C to stop\n`,
      );
      resolve({ server, url: addr, port: actualPort });
    });
    server.on('error', reject);
  });
}
