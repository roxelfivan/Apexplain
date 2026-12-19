import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  harvestImgSrcs,
  mergeReviewedScenes,
  visibleTextFingerprint,
} from '../src/review-html.js';

describe('review-html helpers', () => {
  it('fingerprints visible text ignoring tags and case', () => {
    const a = visibleTextFingerprint('<h1 class="headline">Hello <em>World</em></h1>');
    const b = visibleTextFingerprint('<div class="headline">hello world</div>');
    assert.equal(a, b);
  });

  it('harvests img srcs in order', () => {
    const html =
      '<img class="asset-img" src="./assets/a.jpg" alt="" /><img src="assets/b.png" />';
    assert.deepEqual(harvestImgSrcs(html), ['./assets/a.jpg', 'assets/b.png']);
  });

  it('merges formatting when text is preserved', () => {
    const original = {
      open: {
        html: '<div class="kicker">Act</div><h1 class="headline">Title</h1>',
        tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
        image: 'assets/hero.jpg',
      },
    };
    const reviewed = {
      open: {
        html: '<div class="kicker">Act</div><h1 class="headline" data-anim="hero">Title</h1>',
        tweens: [
          { sel: '.headline', sentence: 0, from: { autoAlpha: 0, y: 20 }, to: { autoAlpha: 1, y: 0 } },
        ],
      },
    };
    const { scenes, updated, kept } = mergeReviewedScenes(original, reviewed);
    assert.equal(updated, 1);
    assert.equal(kept, 0);
    assert.match(scenes.open.html, /data-anim="hero"/);
    assert.equal(scenes.open.image, 'assets/hero.jpg');
    assert.equal(scenes.open.tweens[0].from.y, 20);
  });

  it('keeps original when text drifts', () => {
    const original = {
      open: { html: '<h1 class="headline">Keep me</h1>', tweens: [] },
    };
    const reviewed = {
      open: { html: '<h1 class="headline">Changed copy</h1>', tweens: [] },
    };
    const { scenes, updated, kept } = mergeReviewedScenes(original, reviewed);
    assert.equal(updated, 0);
    assert.equal(kept, 1);
    assert.equal(scenes.open.html, original.open.html);
  });

  it('keeps original when img src changes', () => {
    const original = {
      open: {
        html: '<img class="asset-img hero-asset" src="./assets/a.jpg" alt="" /><p class="sub">Hi</p>',
        tweens: [],
      },
    };
    const reviewed = {
      open: {
        html: '<img class="asset-img hero-asset" src="./assets/b.jpg" alt="" /><p class="sub">Hi</p>',
        tweens: [],
      },
    };
    const { scenes, updated } = mergeReviewedScenes(original, reviewed);
    assert.equal(updated, 0);
    assert.match(scenes.open.html, /a\.jpg/);
  });

  it('keeps original when img src is dropped', () => {
    const original = {
      open: {
        html: '<img class="asset-img hero-asset" src="./assets/a.jpg" alt="" /><p class="sub">Hi</p>',
        tweens: [],
      },
    };
    const reviewed = {
      open: {
        html: '<img class="asset-img hero-asset" alt="" /><p class="sub">Hi</p>',
        tweens: [],
      },
    };
    const { scenes, updated, kept } = mergeReviewedScenes(original, reviewed);
    assert.equal(updated, 0);
    assert.equal(kept, 1);
    assert.match(scenes.open.html, /a\.jpg/);
  });

  it('can update a single scene from a comment rewrite payload', () => {
    const original = {
      open: { html: '<h1 class="headline">Keep</h1>', tweens: [] },
      cafe: { html: '<h1 class="headline">Other</h1>', tweens: [] },
    };
    const reviewed = {
      open: { html: '<h1 class="headline" data-anim="hero">Keep</h1>', tweens: [{ sel: '.headline' }] },
    };
    const { scenes, updated } = mergeReviewedScenes(original, reviewed);
    assert.equal(updated, 1);
    assert.match(scenes.open.html, /data-anim="hero"/);
    assert.equal(scenes.cafe.html, original.cafe.html);
  });
});
