/**
 * Thin wrapper around @hyperframes/producer for local offline renders.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createRenderJob,
  executeRenderJob,
  createConsoleLogger,
  RenderCancelledError,
} from '@hyperframes/producer';
import { resolveConfig } from '@hyperframes/engine';
import { ApexError, throwIfAborted } from '../errors.js';
import { requireChrome } from './chrome.js';

/**
 * Render a HyperFrames composition directory to an MP4 (video may be silent).
 */
export async function renderHyperframesProject(
  projectDir,
  outputPath,
  {
    fps = 30,
    draft = false,
    log = () => {},
    signal,
  } = {},
) {
  // Test / CI mock: skip Chrome; write a tiny valid H.264 MP4 for mux.
  if (process.env.APEXPLAIN_HYPERFRAMES === 'mock') {
    throwIfAborted(signal);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const { spawnSync } = await import('node:child_process');
    const { ffmpegPath } = await import('../ffmpeg.js');
    const ff = ffmpegPath();
    const r = spawnSync(
      ff,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=320x180:d=0.2:r=10',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-an',
        outputPath,
      ],
      { encoding: 'utf8' },
    );
    if (r.status !== 0 || !fs.existsSync(outputPath)) {
      // Last resort for environments without lavfi.
      fs.writeFileSync(outputPath, Buffer.from('mock-hyperframes-video'));
    }
    log('hyperframes: mock render');
    return { out: outputPath, outcome: 'completed', status: 'complete' };
  }

  const chrome = requireChrome();
  log(`hyperframes: chrome ${chrome.path} (${chrome.source})`);

  let hfLogger;
  try {
    hfLogger = createConsoleLogger('warn');
  } catch {
    hfLogger = {
      debug() {},
      info() {},
      warn(msg) {
        log(`hyperframes warn: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      },
      error(msg) {
        log(`hyperframes error: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
      },
    };
  }

  // Prefer local font cache; page network restricted so CDN JS cannot load.
  if (process.env.PRODUCER_RESTRICT_PAGE_NETWORK == null) {
    process.env.PRODUCER_RESTRICT_PAGE_NETWORK = 'true';
  }

  const producerConfig = resolveConfig({
    chromePath: chrome.path,
    browserGpuMode: 'software',
    disableGpu: true,
    forceScreenshot: true,
    concurrency: 1,
  });

  const job = createRenderJob({
    fps,
    quality: draft ? 'draft' : 'standard',
    format: 'mp4',
    strictness: 'best-effort',
    entryFile: 'index.html',
    workers: 1,
    logger: hfLogger,
    producerConfig,
  });

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const onProgress = (j, message) => {
    if (signal?.aborted) return;
    const pct = typeof j?.progress === 'number' ? Math.round(j.progress * 100) : null;
    const stage = message || j?.status || j?.stageProgress || '';
    if (pct != null) log(`hyperframes: ${pct}% ${stage}`);
    else if (stage) log(`hyperframes: ${stage}`);
  };

  try {
    await executeRenderJob(job, projectDir, outputPath, onProgress, signal);
  } catch (e) {
    if (signal?.aborted || e instanceof RenderCancelledError || e?.name === 'RenderCancelledError') {
      throw new ApexError('render cancelled', { code: 'cancelled', rule: 'signal', cause: e });
    }
    throw new ApexError(e?.message || String(e), {
      code: 'hyperframes_render',
      rule: 'producer',
      cause: e,
    });
  }

  if (!fs.existsSync(outputPath)) {
    throw new ApexError('HyperFrames did not write output video', {
      code: 'hyperframes_render',
      rule: 'missing_output',
    });
  }

  return {
    out: outputPath,
    outcome: job.outcome,
    status: job.status,
  };
}
