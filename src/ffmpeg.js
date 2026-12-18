/**
 * ffmpeg helpers — prefer system binary, fall back to ffmpeg-static.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ApexError, cancelledError, throwIfAborted } from './errors.js';

const require = createRequire(import.meta.url);

export function ffmpegPath() {
  if (process.env.APEXPLAIN_FFMPEG) return process.env.APEXPLAIN_FFMPEG;
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], {
    encoding: 'utf8',
  });
  if (which.status === 0) {
    const p = (which.stdout || '').trim().split(/\r?\n/)[0];
    if (p) return p;
  }
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath) return staticPath;
  } catch {
    /* no static */
  }
  throw new ApexError('ffmpeg not found', {
    code: 'missing_ffmpeg',
    rule: 'ffmpeg',
    hint: 'Install ffmpeg (brew install ffmpeg) or keep the ffmpeg-static npm dependency.',
  });
}

export function ffmpegVersion() {
  try {
    const bin = ffmpegPath();
    const r = spawnSync(bin, ['-version'], { encoding: 'utf8' });
    if (r.status !== 0) return null;
    return { path: bin, line: (r.stdout || '').split('\n')[0] };
  } catch {
    return null;
  }
}

export function runFfmpeg(args, { input, signal } = {}) {
  throwIfAborted(signal);
  const bin = ffmpegPath();
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-hide_banner', '-y', ...args], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let err = '';
    let settled = false;
    const onAbort = () => {
      try {
        p.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      if (!settled) {
        settled = true;
        reject(cancelledError());
      }
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    p.stderr.on('data', (d) => {
      err += d;
    });
    p.on('error', (e) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.('abort', onAbort);
      reject(
        new ApexError(`ffmpeg could not start: ${e.message}`, {
          code: 'ffmpeg',
          rule: 'spawn',
        }),
      );
    });
    p.on('close', (code) => {
      signal?.removeEventListener?.('abort', onAbort);
      if (settled) return;
      settled = true;
      if (signal?.aborted) {
        reject(cancelledError());
        return;
      }
      if (code === 0) resolve({ stderr: err });
      else {
        reject(
          new ApexError(`ffmpeg failed (${code}): ${err.split('\n').slice(-8).join('\n')}`, {
            code: 'ffmpeg',
            rule: 'exit',
          }),
        );
      }
    });
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}
