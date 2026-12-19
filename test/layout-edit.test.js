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
  mergeLayoutStylesIntoHtml,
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

  it('unlocks flex when persisting width so Apply layout keeps the box', () => {
    const map = filterPersistableStyle(
      'position: relative; width: 400px; height: 300px; left: 8px; top: 12px',
    );
    assert.equal(map.width, '400px');
    assert.equal(map.height, '300px');
    assert.equal(map.flex, '0 0 auto');
    assert.equal(map['align-self'], 'flex-start');
    assert.equal(map['max-width'], 'none');
    assert.equal(map['max-height'], 'none');

    const withFlex = filterPersistableStyle(
      'width: 400px; flex: 0 0 auto; align-self: flex-start',
    );
    assert.equal(withFlex.flex, '0 0 auto');
  });

  it('unlocks flex for move-only and font-size-only layout edits', () => {
    const moved = filterPersistableStyle('position: relative; left: 24px; top: 16px');
    assert.equal(moved.flex, '0 0 auto');
    assert.equal(moved['align-self'], 'flex-start');
    assert.equal(moved['max-width'], 'none');
    assert.equal(moved['max-height'], 'none');
    assert.equal(moved.left, '24px');
    assert.equal(moved.top, '16px');
    assert.equal(moved.position, 'absolute');

    const fontOnly = filterPersistableStyle('font-size: 48px');
    assert.equal(fontOnly.flex, '0 0 auto');
    assert.equal(fontOnly['align-self'], 'flex-start');
    assert.equal(fontOnly['max-width'], 'none');
    assert.equal(fontOnly['font-size'], '48px');

    // Select-only position:relative must not persist.
    assert.deepEqual(filterPersistableStyle('position: relative'), {});
  });

  it('expands Chromium inset shorthand into left/top for Apply merge', () => {
    // Browser clone.innerHTML often emits inset instead of left/top after drag.
    const map = filterPersistableStyle(
      'position: absolute; inset: 647.1px auto auto 63.8px; width: 1157.2px; height: 181px',
    );
    assert.equal(map.left, '63.8px');
    assert.equal(map.top, '647.1px');
    assert.equal(map.right, 'auto');
    assert.equal(map.bottom, 'auto');
    assert.equal(map.position, 'absolute');
    assert.equal(map.inset, undefined);

    const base =
      '<div class="split"><p class="sub panel" style="position: absolute; left: 920px; top: 650px; width: 100px; height: 40px">真正留低嘅，唔一定最貴。</p></div>';
    const edited =
      '<div class="split"><p class="sub panel" style="position: absolute; inset: 647.1px auto auto 63.8px; width: 1157.2px; height: 181px">真正留低嘅，唔一定最貴。</p></div>';
    const out = mergeLayoutStylesIntoHtml(base, edited);
    assert.match(out, /left:\s*63\.8px/);
    assert.match(out, /top:\s*647\.1px/);
    assert.doesNotMatch(out, /left:\s*920px/);
    assert.doesNotMatch(out, /\binset:/);
  });

  it('mergeLayoutStylesIntoHtml copies only size/position styles onto existing tree', () => {
    const base =
      '<div class="split"><h1 class="headline">Hello</h1><img class="emoji" src="./assets/a.svg" alt="" /></div>';
    const edited =
      '<div class="split different"><h1 class="headline" style="position: relative; left: 12px; top: 8px; font-size: 52px">Hello</h1>' +
      '<img class="emoji" src="./assets/a.svg" alt="" style="width: 120px; height: 120px" />' +
      '<p class="sub">NEW</p></div>';
    const out = mergeLayoutStylesIntoHtml(base, edited);
    assert.match(out, /class="split"/);
    assert.doesNotMatch(out, /different/);
    assert.doesNotMatch(out, /NEW/);
    assert.match(out, /left: 12px/);
    assert.match(out, /top: 8px/);
    assert.match(out, /position:\s*absolute/);
    assert.match(out, /font-size: 52px/);
    assert.match(out, /width: 120px/);
    assert.match(out, /Hello/);
    assert.match(out, /src="\.\/assets\/a\.svg"/);
  });

  it('strips editor chrome but keeps authored layout styles', () => {
    const html =
      '<div class="split apexplain-edit-x" data-apexplain-edit-selected="1" style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; transform: scale(1)">' +
      '<h1 class="headline" style="position: absolute; left: 8px; top: 12px; transform: scale(1); font-size: 40px; color: #224466; margin: 0">Hi</h1></div>';
    const out = stripEditorChromeFromHtml(html);
    assert.doesNotMatch(out, /data-apexplain-edit/);
    assert.doesNotMatch(out, /apexplain-edit-x/);
    assert.doesNotMatch(out, /transform/);
    assert.match(out, /display:\s*grid/i);
    assert.match(out, /grid-template-columns:\s*1fr 1fr/i);
    assert.match(out, /gap:\s*24px/);
    assert.match(out, /position: absolute/);
    assert.match(out, /font-size: 40px/);
    assert.match(out, /color: #224466/);
    assert.match(out, /margin: 0/);
    assert.match(out, /class="headline"/);
  });

  it('Apply merge keeps base grid/flex styles while adding drag offsets', () => {
    const base =
      '<div class="split" style="display:grid;grid-template-columns:1fr 1fr;gap:20px">' +
      '<h2 class="headline" style="margin:0;font-size:80px">Title</h2>' +
      '<p class="sub" style="margin:0">Body</p></div>';
    const edited =
      '<div class="split">' +
      '<h2 class="headline" style="position:relative;left:12px;top:24px;font-size:80px">Title</h2>' +
      '<p class="sub">Body</p></div>';
    const out = mergeLayoutStylesIntoHtml(base, edited);
    assert.match(out, /display:\s*grid/i);
    assert.match(out, /grid-template-columns:\s*1fr 1fr/i);
    assert.match(out, /gap:\s*20px/);
    assert.match(out, /left:\s*12px/);
    assert.match(out, /top:\s*24px/);
    assert.match(out, /position:\s*absolute/);
    assert.match(out, /font-size:\s*80px/);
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
    // OHE resize: k = scaleOf * stageFactor; 'e' passes null height; image corners lock aspect.
    assert.match(src, /k: s \* sf/);
    assert.match(src, /rz\.n === 'e' \? null/);
    assert.match(src, /rz\.el\.tagName === 'IMG' && rz\.n\.length === 2/);
    // OHE input: pick/under/marquee/layers/fine-drag/nudge/copy-paste.
    assert.match(src, /function pick\(/);
    assert.match(src, /function under\(/);
    assert.match(src, /function layersAt\(/);
    assert.match(src, /function inBox\(/);
    assert.match(src, /function emptyAt\(/);
    assert.match(src, /EDIT\.marq/);
    assert.match(src, /apexplain-marquee/);
    assert.match(src, /fine = ev\.ctrlKey \|\| ev\.metaKey \|\| ev\.altKey \? 0\.2 : 1/);
    assert.match(src, /function nudgeSel\(/);
    assert.match(src, /function copyEl\(/);
    assert.match(src, /function pasteEl\(/);
    assert.match(src, /apexplain-nudge/);
    assert.match(src, /apexplain-copy/);
    assert.match(src, /apexplain-paste/);
    // Must not auto-enable edit mode on boot (kills entrance emerges in Make).
    assert.doesNotMatch(src, /setEditMode\(true,\s*EDIT\.sceneId\)/);
    assert.match(src, /on: false/);
    assert.doesNotMatch(src, /images keep aspect ratio/);
    assert.doesNotMatch(src, /apexplain-edit-handle/);
    assert.doesNotMatch(src, /clearProps: 'transform,x,y,z,scale,scaleX,scaleY,rotation,autoAlpha,opacity'/);
    assert.doesNotMatch(src, /127\.0\.0\.1:7828/);
    // Apply export converts relative→absolute only; already-absolute boxes are not remapped
    // (remeasure under zoom caused a visible jump at Apply).
    assert.match(src, /function bakeEditedNodesAbsolute\(/);
    assert.match(src, /bakeEditedNodesAbsolute\(\)/);
    assert.match(src, /Already absolute with an authored box/);
    assert.match(src, /opts\.force/);
    assert.match(src, /scrollHeight/);
    assert.match(src, /end\('move'/);
    assert.match(src, /function hasBoxLayoutStyles\(/);
    assert.match(src, /function needsAbsoluteBake\(/);
    assert.match(src, /function meaningfulInset\(/);
    assert.match(src, /function isPixelLength\(/);
    assert.match(src, /needsAbsoluteBake\(el\)/);
    assert.match(src, /width:100%/);
    assert.match(src, /hasBoxLayoutStyles\(n\)\) clearGsapTransform\(n\)/);
    assert.match(src, /Structure stays intact/);
    // Dragging a grid/flex card must freeze siblings first (bottom row must not reflow away).
    assert.match(src, /freezeFlexGridPeers\(el, inner\)/);
    assert.match(src, /Freeze every sibling BEFORE this node moves\/resizes/);
    // Freeze applies to block containers too, not just flex/grid (no display gate).
    assert.match(src, /Applies to flex, grid AND block containers/);
    // Corner resize fixes every other object at start, before unlockBoxSize can reflow.
    assert.match(src, /Temporarily fix every other object before this box is unlocked\/moved/);
    // +/- steps freeze everything first; the font branch then drops fixed height so
    // the box reflows with its type size while peers stay pinned.
    assert.match(src, /Temporarily fix every object \(peers AND this node at its current box\)/);
    assert.match(src, /el\.style\.removeProperty\('height'\)/);
    // Scene switch must hide inactive clips and scrub child visibility (no Close leak).
    assert.match(src, /function hideInactiveSceneClip\(/);
    assert.match(src, /removeProperty\('visibility'\)/);
    assert.match(src, /CSS punch-through|punch-through/);
    // Clicks on middle-* must not hit Close leftovers / switch scene.
    assert.match(src, /Ghost hits from another scene|inactive scene leftover/);
    assert.match(src, /:not\(:has\(\.scene-inner\.is-editing\)\)/);
    assert.match(src, /visibility: hidden !important/);
    // Image +/- persists measured height px (not height:auto alone).
    assert.match(src, /resizeTo\(el, nextW, nextH, 0, 0\)/);
    assert.doesNotMatch(src, /el\.style\.height = 'auto'/);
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

  it('Apply merge persists dragged left/top from raw live HTML into scenes.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-layout-raw-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'video.json'),
      JSON.stringify({
        title: 'Raw layout persist',
        lang: 'en',
        size: '16:9',
        theme: 'studio',
        visual: 'creative',
      }) + '\n',
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## close\nKeep line.\n');
    const original =
      '<div class="split" style="position:absolute;left:0;top:0;width:1768px;height:928px">' +
      '<p class="sub panel" style="position:absolute;left:920px;top:650px;width:800px;height:180px;font-size:48px">真正留低嘅，唔一定最貴。</p>' +
      '</div>';
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify({ close: { html: original, tweens: [] } }, null, 2) + '\n',
    );

    // Raw live HTML after drag (what the preview cache holds) — left moved.
    const rawLive =
      '<div class="split" style="position:absolute;left:0;top:0;width:1768px;height:928px">' +
      '<p class="sub panel" style="position:absolute;left:40px;top:650px;width:800px;height:180px;font-size:48px">真正留低嘅，唔一定最貴。</p>' +
      '</div>';
    const result = applyHtmlPreviewLayout(dir, {
      sceneId: 'close',
      html: rawLive,
    });
    assert.equal(result.ok, true);
    assert.equal(result.htmlChanged, true);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
    assert.match(saved.close.html, /left:\s*40px/);
    assert.doesNotMatch(saved.close.html, /left:\s*920px/);
  });

  it('applies layouts for multiple scenes in one write', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-layout-multi-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'video.json'),
      JSON.stringify({
        title: 'Multi layout test',
        lang: 'en',
        size: '16:9',
        theme: 'studio',
        visual: 'creative',
      }) + '\n',
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHello world.\n\n## next\nSecond scene.\n');
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify(
        {
          open: {
            html: '<h1 class="headline">Hello world</h1>',
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
          next: {
            html: '<h1 class="headline">Second scene</h1>',
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        null,
        2,
      ) + '\n',
    );

    const result = applyHtmlPreviewLayout(dir, {
      layouts: [
        {
          sceneId: 'open',
          html: '<h1 class="headline" style="left: 10px">Hello world</h1>',
        },
        {
          sceneId: 'next',
          html: '<h1 class="headline" style="left: 20px">Second scene</h1>',
        },
      ],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.sceneIds, ['open', 'next']);
    assert.equal(result.updated, 2);
    const scenes = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
    assert.match(scenes.open.html, /left: 10px/);
    assert.match(scenes.next.html, /left: 20px/);
  });

  it('allows compile-injected scene.image emoji src on Apply layout', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-layout-emoji-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'video.json'),
      JSON.stringify({
        title: 'Emoji layout test',
        lang: 'en',
        size: '16:9',
        theme: 'studio',
        visual: 'creative',
      }) + '\n',
    );
    fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHello world.\n');
    // scenes.json has no <img>; preview injects Twemoji from scene.image.
    fs.writeFileSync(
      path.join(dir, 'scenes.json'),
      JSON.stringify(
        {
          open: {
            html: '<div class="kicker">Hi</div><h1 class="headline">Hello world</h1>',
            image: 'emoji:smiling_face_with_open_hands',
            tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
          },
        },
        null,
        2,
      ) + '\n',
    );

    const exported =
      '<div class="kicker">Hi</div>' +
      '<img class="emoji hero-emoji" src="./assets/1f917.svg" alt="">' +
      '<h1 class="headline" style="left: 12px">Hello world</h1>';
    const result = applyHtmlPreviewLayout(dir, {
      sceneId: 'open',
      html: exported,
    });
    assert.equal(result.ok, true);
    assert.match(result.scenes, /1f917\.svg/);
  });
});
