import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApexError } from '../src/errors.js';
import { parseScript } from '../src/script.js';
import { coerceImageRef, crossCheck, validateScenes } from '../src/scenes.js';

describe('coerceImageRef', () => {
  it('normalizes common Autogenerate image shapes', () => {
    assert.equal(coerceImageRef(':dart:'), 'emoji:dart');
    assert.equal(coerceImageRef('rocket'), 'emoji:rocket');
    assert.equal(coerceImageRef('emoji:thinking-face'), 'emoji:thinking_face');
    assert.equal(coerceImageRef('thinking-face'), 'emoji:thinking_face');
    assert.equal(coerceImageRef('twemoji:fire'), 'emoji:fire');
    assert.equal(coerceImageRef('image:lock'), 'emoji:lock');
    assert.equal(coerceImageRef('1f680'), 'emoji:1f680');
    assert.equal(coerceImageRef('photo.jpg'), 'assets/photo.jpg');
    assert.equal(coerceImageRef('emoji:rocket'), 'emoji:rocket');
    assert.equal(coerceImageRef('assets/hero.png'), 'assets/hero.png');
    assert.equal(coerceImageRef('🐷'), 'emoji:1f437');
    assert.equal(coerceImageRef('not a valid!!'), null);
  });
});

describe('validateScenes', () => {
  it('accepts HyperFrames beat without SoftIn layout', () => {
    const scenes = validateScenes({
      open: { beat: 'hook', title: 'Hello', subtitle: 'World', image: 'emoji:rocket' },
      mid: {
        beat: 'stack',
        cue: 'sentence',
        items: [
          { text: 'One', image: 'emoji:fire' },
          { text: 'Two', image: 'emoji:lock' },
        ],
      },
    });
    assert.equal(scenes.open.beat, 'hook');
    assert.equal(scenes.open.layout, 'title');
    assert.equal(scenes.mid.beat, 'stack');
    assert.equal(scenes.mid.layout, 'steps');
  });

  it('accepts free-form html + tweens without beat/layout', () => {
    const scenes = validateScenes({
      open: {
        title: 'Hello',
        html: '<div class="kicker">Hi</div><h1 class="headline">Hello</h1>',
        tweens: [
          {
            sel: '.headline',
            sentence: 0,
            dur: 0.6,
            from: { autoAlpha: 0, y: 40 },
            to: { autoAlpha: 1, y: 0 },
          },
        ],
      },
    });
    assert.match(scenes.open.html, /headline/);
    assert.equal(scenes.open.tweens.length, 1);
  });

  it('coerces malformed image refs before accepting scenes', () => {
    const scenes = validateScenes({
      intro: { layout: 'title', title: 'Go', image: ':rocket:' },
      mid: {
        layout: 'steps',
        cue: 'sentence',
        items: [
          { text: 'A', image: 'thinking-face' },
          { text: 'B', image: 'emoji:party-popper' },
          { text: 'C', image: '🐷' },
        ],
      },
    });
    assert.equal(scenes.intro.image, 'emoji:rocket');
    assert.equal(scenes.mid.items[0].image, 'emoji:thinking_face');
    assert.equal(scenes.mid.items[1].image, 'emoji:party_popper');
    assert.equal(scenes.mid.items[2].image, 'emoji:1f437');
  });

  it('accepts the core layouts including stat and chart', () => {
    const scenes = validateScenes({
      a: { layout: 'title', title: 'Hi', subtitle: 'there', clipart: 'stack' },
      b: {
        layout: 'steps',
        cue: 'sentence',
        items: [{ icon: 'globe', clipart: 'db', text: 'One' }],
      },
      c: {
        layout: 'cards',
        items: [{ text: 'Card' }],
      },
      d: {
        layout: 'compare',
        left: { title: 'A', text: 'left', clipart: 'doc' },
        right: { text: 'right', icon: 'check' },
      },
      e: {
        layout: 'flow',
        items: [{ text: 'Step', clipart: 'funnel' }, { text: 'Next', at: 0 }],
      },
      f: {
        layout: 'stat',
        value: '42',
        unit: '%',
        caption: 'Hit rate',
        clipart: 'bars',
      },
      g: {
        layout: 'chart',
        kind: 'bar',
        title: 'Cost',
        series: [
          { label: 'A', value: 1 },
          { label: 'B', value: 3 },
        ],
        highlight: 1,
      },
    });
    assert.equal(Object.keys(scenes).length, 7);
  });

  it('rejects unknown clipart', () => {
    assert.throws(
      () => validateScenes({ intro: { layout: 'title', title: 'x', clipart: 'unicorn' } }),
      (err) => {
        assert.equal(err.path, 'scenes.json/intro/clipart');
        assert.equal(err.rule, 'clipart');
        return true;
      },
    );
  });

  it('rejects unknown layout with path+rule', () => {
    assert.throws(
      () => validateScenes({ intro: { layout: 'wizard', title: 'x' } }),
      (err) => {
        assert.ok(err instanceof ApexError);
        assert.equal(err.path, 'scenes.json/intro/layout');
        assert.equal(err.rule, 'enum');
        return true;
      },
    );
  });

  it('accepts photo-first split, figure, and bleed layouts', () => {
    const scenes = validateScenes({
      a: {
        layout: 'split',
        image: 'assets/hero.jpg',
        title: 'Left photo',
        text: 'Claim on the right',
        motion: { fade: 0.45, slidePx: 16 },
      },
      b: {
        layout: 'figure',
        image: 'emoji:rocket',
        text: 'Photo above claim',
        motion: { fade: 0.45, slidePx: 16 },
      },
      c: {
        layout: 'bleed',
        image: 'assets/cover.png',
        title: 'Full frame',
        subtitle: 'Overlay',
        motion: { fade: 0.45, slidePx: 16 },
      },
    });
    assert.equal(scenes.a.layout, 'split');
    assert.equal(scenes.b.image, 'emoji:rocket');
    assert.equal(scenes.c.layout, 'bleed');
  });

  it('requires image on split', () => {
    assert.throws(
      () => validateScenes({ mid: { layout: 'split', text: 'Need a photo' } }),
      (err) => {
        assert.equal(err.path, 'scenes.json/mid/image');
        assert.equal(err.rule, 'required');
        return true;
      },
    );
  });

  it('rejects missing item text', () => {
    assert.throws(
      () => validateScenes({ main: { layout: 'steps', items: [{ icon: 'x' }] } }),
      (err) => {
        assert.equal(err.path, 'scenes.json/main/items/0/text');
        assert.equal(err.rule, 'required');
        return true;
      },
    );
  });
});

describe('crossCheck', () => {
  it('requires matching script and scenes ids', () => {
    const script = parseScript('## intro\nHello.\n');
    assert.throws(
      () => crossCheck(script, validateScenes({ other: { layout: 'title', title: 'x' } })),
      (err) => {
        assert.equal(err.rule, 'missing_scene');
        assert.equal(err.path, 'scenes.json/intro');
        return true;
      },
    );
  });

  it('rejects unknown markers on items', () => {
    const script = parseScript('## main\n[#real] Hello.\n');
    const scenes = validateScenes({
      main: {
        layout: 'steps',
        items: [{ text: 'Hi', marker: 'missing' }],
      },
    });
    assert.throws(
      () => crossCheck(script, scenes),
      (err) => {
        assert.equal(err.rule, 'unknown_marker');
        assert.equal(err.path, 'scenes.json/main/items/0/marker');
        return true;
      },
    );
  });

  it('passes a matching starter-like project', () => {
    const script = parseScript(`# T
## intro
Hello.

## main
One. Two. Three.

## outro
Bye.
`);
    const scenes = validateScenes({
      intro: { layout: 'title', title: 'T' },
      main: {
        layout: 'steps',
        cue: 'sentence',
        items: [{ text: 'a' }, { text: 'b' }, { text: 'c' }],
      },
      outro: { layout: 'title', title: 'Done' },
    });
    const notes = crossCheck(script, scenes);
    assert.deepEqual(notes, []);
  });
});
