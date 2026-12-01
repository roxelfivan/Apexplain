/**
 * Drama 3 TTS for Apple Silicon via mlx-audio
 * (mlx-community/fish-audio-drama-3-4bit under ~/.cache/apexplain).
 *
 * Make prefers an in-process MLX worker (no NVIDIA / sgl-omni).
 * Optional: Start local server runs scripts/drama_mlx_tts.py --mode serve
 * and POSTs /v1/audio/speech (same client shape as Omni).
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApexError } from '../errors.js';
import { cacheRoot, TTS_SAMPLE_RATE } from '../models.js';
import { SCRIPTS_DIR } from '../paths.js';
import { readWavBuffer, resampleMono } from '../wav.js';
import {
  DEFAULT_DRAMA_BASE_URL,
  loadTtsSettings,
  normalizeDramaBaseUrl,
} from './config.js';
import { ensureDramaVoicePreset, resolveDramaVoiceClone } from './drama-voices.js';

export { DEFAULT_DRAMA_BASE_URL, normalizeDramaBaseUrl };
export { DRAMA_VOICE_PRESETS, ensureDramaVoicePreset, resolveDramaVoiceClone } from './drama-voices.js';

export const DRAMA_ENGINE = 'drama';
export const DRAMA_MODEL = 'mlx-community/fish-audio-drama-3-4bit';
export const DRAMA_SIZE_LABEL = '~22 GB';
export const DRAMA_HF_PAGE = `https://huggingface.co/${DRAMA_MODEL}`;
/** Approx finished checkpoint size used for progress % / ETA. */
export const EXPECTED_DRAMA_BYTES = Math.round(22 * 1024 * 1024 * 1024);

/** Minimum size to consider a checkpoint folder present (~100 MB floor). */
const MIN_DRAMA_BYTES = 100 * 1024 * 1024;
/** MLX Drama 4-bit publishes 6 model shards + codec.safetensors. */
export const DRAMA_SHARD_COUNT = 6;

let serveChild = null;
let downloadChild = null;
let mlxWorker = null;
let mlxWorkerReady = null;
let mlxWorkerSeq = 0;

export function dramaModelDir() {
  return path.join(cacheRoot(), 'models', ...DRAMA_MODEL.split('/'));
}

export function dramaMlxScript() {
  return path.join(SCRIPTS_DIR, 'drama_mlx_tts.py');
}

export function dramaShardNames(count = DRAMA_SHARD_COUNT) {
  const names = [];
  for (let i = 1; i <= count; i += 1) {
    names.push(`model-${String(i).padStart(5, '0')}.safetensors`);
  }
  return names;
}

export function dramaRequiredFiles() {
  return ['config.json', 'codec.safetensors', ...dramaShardNames()];
}

export function dramaDefaultPort(baseUrl = DEFAULT_DRAMA_BASE_URL) {
  try {
    const u = new URL(String(baseUrl || DEFAULT_DRAMA_BASE_URL));
    const p = Number(u.port);
    if (Number.isFinite(p) && p > 0) return p;
    return u.protocol === 'https:' ? 443 : 80;
  } catch {
    return 8000;
  }
}

function dirSizeBytes(root) {
  if (!root || !fs.existsSync(root)) return 0;
  const st = fs.statSync(root);
  if (st.isFile()) return st.size;
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      try {
        if (e.isDirectory()) stack.push(full);
        else if (e.isFile()) total += fs.statSync(full).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}

export function hasDramaWeights(dir = dramaModelDir()) {
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
  for (const name of dramaRequiredFiles()) {
    if (!fs.existsSync(path.join(dir, name))) return false;
  }
  return true;
}

/**
 * Probe whether Drama MLX weights are present for offline use.
 */
export function probeDrama() {
  const dir = dramaModelDir();
  const bytes = dirSizeBytes(dir);
  if (!hasDramaWeights(dir)) {
    const checks = [];
    if (!fs.existsSync(dir)) checks.push(`missing model dir ${dir}`);
    else {
      const missing = dramaRequiredFiles().filter((n) => !fs.existsSync(path.join(dir, n)));
      checks.push(
        missing.length
          ? `missing ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` (+${missing.length - 4})` : ''}`
          : `weights incomplete (${bytes} bytes)`,
      );
    }
    return {
      ok: false,
      detail: checks.join('; '),
      dir,
      bytes,
      model: DRAMA_MODEL,
      fix: 'npm run setup:drama  (or Settings → Download from Hugging Face)',
    };
  }
  return {
    ok: true,
    detail: `offline ready (${DRAMA_MODEL}, ${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB)`,
    dir,
    bytes,
    model: DRAMA_MODEL,
  };
}

/**
 * GET /health on the local Omni server.
 */
export async function probeDramaServer(baseUrl = DEFAULT_DRAMA_BASE_URL, { timeoutMs = 3000 } = {}) {
  const root = normalizeDramaBaseUrl(baseUrl);
  const url = `${root}/health`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', signal: ctrl.signal });
    const ok = res.status >= 200 && res.status < 300;
    return {
      ok,
      detail: ok ? `server ready at ${root}` : `health HTTP ${res.status} at ${root}`,
      baseUrl: root,
      status: res.status,
      running: !!serveChild && !serveChild.killed,
    };
  } catch (e) {
    return {
      ok: false,
      detail: `server not reachable at ${root} (${e.name === 'AbortError' ? 'timeout' : e.message})`,
      baseUrl: root,
      status: null,
      running: !!serveChild && !serveChild.killed,
      fix: 'npm run drama:serve  (or Settings → Start local server)',
    };
  } finally {
    clearTimeout(timer);
  }
}

function whichCmd(name) {
  const r = spawnSync('which', [name], { encoding: 'utf8' });
  const p = (r.stdout || '').trim().split('\n')[0];
  return r.status === 0 && p && fs.existsSync(p) ? p : null;
}

/**
 * Prefer a Python that can `import mlx_audio` (3.10–3.12 recommended).
 * Default venv: ~/.cache/apexplain/venvs/drama-mlx
 */
export function dramaMlxVenvPython() {
  return path.join(cacheRoot(), 'venvs', 'drama-mlx', 'bin', 'python');
}

export function whichDramaPython() {
  const forced = process.env.APEXPLAIN_PYTHON;
  if (forced && fs.existsSync(forced)) return forced;
  const venvPy = dramaMlxVenvPython();
  const candidates = [
    fs.existsSync(venvPy) ? venvPy : null,
    whichCmd('python3.12'),
    whichCmd('python3.11'),
    whichCmd('python3.10'),
    whichCmd('python3'),
    whichCmd('python'),
  ].filter(Boolean);
  for (const bin of candidates) {
    const r = spawnSync(bin, ['-c', 'import mlx_audio'], {
      encoding: 'utf8',
      timeout: 20000,
    });
    if (r.status === 0) return bin;
  }
  return candidates[0] || null;
}

export function probeMlxAudio() {
  const script = dramaMlxScript();
  if (!fs.existsSync(script)) {
    return {
      ok: false,
      detail: `missing ${script}`,
      fix: 'Reinstall apexplain (scripts/drama_mlx_tts.py)',
    };
  }
  const py = whichDramaPython();
  if (!py) {
    return {
      ok: false,
      detail: 'Python not found',
      fix: 'brew install python@3.12 && python3.12 -m venv ~/.cache/apexplain/venvs/drama-mlx && ~/.cache/apexplain/venvs/drama-mlx/bin/pip install -U "mlx-audio>=0.6.2" soundfile',
    };
  }
  const r = spawnSync(py, ['-c', 'import mlx_audio; print("ok")'], {
    encoding: 'utf8',
    timeout: 30000,
  });
  if (r.status !== 0) {
    const venv = dramaMlxVenvPython();
    return {
      ok: false,
      detail: `mlx-audio not importable via ${py}`,
      fix: `Use Python 3.12 venv (not 3.13): ${venv} -m pip install -U "mlx-audio>=0.6.2" soundfile`,
      bin: py,
    };
  }
  return { ok: true, detail: `${py} + mlx-audio`, bin: py, script };
}

/** @deprecated use probeMlxAudio — kept for older imports */
export function probeSglOmni() {
  return probeMlxAudio();
}

export function whichSglOmni() {
  return whichDramaPython();
}

function languageHintForVideo(lang, dramaCfg) {
  if (dramaCfg?.language && dramaCfg.language !== 'auto') return dramaCfg.language;
  if (lang === 'zh-CN') return 'zh-CN';
  if (lang === 'zh-HK') return 'zh-HK';
  if (lang === 'en') return 'en';
  return undefined;
}

function mockGenerate(text) {
  const seconds = Math.min(8, Math.max(0.35, String(text || '').length * 0.045));
  const n = Math.round(TTS_SAMPLE_RATE * seconds);
  const audio = new Float32Array(n);
  const freq = 220;
  for (let i = 0; i < n; i++) {
    audio[i] = 0.08 * Math.sin((2 * Math.PI * freq * i) / TTS_SAMPLE_RATE);
  }
  return { audio, sampling_rate: TTS_SAMPLE_RATE };
}

async function speechRequest(
  baseUrl,
  text,
  { language, timeoutMs = 600000, refAudio = '', refText = '', referenceId = '' } = {},
) {
  const root = normalizeDramaBaseUrl(baseUrl);
  const url = `${root}/v1/audio/speech`;
  const body = { input: String(text || '') };
  if (language) body.language = language;
  if (refAudio) {
    body.ref_audio = refAudio;
    body.refAudio = refAudio;
  }
  if (refText) {
    body.ref_text = refText;
    body.refText = refText;
  }
  // Cloud / Omni servers may honor reference_id when no local path is attached.
  if (referenceId && !refAudio) body.reference_id = referenceId;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/wav, application/octet-stream, */*' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ApexError(
      `Drama TTS request failed: ${e.name === 'AbortError' ? 'timeout' : e.message}`,
      {
        code: 'drama_tts',
        rule: 'http',
        hint: `Is the Drama MLX server up at ${root}? Try: npm run drama:serve`,
      },
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 400);
    } catch {
      /* ignore */
    }
    throw new ApexError(`Drama TTS HTTP ${res.status}${detail ? `: ${detail}` : ''}`, {
      code: 'drama_tts',
      rule: 'http_status',
      hint: `Check ${root}/health and server logs`,
    });
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 44) {
    throw new ApexError('Drama TTS returned empty/short audio', {
      code: 'drama_tts',
      rule: 'audio',
      hint: 'Check Drama MLX server logs for generation errors',
    });
  }
  const wav = readWavBuffer(buf);
  const mono = resampleMono(wav.samples, wav.sampleRate, TTS_SAMPLE_RATE);
  return { audio: mono, sampling_rate: TTS_SAMPLE_RATE };
}

function ensureMlxWorker({ log = () => {} } = {}) {
  if (mlxWorker && mlxWorker.pid && !mlxWorker.killed) {
    return mlxWorkerReady;
  }
  const runtime = probeMlxAudio();
  if (!runtime.ok) {
    throw new ApexError(`Drama MLX runtime missing: ${runtime.detail}`, {
      code: 'drama_mlx',
      rule: 'runtime',
      hint: runtime.fix,
    });
  }
  const weights = probeDrama();
  if (!weights.ok) {
    throw new ApexError(`Drama weights missing: ${weights.detail}`, {
      code: 'drama_mlx',
      rule: 'weights',
      hint: weights.fix,
    });
  }

  log(`starting Drama MLX worker (${runtime.bin})…`);
  const child = spawn(
    runtime.bin,
    [runtime.script, '--mode', 'worker', '--model-path', dramaModelDir()],
    {
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  mlxWorker = child;
  let buf = '';
  const pending = new Map();

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => logStream(log, d));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.event === 'ready' && mlxWorkerReady?.resolve) {
        mlxWorkerReady.resolve(true);
        continue;
      }
      const id = msg.id;
      const wait = id != null ? pending.get(id) : null;
      if (wait) {
        pending.delete(id);
        if (msg.ok) wait.resolve(msg);
        else wait.reject(new Error(msg.error || 'Drama MLX generate failed'));
      }
    }
  });
  child.on('exit', (code, signal) => {
    log(`Drama MLX worker exited code=${code} signal=${signal || ''}`);
    if (mlxWorker === child) mlxWorker = null;
    mlxWorkerReady = null;
    for (const wait of pending.values()) {
      wait.reject(new Error('Drama MLX worker exited'));
    }
    pending.clear();
  });

  child._pending = pending;
  mlxWorkerReady = {};
  mlxWorkerReady.promise = new Promise((resolve, reject) => {
    mlxWorkerReady.resolve = resolve;
    mlxWorkerReady.reject = reject;
    const t = setTimeout(() => {
      reject(new Error('Drama MLX worker timed out while loading weights (~30GB peak RAM)'));
    }, 30 * 60 * 1000);
    const origResolve = resolve;
    mlxWorkerReady.resolve = (v) => {
      clearTimeout(t);
      origResolve(v);
    };
  });
  return mlxWorkerReady.promise;
}

async function mlxGenerate(
  text,
  { log = () => {}, language = '', refAudio = '', refText = '' } = {},
) {
  await ensureMlxWorker({ log });
  const child = mlxWorker;
  if (!child?._pending) {
    throw new ApexError('Drama MLX worker not ready', { code: 'drama_mlx', rule: 'worker' });
  }
  const id = (mlxWorkerSeq += 1);
  const out = path.join(os.tmpdir(), `apexplain-drama-${process.pid}-${id}.wav`);
  const resultPromise = new Promise((resolve, reject) => {
    child._pending.set(id, { resolve, reject });
    const t = setTimeout(() => {
      if (child._pending.has(id)) {
        child._pending.delete(id);
        reject(new Error('Drama MLX generate timed out'));
      }
    }, 20 * 60 * 1000);
    const prev = child._pending.get(id);
    child._pending.set(id, {
      resolve: (v) => {
        clearTimeout(t);
        prev.resolve(v);
      },
      reject: (e) => {
        clearTimeout(t);
        prev.reject(e);
      },
    });
  });
  const payload = {
    id,
    cmd: 'generate',
    text: String(text || ''),
    out,
  };
  if (language) payload.language = language;
  if (refAudio) {
    payload.ref_audio = refAudio;
    if (refText) payload.ref_text = refText;
  }
  child.stdin.write(`${JSON.stringify(payload)}\n`);
  const msg = await resultPromise;
  try {
    const buf = fs.readFileSync(msg.out || out);
    const wav = readWavBuffer(buf);
    const mono = resampleMono(wav.samples, wav.sampleRate, TTS_SAMPLE_RATE);
    return { audio: mono, sampling_rate: TTS_SAMPLE_RATE };
  } finally {
    try {
      fs.unlinkSync(msg.out || out);
    } catch {
      /* ignore */
    }
  }
}

async function stopMlxWorker({ log = () => {} } = {}) {
  const child = mlxWorker;
  if (!child) return;
  mlxWorker = null;
  mlxWorkerReady = null;
  try {
    child.stdin.write(`${JSON.stringify({ cmd: 'quit' })}\n`);
  } catch {
    /* ignore */
  }
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 5000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
  log('Drama MLX worker stopped');
}

/**
 * Speech engine: MLX in-process worker by default; HTTP if a local server is already up.
 */
export function createDramaWorker({ log = () => {}, settings, videoLang = 'en' } = {}) {
  const cfg = settings || loadTtsSettings();
  const drama = cfg.drama || {};
  const baseUrl = normalizeDramaBaseUrl(drama.baseUrl || DEFAULT_DRAMA_BASE_URL);
  const language = languageHintForVideo(videoLang, drama);
  const preferHttp =
    String(process.env.APEXPLAIN_DRAMA_BACKEND || drama.backend || '')
      .trim()
      .toLowerCase() === 'http';

  let cloneReady = null;
  async function resolveClone() {
    if (cloneReady) return cloneReady;
    const voiceId = String(drama.voice || 'none').trim() || 'none';
    if (voiceId !== 'none' && voiceId !== 'custom') {
      try {
        await ensureDramaVoicePreset(voiceId, { log });
      } catch (e) {
        log(`drama voice preset warn: ${e.message}`);
      }
    }
    cloneReady = resolveDramaVoiceClone(drama);
    return cloneReady;
  }

  return {
    engine: DRAMA_ENGINE,
    model: DRAMA_MODEL,
    baseUrl,
    language,
    async generate(text, opts = {}) {
      if (process.env.APEXPLAIN_TTS === 'mock') {
        log(`drama mock: ${String(text || '').slice(0, 48)}`);
        return mockGenerate(text);
      }
      const clone = await resolveClone();
      const langOverride =
        opts.language && opts.language !== 'auto' ? opts.language : language;
      const cloneOpts = {
        language: langOverride,
        refAudio: clone.refAudio || '',
        refText: clone.refText || '',
        referenceId: clone.referenceId || '',
      };
      const langTag = langOverride ? ` lang=${langOverride}` : '';
      const cloneTag = clone.refAudio
        ? ` clone=${clone.voiceId}`
        : clone.referenceId
          ? ` ref=${clone.referenceId.slice(0, 8)}…`
          : '';
      if (preferHttp) {
        log(`drama → ${baseUrl} (${String(text || '').length} chars)${langTag}${cloneTag}`);
        return speechRequest(baseUrl, text, cloneOpts);
      }
      const health = await probeDramaServer(baseUrl, { timeoutMs: 800 });
      if (health.ok) {
        log(`drama → ${baseUrl} (${String(text || '').length} chars)${langTag}${cloneTag}`);
        return speechRequest(baseUrl, text, cloneOpts);
      }
      log(`drama MLX (${String(text || '').length} chars)${langTag}${cloneTag}`);
      return mlxGenerate(text, {
        log,
        language: langOverride,
        refAudio: cloneOpts.refAudio,
        refText: cloneOpts.refText,
      });
    },
    async generateMany(texts) {
      const out = [];
      for (const t of texts || []) out.push(await this.generate(t));
      return out;
    },
    async close() {
      await stopMlxWorker({ log });
    },
  };
}

export function dramaDownloadDir() {
  return path.join(dramaModelDir(), '.cache', 'huggingface', 'download');
}

/**
 * Disk progress for Drama HF download (supports resume via .incomplete files).
 */
export function getDramaDownloadStats() {
  const dir = dramaModelDir();
  const bytes = dirSizeBytes(dir);
  const dl = dramaDownloadDir();
  let incomplete = 0;
  let incompleteBytes = 0;
  if (fs.existsSync(dl)) {
    let names = [];
    try {
      names = fs.readdirSync(dl);
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!name.endsWith('.incomplete')) continue;
      incomplete += 1;
      try {
        incompleteBytes += fs.statSync(path.join(dl, name)).size;
      } catch {
        /* ignore */
      }
    }
  }
  const expectedBytes = EXPECTED_DRAMA_BYTES;
  const downloading = dramaDownloadRunning();
  const ready = hasDramaWeights(dir) && incomplete === 0 && !downloading;
  const pct = ready
    ? 100
    : Math.min(99.9, Math.max(0, (bytes / expectedBytes) * 100));
  return {
    bytes,
    expectedBytes,
    pct,
    incomplete,
    incompleteBytes,
    downloading,
    downloadPid: getDramaDownloadPid(),
    resumable: !ready && !downloading && (incomplete > 0 || bytes > MIN_DRAMA_BYTES / 10),
    ready,
    dir,
  };
}

export function dramaDownloadRunning() {
  return !!(downloadChild && downloadChild.pid && !downloadChild.killed);
}

export function getDramaDownloadPid() {
  return dramaDownloadRunning() ? downloadChild.pid : null;
}

function formatBytes(n) {
  const x = Number(n) || 0;
  if (x >= 1024 * 1024 * 1024) return `${(x / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (x >= 1024 * 1024) return `${(x / (1024 * 1024)).toFixed(1)} MB`;
  if (x >= 1024) return `${(x / 1024).toFixed(0)} KB`;
  return `${Math.round(x)} B`;
}

function formatRate(bps) {
  const x = Number(bps) || 0;
  if (x >= 1024 * 1024) return `${(x / (1024 * 1024)).toFixed(2)} MB/s`;
  if (x >= 1024) return `${(x / 1024).toFixed(1)} KB/s`;
  if (x > 0) return `${Math.round(x)} B/s`;
  return '0 B/s';
}

function formatEta(sec) {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return 'ETA —';
  if (sec < 60) return `ETA ${Math.ceil(sec)}s`;
  if (sec < 3600) return `ETA ${Math.ceil(sec / 60)}m`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `ETA ${h}h ${m}m`;
}

function findExternalDramaDownloadPids() {
  const needle = `download ${DRAMA_MODEL}`;
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });
  if (r.status !== 0) return [];
  const out = [];
  for (const line of String(r.stdout || '').split('\n')) {
    if (!line.includes(needle) && !line.includes(dramaModelDir())) continue;
    if (!/hf |huggingface-cli/.test(line)) continue;
    const pid = Number(String(line).trim().split(/\s+/)[0]);
    if (Number.isFinite(pid) && pid > 0) out.push(pid);
  }
  return [...new Set(out)];
}

/**
 * Kill an in-flight HF download. Keeps .incomplete shards so Continue can resume.
 */
export async function cancelDramaDownload({ log = () => {} } = {}) {
  const managed = downloadChild;
  const external = findExternalDramaDownloadPids().filter(
    (pid) => !managed || pid !== managed.pid,
  );
  if (!managed && !external.length) {
    log('No active Drama download');
    clearStaleDownloadLocks({ log });
    return { ok: true, cancelled: false, stats: getDramaDownloadStats() };
  }

  let pid = null;
  if (managed) {
    pid = managed.pid;
    log(`Cancelling download pid=${pid} (keeping incomplete files for resume)…`);
    downloadChild = null;
    try {
      managed.kill('SIGTERM');
    } catch (e) {
      log(`kill failed: ${e.message}`);
    }
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          managed.kill('SIGKILL');
        } catch {
          /* ignore */
        }
        resolve();
      }, 5000);
      managed.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  for (const ep of external) {
    log(`Stopping external hf download pid=${ep}…`);
    try {
      process.kill(ep, 'SIGTERM');
    } catch {
      /* ignore */
    }
  }
  if (external.length) {
    await new Promise((r) => setTimeout(r, 1500));
    for (const ep of external) {
      try {
        process.kill(ep, 'SIGKILL');
      } catch {
        /* ignore */
      }
    }
  }

  // Drop stale .lock files left by a killed hf process (safe; .incomplete kept).
  clearStaleDownloadLocks({ log });
  log('Cancelled. Click Continue download to resume from incomplete shards.');
  return {
    ok: true,
    cancelled: true,
    pid: pid || external[0] || null,
    stats: getDramaDownloadStats(),
  };
}

function clearStaleDownloadLocks({ log = () => {} } = {}) {
  const dl = dramaDownloadDir();
  if (!fs.existsSync(dl)) return;
  let n = 0;
  for (const name of fs.readdirSync(dl)) {
    if (!name.endsWith('.lock')) continue;
    try {
      fs.unlinkSync(path.join(dl, name));
      n += 1;
    } catch {
      /* ignore */
    }
  }
  if (n) log(`Removed ${n} stale .lock file(s)`);
}

/**
 * Drop empty .incomplete stubs (HF/Xet often leaves 0-byte racers that never resume).
 */
export function pruneEmptyDramaIncomplete({ log = () => {} } = {}) {
  const dl = dramaDownloadDir();
  if (!fs.existsSync(dl)) return { removed: 0 };
  let removed = 0;
  for (const name of fs.readdirSync(dl)) {
    if (!name.endsWith('.incomplete')) continue;
    const full = path.join(dl, name);
    try {
      if (fs.statSync(full).size > 0) continue;
      fs.unlinkSync(full);
      removed += 1;
    } catch {
      /* ignore */
    }
  }
  if (removed) log(`Removed ${removed} empty incomplete stub(s)`);
  return { removed };
}

/**
 * Keep the largest .incomplete per shard identity; drop racing duplicates.
 */
export function dedupeDramaIncomplete({ log = () => {} } = {}) {
  const dl = dramaDownloadDir();
  if (!fs.existsSync(dl)) return { kept: 0, removed: 0 };
  const groups = new Map();
  for (const name of fs.readdirSync(dl)) {
    if (!name.endsWith('.incomplete')) continue;
    const key = name.replace(/\.[0-9a-f]+\.incomplete$/i, '') || name;
    const full = path.join(dl, name);
    let size = 0;
    try {
      size = fs.statSync(full).size;
    } catch {
      continue;
    }
    const list = groups.get(key) || [];
    list.push({ size, full, name });
    groups.set(key, list);
  }
  let kept = 0;
  let removed = 0;
  for (const list of groups.values()) {
    list.sort((a, b) => b.size - a.size);
    kept += 1;
    for (const item of list.slice(1)) {
      try {
        fs.unlinkSync(item.full);
        removed += 1;
      } catch {
        /* ignore */
      }
    }
  }
  if (removed) log(`Removed ${removed} duplicate incomplete shard(s); kept ${kept}`);
  return { kept, removed };
}

/**
 * Download checkpoint into the Apexplain cache (needs network once).
 * Re-running resumes Hugging Face .incomplete shards — does not wipe the cache.
 * Always clears competing hf processes/locks first so Continue cannot deadlock.
 */
export async function downloadDramaModel({ log = () => {}, onProgress } = {}) {
  // Avoid "waiting to acquire lock" from two overlapping hf downloads.
  const existing = findExternalDramaDownloadPids();
  if (dramaDownloadRunning() || existing.length) {
    log('Stopping previous download so we can resume cleanly…');
    await cancelDramaDownload({ log });
  }

  const dest = dramaModelDir();
  fs.mkdirSync(dest, { recursive: true });
  clearStaleDownloadLocks({ log });
  pruneEmptyDramaIncomplete({ log });
  dedupeDramaIncomplete({ log });

  const before = getDramaDownloadStats();
  log(`model=${DRAMA_MODEL}`);
  log(`target=${dest}`);
  // Xet path buffers in RAM and holds Python locks without growing .incomplete —
  // disable it so resume + progress use classic HTTP chunk writes.
  log('Using Hugging Face HTTP download (Xet disabled for reliable resume/progress).');
  if (before.resumable) {
    log(
      `Resuming — ${formatBytes(before.bytes)} on disk` +
        (before.incomplete ? `, ${before.incomplete} incomplete file(s)` : ''),
    );
  } else {
    log('Downloading from Hugging Face (~22 GB)…');
  }

  const hf = whichCmd('hf') || whichCmd('huggingface-cli');
  if (!hf) {
    throw new ApexError('hf / huggingface-cli not found', {
      code: 'drama_setup',
      rule: 'cli',
      hint: 'pip install -U "huggingface_hub[cli]" then: npm run setup:drama',
    });
  }

  // One worker avoids racing .incomplete stubs + lock pile-ups seen with max-workers 2.
  const args = ['download', DRAMA_MODEL, '--local-dir', dest, '--max-workers', '1'];

  let lastBytes = before.bytes;
  let lastAt = Date.now();
  let stagnantTicks = 0;
  let lastIncompleteBytes = before.incompleteBytes || 0;
  /** ~60s of no byte/.incomplete growth before warning (was 10s; false-fired during fetch/Xet). */
  const STAGNANT_TICKS_WARN = 30;
  const emitProgress = () => {
    const s = getDramaDownloadStats();
    const now = Date.now();
    const dt = Math.max(0.001, (now - lastAt) / 1000);
    const prevBytes = lastBytes;
    const rateBps = (s.bytes - prevBytes) / dt;
    const incompleteDelta = s.incompleteBytes - lastIncompleteBytes;
    const grew = s.bytes > prevBytes + 1024 || incompleteDelta > 1024;
    if (grew) stagnantTicks = 0;
    else stagnantTicks += 1;
    lastIncompleteBytes = s.incompleteBytes;
    lastBytes = s.bytes;
    lastAt = now;
    const rem = Math.max(0, s.expectedBytes - s.bytes);
    const etaSec = rateBps > 2048 ? rem / rateBps : null;
    const payload = {
      ...s,
      rateBps,
      etaSec,
      stagnant: stagnantTicks >= STAGNANT_TICKS_WARN,
      label: `${formatBytes(s.bytes)} / ${formatBytes(s.expectedBytes)} · ${formatRate(rateBps)} · ${formatEta(etaSec)}`,
    };
    if (typeof onProgress === 'function') onProgress(payload);
    if (typeof log.download === 'function') log.download(payload);
    else if (typeof log.update === 'function') log.update(payload.label);
    if (payload.stagnant && stagnantTicks === STAGNANT_TICKS_WARN) {
      log(
        'Download quiet for ~60s (no disk growth). If it stays flat, Cancel then Continue; otherwise leave it running.',
      );
    }
    return payload;
  };

  emitProgress();
  const ticker = setInterval(emitProgress, 2000);

  try {
    const r = await runAsync(hf, args, 6 * 60 * 60 * 1000, {
      env: {
        ...process.env,
        HF_HUB_DISABLE_XET: '1',
      },
      onStdout: (d) => logStream(log, d),
      onStderr: (d) => logStream(log, d),
      onSpawn: (child) => {
        downloadChild = child;
        child.on('exit', () => {
          if (downloadChild === child) downloadChild = null;
        });
      },
    });
    if (r.status !== 0) {
      throw new ApexError(
        `HF download failed: ${(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`).slice(0, 400)}`,
        {
          code: 'drama_setup',
          rule: 'download',
          hint: 'Click Continue download to resume from incomplete files, or check network/VPN.',
        },
      );
    }
  } finally {
    clearInterval(ticker);
    downloadChild = null;
    emitProgress();
  }

  const probe = probeDrama();
  if (!probe.ok) {
    throw new ApexError(`Drama still incomplete: ${probe.detail}`, {
      code: 'drama_setup',
      rule: 'probe',
      hint: 'Continue download to resume remaining shards.',
    });
  }
  log(probe.detail);
  return { ...probe, stats: getDramaDownloadStats() };
}

function logStream(log, chunk) {
  for (const line of String(chunk || '').split(/\r?\n/)) {
    const t = line.trim();
    if (t) log(t);
  }
}

function runAsync(bin, args, timeout, { onStdout, onStderr, onSpawn, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      env: env ? { ...env } : { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (typeof onSpawn === 'function') onSpawn(child);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      resolve({
        status: null,
        stdout,
        stderr: stderr || `timed out after ${timeout}ms`,
        error: new Error('timeout'),
      });
    }, timeout);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      stdout += d;
      if (onStdout) onStdout(d);
    });
    child.stderr.on('data', (d) => {
      stderr += d;
      if (onStderr) onStderr(d);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: null, stdout, stderr, error });
    });
    child.on('close', (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, stdout, stderr, error: null });
    });
  });
}

export function dramaServeRunning() {
  return !!(serveChild && serveChild.pid && !serveChild.killed);
}

export function getDramaServePid() {
  return dramaServeRunning() ? serveChild.pid : null;
}

/**
 * Spawn MLX HTTP helper: scripts/drama_mlx_tts.py --mode serve
 * Optional — Make can synthesize in-process without this.
 */
export async function startDramaServer({
  log = () => {},
  baseUrl,
  port,
  waitHealth = true,
  healthTimeoutMs = 30 * 60 * 1000,
} = {}) {
  if (process.env.APEXPLAIN_TTS === 'mock') {
    log('drama serve skipped (APEXPLAIN_TTS=mock)');
    return { ok: true, mock: true, baseUrl: normalizeDramaBaseUrl(baseUrl) };
  }

  const probe = probeDrama();
  if (!probe.ok) {
    throw new ApexError(`Drama weights missing: ${probe.detail}`, {
      code: 'drama_serve',
      rule: 'weights',
      hint: probe.fix,
    });
  }

  const runtime = probeMlxAudio();
  if (!runtime.ok) {
    throw new ApexError(`Drama MLX runtime missing: ${runtime.detail}`, {
      code: 'drama_serve',
      rule: 'runtime',
      hint: runtime.fix,
    });
  }

  const cfg = loadTtsSettings();
  const root = normalizeDramaBaseUrl(baseUrl || cfg.drama?.baseUrl || DEFAULT_DRAMA_BASE_URL);
  const listenPort = port || dramaDefaultPort(root);

  const existing = await probeDramaServer(root, { timeoutMs: 2000 });
  if (existing.ok) {
    log(`Already healthy at ${root}`);
    return { ok: true, baseUrl: root, port: listenPort, alreadyRunning: true, pid: getDramaServePid() };
  }

  if (dramaServeRunning()) {
    log(`Waiting for existing serve pid=${serveChild.pid}…`);
  } else {
    const args = [
      runtime.script,
      '--mode',
      'serve',
      '--model-path',
      dramaModelDir(),
      '--host',
      '127.0.0.1',
      '--port',
      String(listenPort),
    ];
    log(`${runtime.bin} ${args.join(' ')}`);
    serveChild = spawn(runtime.bin, args, {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });
    serveChild.stdout.setEncoding('utf8');
    serveChild.stderr.setEncoding('utf8');
    serveChild.stdout.on('data', (d) => logStream(log, d));
    serveChild.stderr.on('data', (d) => logStream(log, d));
    serveChild.on('exit', (code, signal) => {
      log(`Drama MLX server exited code=${code} signal=${signal || ''}`);
      serveChild = null;
    });
    log(`started pid=${serveChild.pid}`);
  }

  if (!waitHealth) {
    return { ok: true, baseUrl: root, port: listenPort, pid: getDramaServePid(), pending: true };
  }

  const deadline = Date.now() + healthTimeoutMs;
  while (Date.now() < deadline) {
    if (!dramaServeRunning() && serveChild === null) {
      throw new ApexError('Drama MLX server exited before becoming healthy', {
        code: 'drama_serve',
        rule: 'exit',
        hint: 'Need ~30GB free RAM; install mlx-audio>=0.6.2 on Python 3.12',
      });
    }
    const h = await probeDramaServer(root, { timeoutMs: 2500 });
    if (h.ok) {
      log(h.detail);
      return { ok: true, baseUrl: root, port: listenPort, pid: getDramaServePid() };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new ApexError(`Timed out waiting for ${root}/health`, {
    code: 'drama_serve',
    rule: 'health',
    hint: 'First MLX load can take several minutes',
  });
}

export async function stopDramaServer({ log = () => {} } = {}) {
  if (!serveChild) {
    log('No Apexplain-managed Drama MLX server');
    return { ok: true, stopped: false };
  }
  const pid = serveChild.pid;
  log(`Stopping Drama MLX server pid=${pid}…`);
  try {
    serveChild.kill('SIGTERM');
  } catch (e) {
    log(`kill failed: ${e.message}`);
  }
  const child = serveChild;
  serveChild = null;
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 8000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
  });
  log('Stopped');
  return { ok: true, stopped: true, pid };
}
