/**
 * Load project images for canvas drawing (local disk only).
 */
import fs from 'node:fs';
import { Image } from '@napi-rs/canvas';
import { ApexError } from './errors.js';
import { collectImageRefs, resolveAssetPath } from './assets.js';

const cache = new Map();

export function clearImageCache() {
  cache.clear();
}

/**
 * Load (and cache) a project-relative asset image synchronously.
 */
export function loadProjectImage(projectRoot, relative) {
  const { abs, relative: rel } = resolveAssetPath(projectRoot, relative);
  if (cache.has(abs)) return cache.get(abs);
  try {
    const buf = fs.readFileSync(abs);
    const img = new Image();
    img.src = buf;
    if (!img.width || !img.height) {
      throw new Error('decoded image has no dimensions');
    }
    cache.set(abs, img);
    return img;
  } catch (e) {
    throw new ApexError(`cannot load image "${rel}": ${e.message}`, {
      code: 'bad_asset',
      path: rel,
      rule: 'asset_unreadable',
    });
  }
}

/**
 * Cache lookup — loads on miss.
 */
export function getCachedProjectImage(projectRoot, relative) {
  return loadProjectImage(projectRoot, relative);
}

/**
 * Draw image with contain fit inside (x,y,w,h). Centers letterboxing.
 */
export function drawContainImage(ctx, img, x, y, w, h) {
  if (!img || w <= 0 || h <= 0) return;
  const iw = img.width || 1;
  const ih = img.height || 1;
  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

/**
 * Warm the cache for every image referenced by scenes.
 */
export function preloadProjectImages(projectRoot, scenes) {
  const refs = collectImageRefs(scenes);
  const seen = new Set();
  for (const ref of refs) {
    const key = String(ref.relative);
    if (seen.has(key)) continue;
    seen.add(key);
    loadProjectImage(projectRoot, ref.relative);
  }
  return { count: seen.size };
}
