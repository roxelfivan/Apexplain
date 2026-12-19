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
  restoreMissingImgSrcs,
  stripLayoutStylesForPrompt,
  undistortImgStylesInHtml,
  packPptLayoutHtml,
  restoreMissingImgElements,
  reconcileNewHtmlAdoptScene,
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
    assert.ok(landscape.captionReserve >= 100);
    assert.equal(landscape.contentHeight, landscape.innerHeight - landscape.captionReserve);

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
    assert.match(blob, /1768×928|\.scene-inner/i);
    assert.match(blob, /MOVE and RESIZE|move \/ resize only|move\/resize|Recompute every layout/i);
    assert.match(blob, /PPT/i);
    assert.match(blob, /same words, images, tags, classes,(?: and)? nesting|SAME element tree/i);
    assert.doesNotMatch(blob, /Prefer a different FREEFORM pattern|card-row ↔ split/i);
    assert.match(blob, /opacity:0/);
    assert.match(blob, /studio/i);
    assert.match(blob, /1920×1080|1920x1080/i);
    assert.match(blob, /16:9/);
    assert.match(blob, /1768×928|1768x928/i);
    assert.match(blob, /x=0…1768|width=\d+/);
    assert.match(blob, /font-size|font=/);
    assert.match(blob, /Visible text|identical visible text/i);
    assert.match(blob, /position:absolute|position MUST be absolute/i);
    assert.match(blob, /position:static|Never static/i);
    assert.match(blob, /subtitle/i);
    assert.match(blob, /overlap/i);
    assert.match(blob, /Type ladder|headline .* sub\/body/i);
    assert.match(blob, /STRIPPED|layout styles stripped/i);
    assert.match(blob, /Do NOT copy old coordinates/i);
    assert.match(blob, /148/);
    assert.match(blob, /70–80%|70-80%/);
    assert.match(blob, /PPT layout best practice|one idea per slide/i);
    assert.match(blob, /flow-node and flow-arrow on ONE horizontal row/i);
    assert.match(blob, /smaller supporting line|Timeline items stay inside/i);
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
    assert.match(blob, /9:16/);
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

  it('packs static overlapping blocks into non-overlapping absolute boxes', () => {
    const html =
      '<div class="kicker" style="position:absolute;top:40px">Kicker</div>' +
      '<div class="chip-row" style="position:static;top:340px"><span class="chip">A</span><span class="chip">B</span></div>' +
      '<h1 class="headline" style="position:absolute;top:80px">Title claim</h1>' +
      '<p class="sub" style="position:absolute;top:170px">One line</p>' +
      '<img class="asset-img hero-asset" src="./assets/x.svg" style="position:absolute;top:700px;width:100%" />';
    const stage = resolveNewHtmlStage({ size: '16:9' });
    const out = packPptLayoutHtml(html, stage);
    assert.match(out, /class="chip-row"[^>]*position:\s*absolute/);
    assert.doesNotMatch(out, /position:\s*static/);
    assert.match(out, /width:\s*148px/);
    assert.match(out, /height:\s*148px/);
    assert.equal(visibleTextFingerprint(html), visibleTextFingerprint(out));
    const boxes = [...out.matchAll(/<(?:div|h1|p|img)[^>]*style="([^"]*)"/g)].map((m) => {
      const style = m[1];
      const num = (key) => {
        const hit = style.match(new RegExp(`${key}:\\s*([\\d.]+)px`));
        return hit ? Number(hit[1]) : 0;
      };
      return { top: num('top'), height: num('height'), left: num('left'), width: num('width'), style };
    });
    const stacked = boxes.filter((b) => b.width > 200).sort((a, b) => a.top - b.top);
    for (let i = 1; i < stacked.length; i++) {
      assert.ok(
        stacked[i].top >= stacked[i - 1].top + stacked[i - 1].height - 0.5,
        `overlap at ${stacked[i - 1].top} and ${stacked[i].top}`,
      );
    }
    const last = stacked[stacked.length - 1];
    assert.ok(last.top + last.height <= stage.contentHeight + 1);
    assert.ok(last.top + last.height >= Math.round(stage.innerHeight * 0.7) - 1);
    assert.ok(last.top + last.height <= Math.round(stage.innerHeight * 0.8) + 24);
  });

  it('rebuilds a clipped flow grid so nested labels stay in separate rows', () => {
    const html =
      '<div class="kicker">臨走</div><h2 class="headline">多謝晒</h2>' +
      '<div class="flow-row" style="display:grid;grid-template-rows:84px 110px 64px;height:400px">' +
      '<div class="flow-node"><div class="flow-node">以前 · 黑面</div></div>' +
      '<div class="flow-arrow">→</div>' +
      '<div class="flow-node"><div class="flow-node">一句多謝晒</div></div>' +
      '<div class="card-row"><div class="card"><h3>老板娘</h3><p class="value">仍舊低頭數銀紙</p></div></div>' +
      '<div class="chip-row"><span class="chip">繞過旅客</span></div></div>';
    const stage = resolveNewHtmlStage({ size: '16:9' });
    const out = packPptLayoutHtml(html, stage);
    assert.match(out, /grid-template-rows:\s*minmax\(120px/);
    assert.doesNotMatch(out, /grid-template-rows:\s*84px 110px 64px/);
    assert.match(out, /以前 · 黑面/);
    assert.match(out, /仍舊低頭數銀紙/);
    const flow = out.match(/class="flow-row"[^>]*style="([^"]*)"/);
    assert.ok(flow);
    const height = Number((flow[1].match(/height:\s*([\d.]+)px/) || [])[1]);
    assert.ok(height >= 360, `flow-row height ${height}`);
  });

  it('strips stale layout styles from the New HTML prompt payload', () => {
    const html =
      '<div class="chip-row" style="position:static;top:340px;width:100%;font-size:41px">A</div>';
    const out = stripLayoutStylesForPrompt(html);
    assert.doesNotMatch(out, /position\s*:/i);
    assert.doesNotMatch(out, /top\s*:/i);
    assert.match(out, /chip-row/);
    assert.match(out, />A</);
    const messages = buildNewHtmlMessages({
      title: 'Demo',
      size: '16:9',
      scenes: { open: { html, tweens: [] } },
    });
    const blob = messages.map((m) => m.content).join('\n');
    assert.doesNotMatch(blob, /position:static;top:340px/);
    assert.match(blob, /chip-row/);
  });

  it('restores dropped img src from the original scene or scene.image', () => {
    const html = '<img class="asset-img hero-asset" alt="" />';
    const fromOrig = restoreMissingImgSrcs(
      html,
      '<img class="asset-img hero-asset" src="./assets/2b50.svg" alt="" />',
      'assets/other.svg',
    );
    assert.match(fromOrig, /src="\.\/assets\/2b50\.svg"/);
    const fromImage = restoreMissingImgSrcs(html, html, 'assets/2b50.svg');
    assert.match(fromImage, /src="\.\/assets\/2b50\.svg"/);
  });

  it('reinserts img tags that New HTML dropped', () => {
    const live =
      '<h1 class="headline">Keep</h1><img class="emoji hero-emoji" src="./assets/1f525.svg" alt="" />';
    const dropped = '<h1 class="headline">Keep</h1>';
    const out = restoreMissingImgElements(dropped, live);
    assert.match(out, /src="\.\/assets\/1f525\.svg"/);
    assert.match(out, /Keep/);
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

  it('adopt restores missing img src from scene.image and writes New HTML', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-adopt-src-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'video.json'),
        JSON.stringify({ title: 'T', lang: 'en', size: '16:9', theme: 'studio' }, null, 2),
      );
      fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHi\n');
      fs.mkdirSync(path.join(dir, 'assets'));
      fs.writeFileSync(path.join(dir, 'assets', '1f310.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const liveHtml =
        '<h1 class="headline">Keep claim</h1><img class="asset-img hero-asset" style="position:absolute;left:0;top:700px;width:100%">';
      const newHtml =
        '<h1 class="headline" style="position:absolute;left:0;top:80px;width:1600px;font-size:86px">Keep claim</h1>' +
        '<img src="./assets/1f310.svg" class="asset-img hero-asset" style="position:absolute;left:1620px;top:24px;width:148px;height:148px">';
      fs.writeFileSync(
        path.join(dir, 'scenes.json'),
        JSON.stringify(
          { open: { html: liveHtml, image: 'assets/1f310.svg', tweens: [] } },
          null,
          2,
        ) + '\n',
      );
      fs.writeFileSync(
        path.join(dir, 'new-html-scenes.json'),
        JSON.stringify({ open: { html: newHtml, image: 'assets/1f310.svg', tweens: [] } }, null, 2) +
          '\n',
      );
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'ready');
      const result = adoptNewHtmlIntoScenes(dir, { log: () => {} });
      assert.equal(result.ok, true);
      assert.equal(result.updated, 1);
      const next = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
      assert.match(next.open.html, /src="\.\/assets\/1f310\.svg"/);
      assert.match(next.open.html, /Keep claim/);
      assert.equal(visibleTextFingerprint(next.open.html), visibleTextFingerprint(liveHtml));
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'adopted');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adopt puts back dropped img tags from live Free-form HTML', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-adopt-drop-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'video.json'),
        JSON.stringify({ title: 'T', lang: 'en', size: '16:9', theme: 'studio' }, null, 2),
      );
      fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHi\n');
      fs.mkdirSync(path.join(dir, 'assets'));
      fs.writeFileSync(path.join(dir, 'assets', '1f525.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const liveHtml =
        '<div class="kicker">Later</div><img class="emoji hero-emoji" src="./assets/1f525.svg" alt="">' +
        '<h1 class="headline">Same客人再來</h1>';
      const newHtml =
        '<div class="kicker" style="position:absolute;left:0;top:0;width:1768px">Later</div>' +
        '<h1 class="headline" style="position:absolute;left:0;top:58px;width:1768px">Same客人再來</h1>';
      fs.writeFileSync(
        path.join(dir, 'scenes.json'),
        JSON.stringify({ open: { html: liveHtml, image: 'emoji:fire', tweens: [] } }, null, 2) + '\n',
      );
      fs.writeFileSync(
        path.join(dir, 'new-html-scenes.json'),
        JSON.stringify({ open: { html: newHtml, image: 'emoji:fire', tweens: [] } }, null, 2) + '\n',
      );
      const rec = reconcileNewHtmlAdoptScene(
        { html: liveHtml, image: 'emoji:fire' },
        { html: newHtml, image: 'emoji:fire' },
        resolveNewHtmlStage({ size: '16:9' }),
      );
      assert.match(rec.incomingHtml, /1f525\.svg/);
      const result = adoptNewHtmlIntoScenes(dir, { log: () => {} });
      assert.equal(result.ok, true);
      assert.equal(result.updated, 1);
      const next = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
      assert.match(next.open.html, /src="\.\/assets\/1f525\.svg"/);
      assert.equal(visibleTextFingerprint(next.open.html), visibleTextFingerprint(liveHtml));
      assert.equal(getNewHtmlAdoptStatus(dir).status, 'adopted');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adopt keeps original when New HTML text or img src drifts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-adopt-drift-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'video.json'),
        JSON.stringify({ title: 'T', lang: 'en', size: '16:9', theme: 'studio' }, null, 2),
      );
      fs.writeFileSync(path.join(dir, 'script.md'), '## open\nHi\n\n## close\nBye\n');
      fs.mkdirSync(path.join(dir, 'assets'));
      fs.writeFileSync(path.join(dir, 'assets', 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      fs.writeFileSync(path.join(dir, 'assets', 'b.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const scenes = {
        open: {
          html: '<h1 class="headline">Keep me</h1><img class="asset-img" src="./assets/a.svg" alt="">',
          tweens: [],
        },
        close: {
          html: '<h1 class="headline">Stay put</h1><img class="asset-img" src="./assets/a.svg" alt="">',
          tweens: [],
        },
      };
      fs.writeFileSync(path.join(dir, 'scenes.json'), JSON.stringify(scenes, null, 2) + '\n');
      fs.writeFileSync(
        path.join(dir, 'new-html-scenes.json'),
        JSON.stringify(
          {
            open: {
              html: '<h1 class="headline">Changed copy</h1><img class="asset-img" src="./assets/a.svg" alt="">',
              tweens: [],
            },
            close: {
              html: '<h1 class="headline">Stay put</h1><img class="asset-img" src="./assets/b.svg" alt="">',
              tweens: [],
            },
          },
          null,
          2,
        ) + '\n',
      );
      assert.throws(() => adoptNewHtmlIntoScenes(dir, { log: () => {} }), /nothing to adopt/);
      const next = JSON.parse(fs.readFileSync(path.join(dir, 'scenes.json'), 'utf8'));
      assert.equal(next.open.html, scenes.open.html);
      assert.equal(next.close.html, scenes.close.html);
    } finally {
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
