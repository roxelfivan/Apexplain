import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveMotion } from '../src/motion.js';
import {
  applyMotionTweenDefaults,
  planFreeformAnims,
} from '../src/hyperframes/freeform.js';

describe('applyMotionTweenDefaults', () => {
  it('fills from/to entrance from slidePx when sparse', () => {
    const motion = resolveMotion({ fade: 0.5, slidePx: 20 });
    const { from, to } = applyMotionTweenDefaults({}, { autoAlpha: 1 }, motion);
    assert.equal(from.autoAlpha, 0);
    assert.equal(from.y, 20);
    assert.equal(to.autoAlpha, 1);
    assert.equal(to.y, 0);
  });

  it('adds y to autoAlpha:0 from when slidePx set', () => {
    const motion = resolveMotion({ slidePx: 18 });
    const { from, to } = applyMotionTweenDefaults(
      { autoAlpha: 0 },
      { autoAlpha: 1 },
      motion,
    );
    assert.equal(from.y, 18);
    assert.equal(to.y, 0);
  });

  it('skips slide when motion disabled', () => {
    const motion = resolveMotion({ enabled: false, slidePx: 40 });
    const { from } = applyMotionTweenDefaults({}, { autoAlpha: 1 }, motion);
    assert.equal(from.autoAlpha, 0);
    assert.equal(from.y, undefined);
  });
});

describe('planFreeformAnims motion defaults', () => {
  const sc = {
    id: 'intro',
    start: 0,
    dur: 6,
    lead: 0.12,
    sentences: [
      { start: 0.2, dur: 1.2 },
      { start: 1.6, dur: 1.4 },
    ],
  };

  it('fills omitted dur/stagger/from from video.motion', () => {
    const scene = {
      html: '<div class="hero" data-anim="hero">Hi</div>',
      tweens: [
        { sel: '[data-anim="hero"]', sentence: 0, to: { autoAlpha: 1 } },
        {
          sel: '.chip',
          sentence: 1,
          from: { autoAlpha: 0 },
          to: { autoAlpha: 1 },
        },
      ],
    };
    const plan = planFreeformAnims(sc, scene, 'scene-intro', {
      videoMotion: { fade: 0.55, slidePx: 22, stagger: 0.08 },
    });
    assert.equal(plan.length, 2);
    assert.equal(plan[0].dur, 0.55);
    assert.equal(plan[0].from.y, 22);
    assert.equal(plan[0].to.y, 0);
    assert.equal(plan[0].stagger, 0.08);
    assert.equal(plan[1].from.y, 22);
    assert.ok(['power3.out', 'expo.out', 'power2.out', 'power4.out'].includes(plan[0].ease));
    assert.notEqual(plan[0].ease, plan[1].ease);
  });

  it('keeps explicit dur/ease/from and scene.motion overrides video', () => {
    const scene = {
      motion: { fade: 0.25, slidePx: 8 },
      tweens: [
        {
          sel: '.hero',
          at: 0.4,
          dur: 0.9,
          ease: 'back.out(1.4)',
          from: { autoAlpha: 0, y: 40 },
          to: { autoAlpha: 1, y: 0 },
        },
      ],
    };
    const plan = planFreeformAnims(sc, scene, 'scene-intro', {
      videoMotion: { fade: 0.7, slidePx: 30 },
      sceneMotion: scene.motion,
    });
    assert.equal(plan[0].dur, 0.9);
    assert.equal(plan[0].ease, 'back.out(1.4)');
    assert.equal(plan[0].from.y, 40);
  });

  it('nudges uncued sparse tweens into the scene window', () => {
    const scene = {
      tweens: [{ sel: '.hero', to: { autoAlpha: 1 } }],
    };
    const plan = planFreeformAnims(sc, scene, 'scene-intro', {
      motion: resolveMotion(),
    });
    assert.equal(plan[0].at, 0.24); // lead 0.12 + 0.12
  });
});
