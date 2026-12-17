import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FREEFORM_CLASSES,
  FREEFORM_PATTERN_IDS,
  FREEFORM_PATTERNS,
  freeformPatternGuidance,
  freeformPatternsDocBody,
} from '../src/hyperframes/creative-classes.js';
import {
  creativeCompositionCss,
  resolveCreativePalette,
  resolveCreativeScale,
} from '../src/hyperframes/creative-css.js';
import {
  sanitizeSceneHtml,
  wrapFreeformBody,
} from '../src/hyperframes/freeform.js';
import { getTheme } from '../src/theme.js';
import { getDoc, listTopics } from '../src/docs.js';

describe('creative free-form class contract', () => {
  it('exports ten pattern ids with hooks and skeletons', () => {
    assert.deepEqual([...FREEFORM_PATTERN_IDS], [
      'hero',
      'stat',
      'compare',
      'cards',
      'steps',
      'flow',
      'timeline',
      'quote',
      'bars',
      'chips',
    ]);
    for (const p of FREEFORM_PATTERNS) {
      assert.ok(p.html.includes('class='), p.id);
      assert.ok(p.hooks.includes('.'), p.id);
    }
  });

  it('every FREEFORM_CLASSES entry appears in creative CSS', () => {
    const css = creativeCompositionCss({ width: 1920, height: 1080, lang: 'en' });
    for (const name of FREEFORM_CLASSES) {
      assert.match(css, new RegExp(`\\.${name.replace(/-/g, '\\-')}\\b`), name);
    }
  });

  it('scales type and cards from short-side unit for 16:9 and 9:16', () => {
    const landscape = resolveCreativeScale(1920, 1080);
    const portrait = resolveCreativeScale(1080, 1920);
    assert.equal(landscape.u, 10.8);
    assert.equal(portrait.u, 10.8);
    assert.ok(landscape.headline >= landscape.floor);
    assert.ok(landscape.body >= landscape.floor);
    assert.ok(landscape.headline >= Math.round(landscape.short * 0.06));
    assert.ok(landscape.headline <= Math.round(landscape.short * 0.12));
    assert.ok(landscape.body >= Math.round(landscape.short * 0.035));
    assert.ok(landscape.sub >= Math.round(landscape.short * 0.035));
    assert.notEqual(landscape.cardW, portrait.cardW);
    assert.ok(landscape.asset >= 140);
    assert.ok(landscape.assetHero >= 400);
    assert.ok(landscape.stepColMax >= Math.round(1920 * 0.85));
    const css16 = creativeCompositionCss({ width: 1920, height: 1080, safeMargin: 76 });
    const css9 = creativeCompositionCss({ width: 1080, height: 1920, safeMargin: 76 });
    assert.match(css16, new RegExp(`max-width: ${landscape.cardW}px`));
    assert.match(css9, new RegExp(`max-width: ${portrait.cardW}px`));
    assert.match(css16, /\.scene \{[\s\S]*padding: 76px/);
    assert.match(css16, /\.scene \{[\s\S]*overflow: hidden/);
    assert.match(css16, /\.scene-inner \{[\s\S]*width: 100%/);
    assert.match(css16, /\.scene-inner \{[\s\S]*justify-content: flex-start/);
    assert.match(css16, /\.scene-inner \{[\s\S]*overflow: hidden/);
    assert.match(css16, /\.panel h2/);
    assert.match(css16, /\[data-density="packed"\]/);
    assert.match(css16, /justify-content: space-between/);
    assert.match(css16, /\.hero-asset/);
    assert.match(css16, /--type-headline:/);
  });

  it('upgrades plain asset-img to hero-asset when scene image is a photo', () => {
    const html =
      '<div class="kicker">Photo</div><img class="asset-img" src="./assets/room.jpg" alt="" /><h1 class="headline">Wide</h1>';
    const body = wrapFreeformBody(html, { sceneId: 'photo', image: 'assets/room.jpg' });
    assert.match(body, /class="[^"]*\bhero-asset\b/);
  });

  it('maps video.theme studio vs dark into distinct creative CSS vars', () => {
    const studio = getTheme('studio');
    const dark = getTheme('dark');
    const studioCss = creativeCompositionCss({
      width: 1920,
      height: 1080,
      theme: studio,
    });
    const darkCss = creativeCompositionCss({
      width: 1920,
      height: 1080,
      theme: dark,
    });
    assert.match(studioCss, new RegExp(`--void:\\s*${studio.bg}`));
    assert.match(studioCss, new RegExp(`--ink:\\s*${studio.ink}`));
    assert.match(studioCss, new RegExp(`--sun:\\s*${studio.accent}`));
    assert.match(darkCss, new RegExp(`--void:\\s*${dark.bg}`));
    assert.match(darkCss, new RegExp(`--ink:\\s*${dark.ink}`));
    assert.notEqual(
      resolveCreativePalette(studio).void,
      resolveCreativePalette(dark).void,
    );
    assert.notEqual(
      resolveCreativePalette(studio).ink,
      resolveCreativePalette(dark).ink,
    );
  });

  it('pattern guidance lists pick-list and forbids buttons', () => {
    const g = freeformPatternGuidance();
    assert.match(g, /DEFAULT visual system: apexplain pattern/);
    assert.match(g, /tl-item|timeline/);
    assert.match(g, /never button/);
    assert.match(g, /video\.theme/);
    for (const id of FREEFORM_PATTERN_IDS) {
      assert.match(g, new RegExp(`\\b${id}\\b`));
    }
  });

  it('docs topic freeform-patterns is registered', () => {
    const ids = listTopics().map((t) => t.id);
    assert.ok(ids.includes('freeform-patterns'));
    const doc = getDoc('freeform-patterns');
    assert.match(doc.message, /Free-form beat patterns/);
    assert.equal(doc.message, freeformPatternsDocBody());
  });
});

describe('freeform sanitize vs chip rewrite', () => {
  it('strips button tags from HyperUI-like markup', () => {
    const dirty =
      '<div class="chip-row"><button class="chip">Buy now</button><div class="badge">New</div></div>';
    const clean = sanitizeSceneHtml(dirty);
    assert.doesNotMatch(clean, /<button/i);
    assert.match(clean, /class="badge"/);
  });

  it('keeps chip/badge div markup for free-form bodies', () => {
    const html =
      '<div class="kicker">Tags</div><div class="chip-row"><div class="chip" data-i="0">Alpha</div><div class="badge" data-i="1">Beta</div></div>';
    const body = wrapFreeformBody(html, { sceneId: 'tags' });
    assert.match(body, /class="chip"/);
    assert.match(body, /class="badge"/);
    assert.doesNotMatch(body, /<button/i);
  });
});
