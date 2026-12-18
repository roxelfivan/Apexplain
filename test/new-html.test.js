import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  adoptNewHtmlIntoScenes,
  buildNewHtmlDocument,
  buildNewHtmlMessages,
  generateNewHtml,
  getNewHtmlAdoptStatus,
  mockRearrangeScenes,
  expandSlideFlexRows,
  prepareStaticSceneHtml,
  relaxGridAbsoluteClash,
  resolveNewHtmlStage,
  undistortImgStylesInHtml,
} from '../src/new-html.js';
import { visibleTextFingerprint } from '../src/review-html.js';

describe('new-html', () => {
  it('resolveNewHtmlStage matches frameSize + safeArea', () => {
    const landscape = resolveNewHtmlStage({ size: '16:9' });
    assert.equal(landscape.width, 1920);
    assert.equal(landscape.height, 1080);
    assert.equal(landscape.aspect, '16:9');
    assert.equal(landscape.orient, 'landscape');
    assert.equal(landscape.margin, Math.round(1080 * 0.07));
    assert.equal(landscape.innerWidth, 1920 - landscape.margin * 2);
    assert.equal(landscape.innerHeight, 1080 - landscape.margin * 2);

    const portrait = resolveNewHtmlStage({ size: '9:16' });
    assert.equal(portrait.width, 1080);
    assert.equal(portrait.height, 1920);
    assert.equal(portrait.aspect, '9:16');
    assert.equal(portrait.orient, 'portrait');
  });

  it('generation prompt encodes bounds, move/resize-only PPT rules, and type floors', () => {
    const messages = buildNewHtmlMessages({
      title: 'Demo',
      lang: 'zh-HK',
      theme: 'studio',
      size: '16:9',
      scenes: {
        open: { html: '<h1 class="headline">Keep</h1>', tweens: [] },
      },
    });
    const blob = messages.map((m) => m.content).join('\n');
    assert.match(blob, /safe content box/i);
    assert.match(blob, /MOVE and RESIZE|move \/ resize only|move\/resize/i);
    assert.match(blob, /PPT/i);
    assert.match(blob, /SAME element tree|same element tree/i);
    assert.doesNotMatch(blob, /Prefer a different FREEFORM pattern|card-row ↔ split/i);
    assert.match(blob, /opacity:0/);
    assert.match(blob, /near-white|low-contrast|contrast/i);
    assert.match(blob, /card\/panel\/chip|Labels overflowing/i);
    assert.match(blob, /1920×1080|1920x1080/i);
    assert.match(blob, /aspect 16:9/);
    assert.match(blob, /1768×928|1768x928/i); // safe inner after 76px margin
    assert.match(blob, /left\+width ≤ 1768/);
    assert.match(blob, /font-size ≥ \d+px/);
    assert.match(blob, /Identical visible text|identical visible text/i);
    assert.match(blob, /one mode per scene|Never mix CSS grid with absolute|NEVER combine display:grid/i);
    assert.match(blob, /Full-width slide use|full safe width/i);
    assert.match(blob, /postage-stamp|near-invisible photos|clearly visible/i);
    assert.match(blob, /"open"/);
  });

  it('generation prompt encodes portrait stage for 9:16', () => {
    const messages = buildNewHtmlMessages({
      title: 'Demo',
      lang: 'en',
      theme: 'dark',
      size: '9:16',
      scenes: {
        open: { html: '<h1 class="headline">Keep</h1>', tweens: [] },
      },
    });
    const blob = messages.map((m) => m.content).join('\n');
    assert.match(blob, /1080×1920|1080x1920/i);
    assert.match(blob, /aspect 9:16/);
    assert.match(blob, /portrait/i);
  });

  it('static prep strips opacity:0 and rewrites asset urls', () => {
    const html =
      '<div class="kicker" style="opacity:0">Hi</div><img class="asset-img" src="./assets/a.jpg" alt="" style="opacity:0" />';
    const out = prepareStaticSceneHtml(html, { assetBase: '/api/projects/demo/assets/' });
    assert.doesNotMatch(out, /opacity:\s*0/i);
    assert.match(out, /Hi/);
    assert.match(out, /src="\/api\/projects\/demo\/assets\/a\.jpg"/);
  });

  it('forces object-fit:cover on photos so width×height boxes do not stretch', () => {
    const html =
      '<img class="asset-img hero-asset" src="./assets/x.jpg" alt="" style="width: 600px; height: 928px; object-fit: fill">';
    const out = undistortImgStylesInHtml(html);
    assert.match(out, /width: 600px/);
    assert.match(out, /height: 928px/);
    assert.match(out, /object-fit: cover/);
    assert.doesNotMatch(out, /object-fit: fill/);
  });

  it('keeps CSS grid tracks and only drops absolute clash', () => {
    const html =
      '<div class="split" style="display:grid;grid-template-columns:1fr 1fr;height:928px;position:relative">' +
      '<h2 class="headline" style="position:absolute;left:0;top:0;grid-column:2;font-size:82px">Title</h2>' +
      '<div class="hero-media" style="position:absolute;left:0;top:0;width:600px;height:928px;grid-column:1">' +
      '<img class="asset-img" src="./a.jpg" alt="" style="width:600px;height:928px;object-fit:fill" />' +
      '</div></div>';
    const out = prepareStaticSceneHtml(html);
    assert.match(out, /display:\s*grid/i);
    assert.match(out, /grid-template-columns:\s*1fr 1fr/);
    assert.match(out, /grid-column:\s*1/);
    assert.doesNotMatch(out, /position:\s*absolute/i);
    assert.match(out, /font-size:\s*82px/);
    assert.match(out, /object-fit:\s*cover/);
    assert.match(out, /height:\s*928px/);
    assert.doesNotMatch(out, /flex:\s*1 1 0/);
  });

  it('expandSlideFlexRows stretches non-grid flex children', () => {
    const html =
      '<div class="gap-row"><div class="card">A</div><div class="card"><img class="asset-img" src="./x.jpg" alt="" /></div></div>';
    const out = expandSlideFlexRows(html);
    assert.match(out, /flex:\s*1 1 0/);
    assert.match(out, /width:\s*100%/);
    assert.match(out, /min-height:\s*240px/);
  });

  it('expandSlideFlexRows leaves CSS grid roots alone', () => {
    const html =
      '<div class="split" style="display:grid;grid-template-columns:1fr 1fr">' +
      '<div class="card">A</div><div class="hero-media"><img class="asset-img" src="./x.jpg" alt="" /></div></div>';
    const out = expandSlideFlexRows(html);
    assert.match(out, /display:\s*grid/);
    assert.doesNotMatch(out, /flex:\s*1 1 0/);
  });

  it('mock rearrange keeps visible text', () => {
    const scenes = {
      open: {
        html: '<div class="kicker">Act</div><h1 class="headline">Title</h1>',
        tweens: [],
      },
    };
    const next = mockRearrangeScenes(scenes);
    assert.equal(
      visibleTextFingerprint(scenes.open.html),
      visibleTextFingerprint(next.open.html),
    );
    assert.notEqual(next.open.html, scenes.open.html);
  });

  it('builds a multi-slide HTML document', () => {
    const html = buildNewHtmlDocument({
      title: 'Demo',
      theme: 'studio',
      width: 1920,
      height: 1080,
      order: ['open', 'close'],
      assetBase: '/api/projects/demo/assets/',
      scenes: {
        open: {
          html: '<h1 class="headline" style="opacity:0">Hello</h1><img src="./assets/x.jpg" alt="" />',
          tweens: [],
        },
        close: { html: '<p class="sub">Bye</p>', tweens: [] },
      },
    });
    assert.match(html, /<title>Demo/);
    assert.match(html, /data-scene-id="open"/);
    assert.match(html, /data-scene-id="close"/);
    assert.match(html, /Hello/);
    assert.match(html, /Bye/);
    assert.doesNotMatch(html, /style="[^"]*opacity:\s*0/i);
    assert.match(html, /opacity: 1 !important/);
    assert.match(html, /slide-canvas/);
    assert.match(html, /slide-frame/);
    assert.match(html, /100cqw \/ 1920px/);
    assert.match(html, /fitSlides/);
    assert.match(html, /src="\/api\/projects\/demo\/assets\/x\.jpg"/);
  });

  it('adoptNewHtmlIntoScenes writes rearranged html into scenes.json', async () => {
    const prev = process.env.APEXPLAIN_LLM;
    process.env.APEXPLAIN_LLM = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-adopt-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'video.json'),
        JSON.stringify({ title: 'T', lang: 'en', size: '16:9', theme: 'studio' }, null, 2),
      );
      fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHi\n');
      const scenes = {
        open: {
          html: '<div class="kicker">Act</div><h1 class="headline">Keep</h1>',
          tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
        },
      };
      fs.writeFileSync(path.join(dir, 'scenes.json'), JSON.stringify(scenes, null, 2) + '\n');
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'missing');
      await generateNewHtml(dir, { log: () => {} });
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'ready');
      const result = adoptNewHtmlIntoScenes(dir, { log: () => {} });
      assert.equal(result.ok, true);
      assert.ok(result.updated >= 1);
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'adopted');
      const again = adoptNewHtmlIntoScenes(dir, { log: () => {} });
      assert.equal(again.alreadyAdopted, true);
      const next = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
      assert.equal(visibleTextFingerprint(next.open.html), visibleTextFingerprint(scenes.open.html));
      assert.notEqual(next.open.html, scenes.open.html);
      assert.doesNotMatch(next.open.html, /opacity:\s*0/i);
      assert.ok(result.previewUrl);
    } finally {
      if (prev === undefined) delete process.env.APEXPLAIN_LLM;
      else process.env.APEXPLAIN_LLM = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('generateNewHtml writes new-html.html without touching scenes.json', async () => {
    const prev = process.env.APEXPLAIN_LLM;
    process.env.APEXPLAIN_LLM = 'mock';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-new-html-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'video.json'),
        JSON.stringify({ title: 'T', lang: 'en', size: '16:9', theme: 'studio' }, null, 2),
      );
      fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHi\n');
      const scenes = {
        open: {
          html: '<div class="kicker">Act</div><h1 class="headline">Keep</h1>',
          tweens: [{ sel: '.headline', sentence: 0, from: { autoAlpha: 0 }, to: { autoAlpha: 1 } }],
        },
      };
      const scenesPath = path.join(dir, 'scenes.json');
      fs.writeFileSync(scenesPath, JSON.stringify(scenes, null, 2) + '\n');
      const before = fs.readFileSync(scenesPath, 'utf8');

      const result = await generateNewHtml(dir, { log: () => {} });
      assert.equal(result.ok, true);
      assert.ok(result.updated >= 1);
      assert.equal(fs.readFileSync(scenesPath, 'utf8'), before);
      assert.ok(fs.existsSync(path.join(dir, 'new-html.html')));
      assert.ok(fs.existsSync(path.join(dir, 'new-html-scenes.json')));
      const doc = fs.readFileSync(path.join(dir, 'new-html.html'), 'utf8');
      assert.match(doc, /Keep/);
      assert.match(doc, /data-scene-id="open"/);
    } finally {
      if (prev === undefined) delete process.env.APEXPLAIN_LLM;
      else process.env.APEXPLAIN_LLM = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
