/** Minimal mono PCM16 WAV helpers. */
import fs from 'node:fs';
import { ApexError } from './errors.js';

/** Encode mono float samples as a PCM16 WAV Buffer. */
export function encodeWavBuffer(samples, sampleRate) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24);
  head.writeUInt32LE(sampleRate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii');
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

export function writeWav(file, samples, sampleRate) {
  // Write to a temp file, then rename — a crash mid-write must not leave a
  // truncated WAV that later runs would trust as a cache hit.
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, encodeWavBuffer(samples, sampleRate));
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
  }
}

/** Parse a mono/stereo PCM or float WAV from a Buffer. */
export function readWavBuffer(buf, label = 'audio') {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${label} is not a WAV file`);
  }
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error(`${label}: data before fmt`);
      const bytes = fmt.bits / 8;
      const frames = Math.floor(size / (bytes * fmt.channels));
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const p = body + (i * fmt.channels + c) * bytes;
          if (fmt.bits === 16) sum += buf.readInt16LE(p) / 32768;
          else if (fmt.format === 3 && fmt.bits === 32) sum += buf.readFloatLE(p);
          else throw new Error(`${label}: unsupported WAV format`);
        }
        out[i] = sum / fmt.channels;
      }
      return { sampleRate: fmt.sampleRate, samples: out, duration: frames / fmt.sampleRate };
    }
    off = body + size + (size % 2);
  }
  throw new Error(`${label}: no audio data`);
}

export function readWav(file) {
  try {
    return readWavBuffer(fs.readFileSync(file), file);
  } catch (e) {
    if (e instanceof ApexError) throw e;
    throw new ApexError(`corrupt or unreadable WAV: ${file}`, {
      code: 'bad_wav',
      path: file,
      rule: 'readable',
      hint: 'Re-run Make with --force to re-synthesize this scene.',
    });
  }
}

export function trimSilence(samples, sampleRate, { threshold = 0.004, keep = 0.04 } = {}) {
  const win = Math.round(sampleRate * 0.01);
  const loud = (i) => {
    let peak = 0;
    for (let k = i; k < Math.min(samples.length, i + win); k++) {
      peak = Math.max(peak, Math.abs(samples[k]));
    }
    return peak > threshold;
  };
  let a = 0;
  while (a < samples.length && !loud(a)) a += win;
  let b = samples.length - win;
  while (b > a && !loud(b)) b -= win;
  const pad = Math.round(sampleRate * keep);
  const start = Math.max(0, a - pad);
  const end = Math.min(samples.length, b + win + pad);
  return samples.subarray(start, Math.max(start, end));
}

export function concatAudio(pieces) {
  const total = pieces.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(total);
  let off = 0;
  for (const p of pieces) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Linear resample mono float samples to a new rate. */
export function resampleMono(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  if (!fromRate || !toRate) throw new Error('resampleMono: bad sample rate');
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const src = i * ratio;
    const j = Math.floor(src);
    const f = src - j;
    const a = samples[j] || 0;
    const b = samples[Math.min(j + 1, samples.length - 1)] || 0;
    out[i] = a + (b - a) * f;
  }
  return out;
}
