import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { createCanvas, Image } from '@napi-rs/canvas';
import {
  assignUnusedAssets,
  checkProjectAssets,
  ensureAssetsDir,
  listAssets,
  remapToExistingAsset,
  repairAssetRefs,
  resolveAssetPath,
  writeAssetFile,
} from '../src/assets.js';
import { clearImageCache, drawContainImage, loadProjectImage } from '../src/images.js';
import { validateScenes } from '../src/scenes.js';
import { checkLayout, renderSceneFrame } from '../src/engine.js';
import { ApexError } from '../src/errors.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-assets-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  return dir;
}

describe('phase0 canvas image', () => {
  it('loads fixture and draws with contain fit', () => {
    assert.ok(fs.existsSync(sample));
    const buf = fs.readFileSync(sample);
    const img = new Image();
    img.src = buf;
    assert.equal(img.width, 64);
    const canvas = createCanvas(128, 128);
    const ctx = canvas.getContext('2d');
    drawContainImage(ctx, img, 0, 0, 128, 128);
    assert.ok(canvas.toBuffer('image/png').length > 100);
  });
});

describe('resolveAssetPath', () => {
  it('accepts assets/foo.png under the project', () => {
    const dir = tempProject();
    const r = resolveAssetPath(dir, 'assets/foo.png');
    assert.equal(r.filename, 'foo.png');
    assert.equal(r.relative, 'assets/foo.png');
    assert.ok(r.abs.startsWith(path.join(dir, 'assets')));
  });

  it('rejects traversal and absolute paths', () => {
    const dir = tempProject();
    assert.throws(() => resolveAssetPath(dir, 'assets/../secret.png'), ApexError);
    assert.throws(() => resolveAssetPath(dir, '/tmp/x.png'), ApexError);
    assert.throws(() => resolveAssetPath(dir, 'images/x.png'), ApexError);
  });
});

describe('listAssets / writeAssetFile', () => {
  it('lists only image files', () => {
    const dir = tempProject();
    ensureAssetsDir(dir);
    fs.writeFileSync(path.join(dir, 'assets', 'a.png'), fs.readFileSync(sample));
    fs.writeFileSync(path.join(dir, 'assets', 'note.txt'), 'nope');
    assert.deepEqual(listAssets(dir), ['a.png']);
  });

  it('writes uploads under assets/', () => {
    const dir = tempProject();
    const out = writeAssetFile(dir, 'photo.JPG', fs.readFileSync(sample));
    assert.equal(out.relative, 'assets/photo.JPG');
    assert.ok(fs.existsSync(path.join(dir, 'assets', 'photo.JPG')));
  });
});

describe('scenes image field', () => {
  it('accepts valid image paths', () => {
    const scenes = validateScenes({
      intro: { layout: 'title', title: 'Hi', image: 'assets/sample.png' },
    });
    assert.equal(scenes.intro.image, 'assets/sample.png');
  });

  it('rejects bad image paths', () => {
    assert.throws(
      () =>
        validateScenes({
          intro: { layout: 'title', title: 'Hi', image: '../etc/passwd' },
        }),
      (e) => e instanceof ApexError && e.rule === 'asset_path',
    );
  });
});

describe('checkProjectAssets', () => {
  it('fails when file is missing', () => {
    const dir = tempProject();
    assert.throws(
      () => checkProjectAssets(dir, { intro: { layout: 'title', title: 'Hi', image: 'assets/nope.png' } }),
      (e) => e instanceof ApexError && e.rule === 'asset_missing',
    );
  });

  it('passes when file exists', () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'sample.png'));
    const r = checkProjectAssets(dir, {
      intro: { layout: 'title', title: 'Hi', image: 'assets/sample.png' },
    });
    assert.equal(r.count, 1);
  });

  it('accepts Twemoji hex.svg in html without a local assets copy', () => {
    const dir = tempProject();
    const r = checkProjectAssets(dir, {
      open: {
        html: '<img class="emoji hero-emoji" src="./assets/1f917.svg" alt="" />',
        image: 'emoji:smiling_face_with_open_hands',
        tweens: [],
      },
    });
    assert.ok(r.count >= 1);
  });
});

describe('loadProjectImage + render', () => {
  it('draws a title scene with a user image', () => {
    clearImageCache();
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'sample.png'));
    const layout = { layout: 'title', title: 'Photo', image: 'assets/sample.png' };
    const img = loadProjectImage(dir, 'assets/sample.png');
    assert.equal(img.width, 64);
    const frame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout,
      projectRoot: dir,
    });
    assert.ok(frame.png.length > 1000);
    assert.ok(frame.els.some((e) => e.kind === 'image'));
  });

  it('renders assets/ photo heroes larger and wider than emoji heroes', () => {
    clearImageCache();
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'sample.png'));
    const photoFrame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout: { layout: 'title', title: 'Photo', image: 'assets/sample.png' },
      projectRoot: dir,
    });
    const emojiFrame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout: { layout: 'title', title: 'Emoji', image: 'emoji:rocket' },
      projectRoot: dir,
    });
    const photo = photoFrame.els.find((e) => e.kind === 'image');
    const emoji = emojiFrame.els.find((e) => e.kind === 'image');
    // Twemoji may be missing in CI — skip emoji compare if not drawn.
    if (!emoji) {
      assert.ok(photo && photo.w > 200 && photo.h > 180);
      return;
    }
    assert.ok(photo.h > emoji.h, `photo h ${photo.h} should exceed emoji h ${emoji.h}`);
    assert.ok(photo.w > emoji.w, `photo w ${photo.w} should exceed emoji w ${emoji.w}`);
    assert.ok(photo.w / photo.h > 1.1, 'photo hero should be a wide frame');
  });

  it('shrinks title photo when copy is long and keeps image clear of text', () => {
    clearImageCache();
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'sample.png'));
    const shortFrame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout: { layout: 'title', title: 'Short', image: 'assets/sample.png' },
      projectRoot: dir,
    });
    const longTitle =
      'This is a deliberately long title that wraps across several lines so the photo budget must shrink';
    const longSub =
      'And a long subtitle that also wraps so remaining height for the hero image is clearly smaller than the short-title case.';
    const longFrame = renderSceneFrame({
      video: { size: '16:9', theme: 'studio' },
      sceneId: 'intro',
      layout: {
        layout: 'title',
        title: longTitle,
        subtitle: longSub,
        image: 'assets/sample.png',
      },
      projectRoot: dir,
    });
    const shortPhoto = shortFrame.els.find((e) => e.kind === 'image');
    const longPhoto = longFrame.els.find((e) => e.kind === 'image');
    assert.ok(shortPhoto && longPhoto);
    assert.ok(
      longPhoto.h < shortPhoto.h,
      `long copy photo h ${longPhoto.h} should be smaller than short ${shortPhoto.h}`,
    );
    checkLayout(longFrame.els, {
      safe: longFrame.safe,
      type: longFrame.type,
      sceneId: 'intro',
    });
  });

  it('renders split figure and bleed photo-first layouts', () => {
    clearImageCache();
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'sample.png'));
    for (const layout of [
      {
        layout: 'split',
        image: 'assets/sample.png',
        title: 'Split',
        text: 'Photo on the left',
      },
      {
        layout: 'figure',
        image: 'assets/sample.png',
        text: 'Claim under photo',
      },
      {
        layout: 'bleed',
        image: 'assets/sample.png',
        title: 'Bleed',
        subtitle: 'Overlay',
      },
    ]) {
      const frame = renderSceneFrame({
        video: { size: '16:9', theme: 'studio' },
        sceneId: 'shot',
        layout,
        projectRoot: dir,
      });
      const img = frame.els.find((e) => e.kind === 'image');
      assert.ok(img, `${layout.layout} should draw an image`);
      if (layout.layout === 'bleed') {
        assert.equal(img.x, 0);
        assert.equal(img.y, 0);
        assert.ok(img.overlapExempt);
        assert.ok(img.safeExempt);
      } else {
        checkLayout(frame.els, { safe: frame.safe, type: frame.type, sceneId: 'shot' });
      }
      // bleed exempts full-frame image from safe/overlap — still check text stays in safe area
      if (layout.layout === 'bleed') {
        const textish = frame.els.filter((e) => e.kind === 'title' || e.kind === 'subtitle');
        for (const t of textish) {
          assert.ok(t.x >= frame.safe.x - 1);
          assert.ok(t.y >= frame.safe.y - 1);
        }
      }
    }
  });
});

describe('assignUnusedAssets', () => {
  it('matches basename to scene id then fills empty slots', () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'intro.png'));
    fs.copyFileSync(sample, path.join(dir, 'assets', 'extra.png'));
    const scenes = {
      intro: { layout: 'title', title: 'A' },
      body: { layout: 'cards', items: [{ text: 'One' }, { text: 'Two' }] },
    };
    const { assigned, scenes: next } = assignUnusedAssets(dir, scenes, ['intro', 'body']);
    assert.equal(next.intro.image, 'assets/intro.png');
    assert.ok(assigned.length >= 2);
    assert.ok(next.body.items[0].image === 'assets/extra.png' || next.body.items[1].image === 'assets/extra.png');
  });

  it('remaps wrong extensions (images.png → images.jpg) and frees broken slots', () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'images.jpg'));
    fs.copyFileSync(sample, path.join(dir, 'assets', 'images-1.jpg'));
    const scenes = {
      open: {
        html: '<h1 class="headline">O</h1><img class="asset-img" src="./assets/images.png" alt="" />',
        image: 'assets/images.png',
        tweens: [],
      },
      cafe: { html: '<h1 class="headline">C</h1>', tweens: [] },
    };
    assert.equal(remapToExistingAsset(dir, 'assets/images.png'), 'assets/images.jpg');
    const { scenes: fixed, repairs } = repairAssetRefs(dir, scenes);
    assert.ok(repairs.length);
    assert.equal(fixed.open.image, 'assets/images.jpg');
    assert.match(fixed.open.html, /images\.jpg/);
    assert.ok(!/images\.png/.test(fixed.open.html));

    const check = checkProjectAssets(dir, scenes);
    assert.equal(check.scenes.open.image, 'assets/images.jpg');

    const { assigned, scenes: next } = assignUnusedAssets(dir, {
      open: { html: '<h1 class="headline">O</h1>', image: 'assets/images.png', tweens: [] },
      cafe: { html: '<h1 class="headline">C</h1>', tweens: [] },
    }, ['open', 'cafe']);
    assert.equal(next.open.image, 'assets/images.jpg');
    assert.ok(assigned.some((a) => a.sceneId === 'cafe') || next.cafe.image);
  });
});
