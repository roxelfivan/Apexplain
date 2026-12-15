import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectReadingHoldWarnings,
  countReadingUnits,
  readingHoldFloor,
} from '../src/hyperframes/reading-hold.js';

describe('readingHoldFloor', () => {
  it('uses max(0.7, 0.3×units)', () => {
    assert.equal(readingHoldFloor(1), 0.7);
    assert.equal(readingHoldFloor(3), 0.9);
    assert.equal(readingHoldFloor(10), 3);
  });

  it('counts english words and CJK units', () => {
    assert.equal(countReadingUnits('Cache cuts latency hard'), 4);
    assert.ok(countReadingUnits('自動偵測 LLM provider') >= 6);
  });
});

describe('collectReadingHoldWarnings', () => {
  it('warns when sentence-locked hold is under the floor', () => {
    const sc = {
      id: 'open',
      dur: 2.0,
      lead: 0.1,
      sentences: [
        { start: 0.1, dur: 0.5, text: 'This is a fairly long claim on screen today' },
        { start: 0.7, dur: 0.8, text: 'Next beat arrives too soon' },
      ],
    };
    const scene = {
      html: '<h1 class="headline">This is a fairly long claim on screen today</h1>',
      tweens: [
        {
          sel: '.headline',
          sentence: 0,
          from: { autoAlpha: 0 },
          to: { autoAlpha: 1 },
        },
        {
          sel: '.sub',
          sentence: 1,
          from: { autoAlpha: 0 },
          to: { autoAlpha: 1 },
        },
      ],
    };
    const warns = collectReadingHoldWarnings(sc, scene);
    assert.ok(warns.some((w) => w.includes('reading-hold') && w.includes('sentence 0')));
  });

  it('warns when multi-sentence scene only locks sentence 0', () => {
    const sc = {
      id: 'mid',
      dur: 6,
      lead: 0.12,
      sentences: [
        { start: 0.2, dur: 1.5, text: 'One' },
        { start: 2.0, dur: 1.5, text: 'Two' },
        { start: 4.0, dur: 1.5, text: 'Three' },
      ],
    };
    const scene = {
      html: '<div class="kicker">Hi</div><h1 class="headline">Claim</h1>',
      tweens: [
        { sel: '.kicker', sentence: 0, to: { autoAlpha: 1 } },
        { sel: '.headline', sentence: 0, offset: 0.1, to: { autoAlpha: 1 } },
      ],
    };
    const warns = collectReadingHoldWarnings(sc, scene);
    assert.ok(warns.some((w) => w.includes('craft:') && w.includes('sentence 0')));
  });

  it('stays quiet when holds are ample', () => {
    const sc = {
      id: 'ok',
      dur: 8,
      lead: 0.12,
      sentences: [
        { start: 0.2, dur: 2.5, text: 'Short' },
        { start: 3.0, dur: 2.5, text: 'Also short' },
      ],
    };
    const scene = {
      html: '<h1 class="headline">Short</h1><p class="sub">Also short</p>',
      tweens: [
        { sel: '.headline', sentence: 0, to: { autoAlpha: 1 } },
        { sel: '.sub', sentence: 1, to: { autoAlpha: 1 } },
      ],
    };
    assert.deepEqual(collectReadingHoldWarnings(sc, scene), []);
  });
});
