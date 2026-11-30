import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { describe, it, before } from 'node:test';
import { validateScenes } from '../src/scenes.js';
import { resolveAssetPath } from '../src/assets.js';
import { renderSceneFrame } from '../src/engine.js';
import { drawContainImage, loadProjectImage } from '../src/images.js';
import {
  assignEmojiToScenes,
  ensureTwemojiNotice,
  probeTwemoji,
  resolveTwemojiRef,
  setupTwemoji,
  suggestEmojiForText,
} from '../src/twemoji.js';
import { ApexError } from '../src/errors.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

describe('twemoji', () => {
  before(() => {
    ensureTwemojiNotice();
    const p = probeTwemoji();
    if (!p.ok) setupTwemoji({ log: () => {} });
  });

  it('probes offline cache after setup', () => {
    const p = probeTwemoji();
    assert.equal(p.ok, true);
    assert.ok(p.count > 1000);
  });

  it('resolves shortcode and hex refs', () => {
    const a = resolveTwemojiRef('emoji:rocket');
    assert.match(a.abs, /1f680\.svg$/);
    const b = resolveTwemojiRef('emoji:1f680');
    assert.equal(a.key, b.key);
  });

  it('resolves GitHub shortcode aliases missing from CLDR slugs', () => {
    assert.match(resolveTwemojiRef('emoji:dart').abs, /1f3af\.svg$/);
    assert.match(resolveTwemojiRef('emoji:iphone').abs, /1f4f1\.svg$/);
    assert.match(resolveTwemojiRef('emoji:mega').abs, /1f4e3\.svg$/);
    assert.match(resolveTwemojiRef('emoji:checkered_flag').abs, /1f3c1\.svg$/);
    assert.match(resolveTwemojiRef('emoji:champagne').abs, /1f37e\.svg$/);
  });

  it('resolves fuzzy / story shortcodes without failing make', () => {
    assert.match(resolveTwemojiRef('emoji:straw').abs, /1f33e\.svg$/); // sheaf, not cup
    assert.match(resolveTwemojiRef('emoji:thinking').abs, /1f914\.svg$/);
    assert.match(resolveTwemojiRef('emoji:wind').abs, /1f32c\.svg$/);
    assert.match(resolveTwemojiRef('emoji:sos').abs, /1f198\.svg$/);
  });

  it('loads Twemoji SVG into canvas', () => {
    const { abs } = resolveTwemojiRef('emoji:rocket');
    const img = loadProjectImage(os.tmpdir(), 'emoji:rocket');
    assert.ok(img.width > 0);
    const c = createCanvas(64, 64);
    drawContainImage(c.getContext('2d'), img, 0, 0, 64, 64);
    assert.ok(c.toBuffer('image/png').length > 100);
    assert.ok(fs.existsSync(abs));
  });

  it('accepts emoji image in scenes schema', () => {
    const scenes = validateScenes({
      intro: { layout: 'title', title: 'Go', image: 'emoji:rocket' },
    });
    assert.equal(scenes.intro.image, 'emoji:rocket');
  });

  it('resolveAssetPath works for emoji without project assets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-tw-'));
    const r = resolveAssetPath(dir, 'emoji:fire');
    assert.equal(r.kind, 'emoji');
    assert.ok(r.abs.endsWith('.svg'));
  });

  it('renders a title frame with emoji image', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-tw-'));
    const frame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout: { layout: 'title', title: 'Launch', image: 'emoji:rocket' },
      projectRoot: dir,
    });
    assert.ok(frame.els.some((e) => e.kind === 'image'));
    assert.ok(frame.png.length > 1000);
  });

  it('suggests emoji from text', () => {
    const s = suggestEmojiForText('launch the rocket now');
    assert.equal(s, 'emoji:rocket');
  });

  it('falls back when keywords miss', () => {
    const s = suggestEmojiForText('xyzzy plugh foo', { fallback: true });
    assert.match(s, /^emoji:/);
  });

  it('assigns emoji to every list item and hero', () => {
    const { scenes, assigned } = assignEmojiToScenes({
      open: { layout: 'title', title: 'Hello', subtitle: 'World' },
      steps: {
        layout: 'steps',
        cue: 'sentence',
        items: [
          { text: 'First vague point' },
          { text: 'Second vague point' },
          { text: 'Third vague point' },
        ],
      },
      vs: {
        layout: 'compare',
        left: { title: 'A', text: 'one side' },
        right: { title: 'B', text: 'other side' },
      },
      keep: {
        layout: 'title',
        title: 'Photo',
        image: 'assets/hero.jpg',
      },
    });
    assert.match(scenes.open.image, /^emoji:/);
    assert.equal(scenes.steps.items.length, 3);
    for (const it of scenes.steps.items) {
      assert.match(it.image, /^emoji:/);
    }
    assert.match(scenes.vs.left.image, /^emoji:/);
    assert.match(scenes.vs.right.image, /^emoji:/);
    assert.equal(scenes.keep.image, 'assets/hero.jpg');
    assert.ok(assigned.length >= 6);
    const slugs = scenes.steps.items.map((it) => it.image);
    assert.equal(new Set(slugs).size, 3);
  });

  it('soft-falls back for invented shortcodes when Twemoji is ready', () => {
    const r = resolveTwemojiRef('emoji:not_a_real_emoji_zz');
    assert.match(r.abs, /\.svg$/);
    assert.ok(fs.existsSync(r.abs));
  });

  it('rejects invalid emoji ref shape', () => {
    assert.throws(() => resolveTwemojiRef('emoji:!!!'), ApexError);
  });
});
