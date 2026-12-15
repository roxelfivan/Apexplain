import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { packageVersion, ROOT } from './paths.js';
import { probeKokoro } from './models.js';
import { ffmpegVersion } from './ffmpeg.js';
import { llmReady } from './llm/complete.js';
import { loadLlmSettings } from './llm/config.js';
import { isCjkLang } from './project.js';
import { loadTtsSettings, resolveTtsEngine } from './tts/config.js';
import { normalizeDramaBaseUrl, probeDrama, probeMlxAudio } from './tts/drama.js';
import { probeVocello } from './tts/vocello.js';
import { resolveTextFont } from './fonts.js';
import { probeHyperui } from './hyperui.js';
import { probeTwemoji } from './twemoji.js';
import { findChrome } from './hyperframes/chrome.js';

function checkNode() {
  const [maj, min, patch] = process.versions.node.split('.').map(Number);
  const ok = maj > 22 || (maj === 22 && (min > 19 || (min === 19 && patch >= 0)));
  return {
    name: 'node',
    ok,
    detail: `v${process.versions.node}`,
    ...(ok ? {} : { fix: 'Install Node.js 22.19 or newer (HyperFrames).' }),
  };
}

function checkHyperframesChrome() {
  const found = findChrome();
  if (found) {
    return { name: 'hyperframes-chrome', ok: true, detail: `${found.path} (${found.source})` };
  }
  return {
    name: 'hyperframes-chrome',
    ok: false,
    detail: 'Chrome for Testing not found',
    fix: 'npm run setup:hyperframes (or set APEXPLAIN_CHROME)',
  };
}

function checkKokoro({ required }) {
  const probe = probeKokoro();
  if (probe.ok) {
    return { name: 'kokoro', ok: true, detail: probe.detail, required: !!required };
  }
  const pkg = path.join(ROOT, 'node_modules', 'kokoro-js', 'package.json');
  if (!fs.existsSync(pkg)) {
    return {
      name: 'kokoro',
      ok: !required,
      detail: required ? probe.detail : `${probe.detail} (optional unless engine=kokoro)`,
      required: !!required,
      ...(required ? { fix: 'Run npm install in the apexplain repo.' } : {}),
    };
  }
  return {
    name: 'kokoro',
    ok: !required,
    detail: required ? probe.detail : `${probe.detail} (optional unless engine=kokoro)`,
    required: !!required,
    ...(required ? { fix: probe.fix || 'npm run setup:kokoro' } : {}),
  };
}

function checkFfmpeg() {
  const info = ffmpegVersion();
  if (!info) {
    return {
      name: 'ffmpeg',
      ok: false,
      detail: 'missing',
      fix: 'Install ffmpeg or keep the ffmpeg-static dependency.',
    };
  }
  return { name: 'ffmpeg', ok: true, detail: `${info.line} (${info.path})` };
}

function checkVocello({ required }) {
  const probe = probeVocello();
  if (probe.ok) {
    return { name: 'vocello', ok: true, detail: probe.detail, required: !!required };
  }
  return {
    name: 'vocello',
    ok: !required,
    detail: required ? probe.detail : `${probe.detail} (optional unless engine=vocello)`,
    required: !!required,
    ...(required ? { fix: probe.fix || 'npm run setup:vocello' } : {}),
  };
}

function probeHealthSync(baseUrl) {
  const root = normalizeDramaBaseUrl(baseUrl);
  const r = spawnSync(
    'curl',
    ['-sf', '-o', '/dev/null', '-w', '%{http_code}', `${root}/health`],
    { encoding: 'utf8', timeout: 2500 },
  );
  const code = (r.stdout || '').trim();
  if (!r.error && r.status === 0 && code.startsWith('2')) {
    return { ok: true, detail: `server ready at ${root}` };
  }
  return { ok: false, detail: `server not reachable at ${root}` };
}

function checkDrama({ required, baseUrl }) {
  const weights = probeDrama();
  const mlx = probeMlxAudio();
  if (!required) {
    return {
      name: 'drama',
      ok: true,
      required: false,
      detail: weights.ok
        ? `${weights.detail}; mlx-audio: ${mlx.ok ? 'ok' : 'missing'}`
        : `${weights.detail} (optional unless engine=drama / lang=zh-CN)`,
    };
  }
  if (!weights.ok) {
    return {
      name: 'drama',
      ok: false,
      required: true,
      detail: weights.detail,
      fix: weights.fix || 'npm run setup:drama',
    };
  }
  if (process.env.APEXPLAIN_TTS === 'mock') {
    return { name: 'drama', ok: true, required: true, detail: `${weights.detail} (mock TTS)` };
  }
  const server = probeHealthSync(baseUrl);
  if (server.ok) {
    return {
      name: 'drama',
      ok: true,
      required: true,
      detail: `${weights.detail}; ${server.detail}`,
    };
  }
  if (mlx.ok) {
    return {
      name: 'drama',
      ok: true,
      required: true,
      detail: `${weights.detail}; MLX in-process (${mlx.detail})`,
    };
  }
  return {
    name: 'drama',
    ok: false,
    required: true,
    detail: `${weights.detail}; ${mlx.detail}`,
    fix: mlx.fix || 'pip install -U "mlx-audio>=0.6.2"',
  };
}

function checkCjkFont({ required }) {
  try {
    const font = resolveTextFont(required ? 'zh-HK' : 'en');
    if (!required) {
      return { name: 'cjk-font', ok: true, detail: 'not required for English', required: false };
    }
    return {
      name: 'cjk-font',
      ok: true,
      detail: font.path ? `${font.family} @ ${font.path}` : font.family,
      required: true,
    };
  } catch (e) {
    return {
      name: 'cjk-font',
      ok: !required,
      detail: required ? e.message : 'optional unless lang=zh-HK/zh-CN',
      required: !!required,
      ...(required ? { fix: e.hint || 'Install Noto Sans CJK / TC or set APEXPLAIN_FONT' } : {}),
    };
  }
}

function checkLocalPolicy() {
  const allowHf = process.env.APEXPLAIN_ALLOW_HF === '1';
  const offline = process.env.APEXPLAIN_OFFLINE === '1';
  const parts = [];
  parts.push(allowHf ? 'HF download ON' : 'TTS local-only');
  const llm =
    process.env.APEXPLAIN_LLM === 'mock'
      ? 'autogenerate stub (LLM=mock)'
      : 'autogenerate uses Settings LLM';
  parts.push(offline ? `${llm}; APEXPLAIN_OFFLINE=1` : llm);
  return {
    name: 'local',
    ok: true,
    detail: parts.join(' · '),
  };
}

function checkTwemoji() {
  const probe = probeTwemoji();
  return {
    name: 'twemoji',
    ok: true,
    required: false,
    detail: probe.ok ? probe.detail : `${probe.detail} (optional — emoji: image refs)`,
    ...(probe.ok ? {} : { fix: probe.fix }),
  };
}

function checkHyperui() {
  const probe = probeHyperui();
  return {
    name: 'hyperui',
    ok: true,
    required: false,
    detail: probe.ok
      ? probe.detail
      : `${probe.detail} (optional — full HyperUI Tailwind catalog for Creative html)`,
    ...(probe.ok ? {} : { fix: probe.fix }),
  };
}

/**
 * Report local toolchain readiness for Apexplain.
 * @param {{ lang?: string }} [opts]
 */
export function doctor(opts = {}) {
  const lang = opts.lang || 'en';
  const needCjk = isCjkLang(lang);
  const tts = loadTtsSettings();
  const engine = resolveTtsEngine(lang, tts);
  const needKokoro = engine === 'kokoro';
  const needVocello = engine === 'vocello';
  const needDrama = engine === 'drama';
  const llm = llmReady(loadLlmSettings());

  const checks = [
    checkNode(),
    checkLocalPolicy(),
    checkHyperframesChrome(),
    checkKokoro({ required: needKokoro }),
    {
      name: 'llm',
      ok: true,
      required: false,
      detail: llm.ok
        ? `${llm.provider}: ${llm.detail}`
        : `${llm.provider}: Autogenerate not ready — ${llm.detail}`,
      ...(llm.ok ? {} : { fix: llm.fix }),
    },
    checkFfmpeg(),
    checkTwemoji(),
    checkHyperui(),
    checkVocello({ required: needVocello }),
    checkDrama({ required: needDrama, baseUrl: tts.drama?.baseUrl }),
    checkCjkFont({ required: needCjk }),
  ];
  // Chrome missing should not fail doctor for TTS-only machines; warn via ok:false detail.
  const ok = checks.every((c) => (c.name === 'hyperframes-chrome' ? true : c.ok));
  const tag =
    lang === 'zh-CN' ? ' (checking zh-CN)' : lang === 'zh-HK' ? ' (checking zh-HK)' : '';
  const lines = [
    `apexplain ${packageVersion()}${tag}`,
    ...checks.map(
      (c) => `${c.ok ? 'ok' : 'missing'}  ${c.name}: ${c.detail}${c.fix ? ` — ${c.fix}` : ''}`,
    ),
  ];
  return {
    ok,
    version: packageVersion(),
    lang,
    engine,
    checks,
    message: lines.join('\n'),
  };
}
