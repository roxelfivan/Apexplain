import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  duckMusicUnderVoice,
  loopMusicToLength,
  mixMusicOnto,
  validateMusic,
} from '../src/music.js';

describe('validateMusic', () => {
  it('returns null when absent or disabled', () => {
    assert.equal(validateMusic(undefined), null);
    assert.equal(validateMusic(null), null);
    assert.equal(validateMusic({ enabled: false, file: 'assets/a.mp3' }), null);
    assert.equal(validateMusic({ file: '' }), null);
  });

  it('normalizes a valid music block', () => {
    const m = validateMusic({ file: 'assets/bed.mp3', volume: 0.2, duck: 0.5 });
    assert.equal(m.file, 'assets/bed.mp3');
    assert.equal(m.volume, 0.2);
    assert.equal(m.duck, 0.5);
    assert.equal(m.loop, true);
    const defaults = validateMusic({ file: 'assets/bed.mp3' });
    assert.equal(defaults.volume, 0.6);
  });

  it('rejects non-audio paths', () => {
    assert.throws(() => validateMusic({ file: 'assets/photo.jpg' }), /unsupported music/);
  });
});

describe('loopMusicToLength / duckMusicUnderVoice', () => {
  it('loops short clips to the bed length', () => {
    const src = new Float32Array([1, 2, 3]);
    const out = loopMusicToLength(src, 7, { loop: true });
    assert.deepEqual([...out], [1, 2, 3, 1, 2, 3, 1]);
  });

  it('ducks where VO is loud', () => {
    const music = new Float32Array([1, 1, 1, 1]);
    const vo = new Float32Array([0, 0.5, 0.5, 0]);
    const out = duckMusicUnderVoice(music, vo, 0.5, { threshold: 0.1, padSamples: 0 });
    assert.equal(out[0], 1);
    assert.equal(out[1], 0.5);
    assert.equal(out[2], 0.5);
    assert.equal(out[3], 1);
  });

  it('releases back to full volume after speech', () => {
    const music = new Float32Array(8).fill(1);
    const vo = new Float32Array([0, 0.5, 0, 0, 0, 0, 0, 0]);
    const out = duckMusicUnderVoice(music, vo, 0.4, {
      threshold: 0.1,
      padSamples: 0,
      releaseSamples: 4,
    });
    assert.ok(Math.abs(out[1] - 0.4) < 1e-5);
    assert.ok(out[2] > 0.4 && out[2] < 1);
    assert.equal(out[5], 1);
  });
});

describe('mixMusicOnto', () => {
  it('throws when video.json points at a missing bed file', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-music-'));
    fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
    const bed = new Float32Array(100);
    assert.throws(
      () =>
        mixMusicOnto(bed, 24000, root, { file: 'assets/missing-bed.mp3', volume: 0.6, duck: 0.35 }, {
          buildDir: path.join(root, 'build'),
        }),
      /music file missing|background music/,
    );
  });
});
