import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FREEFORM_CLASSES,
  FREEFORM_PATTERN_IDS,
  FREEFORM_PATTERNS,
  freeformPatternGuidance,
  freeformPatternsDocBody,
} from '../src/hyperframes/creative-classes.js';
import { creativeCompositionCss } from '../src/hyperframes/creative-css.js';
import {
  sanitizeSceneHtml,
  wrapFreeformBody,
} from '../src/hyperframes/freeform.js';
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

  it('pattern guidance lists pick-list and forbids buttons', () => {
    const g = freeformPatternGuidance();
    assert.match(g, /DEFAULT visual system: apexplain pattern/);
    assert.match(g, /tl-item|timeline/);
    assert.match(g, /never button/);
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
