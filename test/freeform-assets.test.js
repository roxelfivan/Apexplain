import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  assignUnusedAssets,
  collectImageRefs,
  harvestAssetSrcsFromHtml,
  normalizeAssetSrc,
} from '../src/assets.js';
import {
  injectSceneImage,
  wrapFreeformBody,
} from '../src/hyperframes/freeform.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sample = path.join(root, 'test', 'fixtures', 'images', 'sample.png');

function tempProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-ff-assets-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  return dir;
}

describe('harvestAssetSrcsFromHtml', () => {
  it('normalizes ./assets and assets srcs', () => {
    assert.equal(normalizeAssetSrc('./assets/photo.jpg'), 'assets/photo.jpg');
    assert.equal(normalizeAssetSrc('assets/photo.png'), 'assets/photo.png');
    assert.equal(normalizeAssetSrc('https://x.com/a.jpg'), null);
    const html =
      '<div><img class="asset-img" src="./assets/a.png" alt="" /><img src="assets/b.webp" /></div>';
    assert.deepEqual(harvestAssetSrcsFromHtml(html).sort(), [
      'assets/a.png',
      'assets/b.webp',
    ]);
  });

  it('collectImageRefs includes html-only assets', () => {
    const refs = collectImageRefs({
      open: {
        html: '<img class="asset-img" src="./assets/only.png" alt="" />',
        tweens: [],
      },
    });
    assert.ok(refs.some((r) => r.relative === 'assets/only.png' && r.path.includes('/html')));
  });
});

describe('injectSceneImage / wrapFreeformBody', () => {
  it('injects hero img when image set and html has none', () => {
    const html = '<div class="kicker">Hi</div><h1 class="headline">Claim</h1>';
    const out = injectSceneImage(html, 'assets/shot.jpg');
    assert.match(out, /class="kicker"/);
    assert.match(out, /class="asset-img hero-asset"/);
    assert.match(out, /src="\.\/assets\/shot\.jpg"/);
    assert.ok(out.indexOf('kicker') < out.indexOf('asset-img'));
  });

  it('does not double-inject when img already present', () => {
    const html = '<img class="asset-img" src="./assets/a.png" alt="" /><h1 class="headline">X</h1>';
    const out = injectSceneImage(html, 'assets/b.png');
    assert.equal(out, html);
  });

  it('wrapFreeformBody uses image for inject', () => {
    const body = wrapFreeformBody('<div class="kicker">K</div><p class="sub">S</p>', {
      sceneId: 'open',
      image: 'assets/hero.png',
    });
    assert.match(body, /hero\.png/);
  });
});

describe('assignUnusedAssets free-form', () => {
  it('fills free-form scene image and patches html', () => {
    const dir = tempProject();
    fs.copyFileSync(sample, path.join(dir, 'assets', 'open.png'));
    const scenes = {
      open: {
        title: 'Open',
        html: '<div class="kicker">Hermes</div><h1 class="headline">Hi</h1>',
        tweens: [{ sel: '.headline', sentence: 0, to: { autoAlpha: 1 } }],
      },
    };
    const { scenes: next, assigned } = assignUnusedAssets(dir, scenes, ['open']);
    assert.equal(assigned.length, 1);
    assert.equal(next.open.image, 'assets/open.png');
    assert.match(next.open.html, /open\.png/);
    assert.match(next.open.html, /asset-img/);
  });
});
