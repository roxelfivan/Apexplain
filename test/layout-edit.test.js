import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  clampFontSizePx,
  clampWidthPx,
  filterPersistableStyle,
  layoutEditRuntimeScript,
  localOffsetFromRects,
  normalizeHexColor,
  pinOffsetFromRects,
  serializeStyleMap,
  stepSizePx,
  stripEditorChromeFromHtml,
} from '../src/hyperframes/layout-edit.js';
import { applyHtmlPreviewLayout } from '../src/review-html.js';
import { sanitizeSceneHtml } from '../src/hyperframes/freeform.js';

describe('layout-edit helpers', () => {
  it('clamps font and width steps', () => {
    assert.equal(clampFontSizePx(8), 12);
    assert.equal(clampFontSizePx(200), 120);
    assert.equal(clampWidthPx(10), 24);
    assert.equal(clampWidthPx(9000), 1600);
    assert.equal(stepSizePx('font', 40, 1), 44);
    assert.equal(stepSizePx('font', 40, -1), 36);
    assert.equal(stepSizePx('width', 100, 1), 110);
  });

  it('pins left/top from element vs inner rects', () => {
    assert.deepEqual(
      pinOffsetFromRects({ left: 120, top: 80 }, { left: 100, top: 50 }),
      { left: 20, top: 30 },
    );
  });

  it('converts viewport rects into local CSS px under zoom', () => {
    const local = localOffsetFromRects(
      { left: 250, top: 180, width: 100, height: 40 },
      { left: 100, top: 100, width: 800, height: 450 },
      1600,
      900,
    );
    // parent rendered at 0.5 zoom → local coords double the viewport delta
    assert.equal(local.scaleX, 0.5);
    assert.equal(local.scaleY, 0.5);
    assert.equal(local.left, 300);
    assert.equal(local.top, 160);
    assert.equal(local.width, 200);
  });

  it('normalizes hex and rgb colors', () => {
    assert.equal(normalizeHexColor('#abc'), '#aabbcc');
    assert.equal(normalizeHexColor('#FF5500'), '#ff5500');
    assert.equal(normalizeHexColor('rgb(255, 85, 0)'), '#ff5500');
    assert.equal(normalizeHexColor('rgba(255, 85, 0, 0.2)'), null);
    assert.equal(normalizeHexColor('nope'), null);
  });

  it('keeps only persistable style keys including color', () => {
    const map = filterPersistableStyle(
      'position: absolute; left: 10px; top: 20px; transform: translate(0, 12px); opacity: 0.5; font-size: 32px; width: 200px; color: #ff5500; background-color: #111111',
    );
    assert.equal(map.position, 'absolute');
    assert.equal(map.left, '10px');
    assert.equal(map.top, '20px');
    assert.equal(map['font-size'], '32px');
    assert.equal(map.width, '200px');
    assert.equal(map.color, '#ff5500');
    assert.equal(map['background-color'], '#111111');
    assert.equal(map.transform, undefined);
    assert.equal(map.opacity, undefined);
    assert.match(serializeStyleMap(map), /font-size: 32px/);
    assert.match(serializeStyleMap(map), /color: #ff5500/);
  });

  it('strips editor chrome and non-persist styles from HTML', () => {
    const html =
      '<h1 class="headline apexplain-edit-x" data-apexplain-edit-selected="1" style="position: absolute; left: 8px; top: 12px; transform: scale(1); font-size: 40px; color: #224466">Hi</h1>';
    const out = stripEditorChromeFromHtml(html);
    assert.doesNotMatch(out, /data-apexplain-edit/);
    assert.doesNotMatch(out, /apexplain-edit-x/);
    assert.doesNotMatch(out, /transform/);
    assert.match(out, /position: absolute/);
    assert.match(out, /font-size: 40px/);
    assert.match(out, /color: #224466/);
    assert.match(out, /class="headline"/);
  });

  it('sanitize keeps layout styles including color', () => {
    const html =
      '<h1 class="headline" style="position: absolute; left: 10px; top: 20px; font-size: 36px; color: #cc0000">Keep</h1>';
    const clean = sanitizeSceneHtml(html);
    assert.match(clean, /position: absolute/);
    assert.match(clean, /font-size: 36px/);
    assert.match(clean, /color: #cc0000/);
  });

  it('runtime script includes edit message handlers', () => {
    const src = layoutEditRuntimeScript();
    assert.match(src, /apexplain-edit-mode/);
    assert.match(src, /apexplain-size-step/);
    assert.match(src, /apexplain-set-color/);
    assert.match(src, /apexplain-export-html/);
    assert.match(src, /offsetParent/);
    assert.match(src, /clearProps: 'transform/);
    assert.match(src, /apexplain-resize-start/);
    assert.match(src, /apexplain-resize-move/);
    assert.match(src, /apexplain-align/);
    assert.match(src, /apexplain-arrange/);
    assert.match(src, /apexplain-text-align/);
    assert.match(src, /apexplain-duplicate/);
    assert.match(src, /apexplain-delete/);
    assert.match(src, /apexplain-undo/);
    assert.match(src, /apexplain-redo/);
    assert.match(src, /apexplain-history/);
    assert.match(src, /alignMany/);
    assert.match(src, /textAlign/);
    assert.match(src, /dupEl/);
    assert.match(src, /removeSel/);
    assert.match(src, /zOrder/);
    assert.match(src, /freezeFlexGridPeers/);
    assert.match(src, /data-apexplain-edit-frozen/);
    assert.match(src, /MutationObserver/);
    assert.match(src, /function undo\(/);
    assert.match(src, /function redo\(/);
    assert.match(src, /scaleOf/);
    assert.match(src, /resizeTo/);
    assert.doesNotMatch(src, /images keep aspect ratio/);
    assert.doesNotMatch(src, /apexplain-edit-handle/);
    assert.doesNotMatch(src, /clearProps: 'transform,x,y,z,scale,scaleX,scaleY,rotation,autoAlpha,opacity'/);
    assert.doesNotMatch(src, /127\.0\.0\.1:7828/);
  });
});

describe('applyHtmlPreviewLayout', () => {
  it('writes layout html and rejects text drift', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-layout-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'video.json'),
      JSON.stringify({
        title: 'Layout test',
        lang: 'en',
        size: '16:9',
        theme: 'studio',
        visual: 'creative',
      }) + '\n',
    );
    fs.writeFileSync(
      path.join(dir, 'script.md'),
      '## open\nHello world.\n',
    );
    const originalHtml = '<h1 class="headline">Hello world</h1><p class="sub">Keep me</p>';
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify(
        {
          open: {
            html: originalHtml,
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        null,
        2,
      ) + '\n',
    );

    const moved =
      '<h1 class="headline" style="position: absolute; left: 40px; top: 60px; font-size: 48px">Hello world</h1><p class="sub">Keep me</p>';
    const logs = [];
    const result = applyHtmlPreviewLayout(dir, {
      sceneId: 'open',
      html: moved,
      log: (l) => logs.push(l),
    });
    assert.equal(result.ok, true);
    assert.equal(result.sceneId, 'open');
    assert.equal(result.htmlChanged, true);
    assert.match(result.scenes, /left: 40px/);
    assert.ok(result.previewUrl.includes('html-preview'));

    assert.throws(
      () =>
        applyHtmlPreviewLayout(dir, {
          sceneId: 'open',
          html: '<h1 class="headline">Different</h1><p class="sub">Keep me</p>',
        }),
      /text must stay the same/,
    );
  });

  it('accepts color-only layout changes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-layout-color-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'video.json'),
      JSON.stringify({
        title: 'Color layout test',
        lang: 'en',
        size: '16:9',
        theme: 'studio',
        visual: 'creative',
      }) + '\n',
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHello world.\n');
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify(
        {
          open: {
            html: '<h1 class="headline">Hello world</h1><p class="sub">Keep me</p>',
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        null,
        2,
      ) + '\n',
    );

    const recolored =
      '<h1 class="headline" style="color: #ff5500">Hello world</h1><p class="sub">Keep me</p>';
    const result = applyHtmlPreviewLayout(dir, {
      sceneId: 'open',
      html: recolored,
    });
    assert.equal(result.ok, true);
    assert.equal(result.htmlChanged, true);
    assert.match(result.scenes, /color: #ff5500/);
  });
});
