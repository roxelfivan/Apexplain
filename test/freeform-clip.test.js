/**
 * Free-form scenes must not hide their own content:
 * - rows/panels must not clip their children (Make sliced a headline in half)
 * - absolute boxes must stay inside their containing block / safe area
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clampFreeformBoxes, wrapFreeformBody } from '../src/hyperframes/freeform.js';
import { creativeCompositionCss } from '../src/hyperframes/creative-css.js';
import { packPptLayoutHtml, resolveNewHtmlStage } from '../src/new-html.js';

describe('free-form scene clipping', () => {
  it('scene rows and cards never clip their content', () => {
    const css = creativeCompositionCss({ width: 1920, height: 1080, theme: 'studio' });
    assert.match(css, /\.scene-inner \.split,[^}]*overflow: visible !important;/s);
    assert.match(css, /\.scene-inner \.panel,[^}]*overflow: visible !important;/s);
    assert.match(css, /\.scene-inner \.quote-text,[^}]*overflow: visible !important;/s);
    // The theme must not reintroduce a clip on rows.
    assert.doesNotMatch(css, /\.split \{[^}]*overflow: hidden;/s);
    assert.doesNotMatch(css, /\.split > \* \{[^}]*overflow: hidden;/s);
  });

  it('clamps an absolute box back inside its containing block', () => {
    const html =
      '<div class="panel" style="position:absolute;left:0px;top:0px;width:1000px;height:300px">' +
      '<p class="quote-text" style="position:absolute;left:40px;top:20px;width:1000px">Too wide</p>' +
      '</div>';
    const out = clampFreeformBoxes(html, { safeWidth: 1768 });
    assert.match(out, /left: 0px/);
    assert.match(out, /width: 999px/);
    assert.doesNotMatch(out, /width: 1000px/);
  });

  it('clamps a top-level box to the safe area', () => {
    const html = '<h1 class="headline" style="position:absolute;left:8px;top:0px;width:1768px">Hi</h1>';
    const out = clampFreeformBoxes(html, { safeWidth: 1768 });
    // 8 + 1768 > 1768 → shift back inside (1px inset).
    assert.match(out, /left: 0px/);
    assert.match(out, /width: 1767px/);
  });

  it('leaves boxes that already fit untouched', () => {
    const html = '<div class="panel" style="position:absolute;left:0px;top:0px;width:800px;height:300px"></div>';
    assert.equal(clampFreeformBoxes(html, { safeWidth: 1768 }), html);
  });

  it('ignores boxes anchored with inset or right', () => {
    const html = '<div style="position:absolute;inset:503.4px">x</div>';
    assert.equal(clampFreeformBoxes(html, { safeWidth: 1768 }), html);
  });

  it('pulls a stage-level box back below the top edge', () => {
    const html = '<div class="kicker" style="position:absolute;left:160px;top:-4.3px;width:800px">K</div>';
    const out = clampFreeformBoxes(html, { safeWidth: 1768 });
    assert.match(out, /top: 0px/);
    assert.doesNotMatch(out, /top: -4.3px/);
  });

  it('keeps a nested box that bleeds above its card', () => {
    const html =
      '<div class="panel" style="position:absolute;left:0px;top:100px;width:600px;height:300px">' +
      '<div class="kicker" style="position:absolute;left:10px;top:-20px;width:400px">K</div></div>';
    const out = clampFreeformBoxes(html, { safeWidth: 1768 });
    assert.match(out, /top:\s*-20px/);
  });

  it('wrapFreeformBody clamps when a safe width is known', () => {
    const html = '<h1 class="headline" style="position:absolute;left:8px;top:0px;width:1768px">Hi</h1>';
    const out = wrapFreeformBody(html, { sceneId: 'open', safeWidth: 1768 });
    assert.match(out, /left: 0px/);
    assert.doesNotMatch(out, /width: 1768px/);
  });

  it('packs a split row as tall as its content (no clipped headline)', () => {
    const html =
      '<div class="split" style="display:flex">' +
      '<div class="panel" style="height:700px;width:1200px">' +
      '<h1 class="headline" style="height:130px">Claim</h1>' +
      '</div></div>';
    const stage = resolveNewHtmlStage({ size: '16:9' });
    const out = packPptLayoutHtml(html, stage);
    const split = out.match(/class="split"[^>]*style="([^"]*)"/);
    assert.ok(split, 'split block packed');
    const height = Number((split[1].match(/height:\s*([\d.]+)px/) || [])[1]);
    assert.ok(height >= 700, `split height ${height} must fit its 700px panel`);
    assert.match(split[1], /overflow:\s*visible/);
  });
});
