import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planCreativeSceneAnims } from '../src/hyperframes/creative-anim.js';

describe('planCreativeSceneAnims', () => {
  it('locks step items to sentence beats and adds a late pulse', () => {
    const sc = {
      id: 'how',
      start: 10,
      dur: 8,
      lead: 0.2,
      sentences: [
        { start: 0.2, dur: 1.5 },
        { start: 2.0, dur: 1.4 },
        { start: 3.6, dur: 1.5 },
      ],
    };
    const layout = {
      layout: 'steps',
      title: 'How',
      cue: 'sentence',
      items: [{ text: 'A' }, { text: 'B' }, { text: 'C' }],
      chips: ['Remember'],
    };
    const plan = planCreativeSceneAnims(sc, layout, 'scene-how');
    const kinds = plan.map((a) => a.kind);
    assert.ok(kinds.includes('fade'));
    assert.ok(kinds.includes('slide'));
    assert.ok(kinds.includes('pulse'));
    assert.ok(kinds.includes('pop')); // chip
    const items = plan.filter((a) => a.sel.includes('[data-anim="item"]') && a.kind === 'slide');
    assert.equal(items.length, 3);
    assert.ok(items[0].at < items[1].at);
    assert.ok(items[1].at < items[2].at);
    assert.ok(items[0].at >= 10);
  });

  it('spreads title hero/sub and mid-scene pulse', () => {
    const sc = {
      id: 'open',
      start: 0,
      dur: 5,
      lead: 0.12,
      sentences: [
        { start: 0.12, dur: 1.2 },
        { start: 1.5, dur: 1.5 },
      ],
    };
    const plan = planCreativeSceneAnims(sc, { layout: 'title', title: 'Hi', subtitle: 'There' }, 'scene-open');
    assert.ok(plan.some((a) => a.kind === 'hero'));
    assert.ok(plan.some((a) => a.kind === 'pulse'));
  });
});
