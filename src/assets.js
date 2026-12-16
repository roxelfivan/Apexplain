/**
 * Local project asset helpers (images under assets/ or Twemoji emoji: refs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { injectSceneImage } from './hyperframes/freeform.js';
import { projectPaths } from './paths.js';
import { isEmojiImageRef, resolveTwemojiRef } from './twemoji.js';

export const ASSET_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.svg']);
export const ASSET_MAX_BYTES = 10 * 1024 * 1024;

/** Relative path form: assets/<filename> */
const REL_RE = /^assets\/([^/]+)$/;

export function ensureAssetsDir(projectRoot) {
  const { assets } = projectPaths(projectRoot);
  fs.mkdirSync(assets, { recursive: true });
  return assets;
}

/**
 * Resolve scenes.json image field: assets/… or emoji:… / emoji/….
 * @returns {{ abs: string, filename?: string, relative: string, kind?: string }}
 */
export function resolveAssetPath(projectRoot, relative) {
  if (relative == null || typeof relative !== 'string' || !relative.trim()) {
    throw new ApexError(`image path must be a non-empty string`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'nonempty',
      hint: 'Use "assets/filename.jpg" or "emoji:rocket".',
    });
  }
  const rel = relative.trim().replace(/\\/g, '/');
  if (isEmojiImageRef(rel)) {
    const resolved = resolveTwemojiRef(rel);
    return {
      abs: resolved.abs,
      filename: `${resolved.key}.svg`,
      relative: resolved.relative,
      kind: 'emoji',
    };
  }
  const m = REL_RE.exec(rel);
  if (!m) {
    throw new ApexError(`image must look like "assets/filename.ext" or "emoji:shortcode"`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_path',
      hint: 'Project photo: assets/name.jpg — Twemoji: emoji:rocket or emoji:1f680 (run npm run setup:twemoji).',
    });
  }
  const filename = m[1];
  if (filename === '.' || filename === '..' || filename.includes('\0')) {
    throw new ApexError(`invalid asset filename`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_path',
    });
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ASSET_IMAGE_EXTS.has(ext)) {
    throw new ApexError(`unsupported image type "${ext || '(none)'}"`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_type',
      hint: `Use one of: ${[...ASSET_IMAGE_EXTS].join(', ')}.`,
    });
  }

  const { root, assets } = projectPaths(projectRoot);
  const abs = path.resolve(assets, filename);
  const assetsRoot = path.resolve(assets) + path.sep;
  if (!abs.startsWith(assetsRoot) && abs !== path.resolve(assets)) {
    throw new ApexError(`image path escapes assets/`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_path',
    });
  }
  // Extra guard vs project root
  const projectAbs = path.resolve(root) + path.sep;
  if (!abs.startsWith(projectAbs)) {
    throw new ApexError(`image path escapes project`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_path',
    });
  }
  return { abs, filename, relative: `assets/${filename}` };
}

export function listAssets(projectRoot) {
  const { assets } = projectPaths(projectRoot);
  if (!fs.existsSync(assets)) return [];
  return fs
    .readdirSync(assets)
    .filter((name) => {
      if (name.startsWith('.')) return false;
      const ext = path.extname(name).toLowerCase();
      if (!ASSET_IMAGE_EXTS.has(ext)) return false;
      try {
        return fs.statSync(path.join(assets, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

/**
 * Normalize an html img src to `assets/<filename>` when local, else null.
 */
export function normalizeAssetSrc(src) {
  if (src == null || typeof src !== 'string') return null;
  let s = src.trim().replace(/\\/g, '/');
  if (!s || s.startsWith('http') || s.startsWith('data:') || s.startsWith('emoji:')) {
    return null;
  }
  s = s.replace(/^\.\//, '').replace(/^\/+/, '');
  if (!/^assets\/[^/]+$/.test(s)) return null;
  const filename = s.slice('assets/'.length);
  if (!filename || filename === '.' || filename === '..' || filename.includes('\0')) {
    return null;
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ASSET_IMAGE_EXTS.has(ext)) return null;
  return `assets/${filename}`;
}

/** Harvest local `assets/…` / `./assets/…` paths from free-form scene html. */
export function harvestAssetSrcsFromHtml(html) {
  const out = [];
  const re = /\bsrc\s*=\s*(['"])(\.?\/?assets\/[^'"?#]+)\1/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const rel = normalizeAssetSrc(m[2]);
    if (rel) out.push(rel);
  }
  return [...new Set(out)];
}

/**
 * Walk a scenes map and collect { path, relative } for every "image" field
 * plus local asset srcs inside free-form `html`.
 */
export function collectImageRefs(scenes) {
  const refs = [];
  if (!scenes || typeof scenes !== 'object') return refs;

  const push = (obj, jsonPath) => {
    if (!obj || typeof obj !== 'object' || obj.image == null) return;
    refs.push({ path: `${jsonPath}/image`, relative: obj.image });
  };

  for (const [id, scene] of Object.entries(scenes)) {
    const base = `scenes.json/${id}`;
    push(scene, base);
    if (Array.isArray(scene.items)) {
      scene.items.forEach((it, i) => push(it, `${base}/items/${i}`));
    }
    push(scene.left, `${base}/left`);
    push(scene.right, `${base}/right`);
    if (typeof scene?.html === 'string' && scene.html.trim()) {
      for (const rel of harvestAssetSrcsFromHtml(scene.html)) {
        refs.push({ path: `${base}/html`, relative: rel });
      }
    }
  }
  return refs;
}

/**
 * Ensure every referenced asset file exists on disk.
 */
export function checkProjectAssets(projectRoot, scenes) {
  const refs = collectImageRefs(scenes);
  for (const ref of refs) {
    let resolved;
    try {
      resolved = resolveAssetPath(projectRoot, ref.relative);
    } catch (e) {
      if (e instanceof ApexError) {
        throw new ApexError(e.message, {
          code: e.code,
          path: ref.path,
          rule: e.rule,
          hint: e.hint,
        });
      }
      throw e;
    }
    if (!fs.existsSync(resolved.abs) || !fs.statSync(resolved.abs).isFile()) {
      throw new ApexError(`missing asset file "${resolved.relative}"`, {
        code: 'bad_asset',
        path: ref.path,
        rule: 'asset_missing',
        hint: `Put the image at ${resolved.relative} under the project folder (UI Assets panel or copy the file).`,
      });
    }
  }
  return { ok: true, count: refs.length };
}

export function sceneImageSlots(scene, sceneId) {
  const slots = [];
  if (!scene || typeof scene !== 'object') return slots;
  const base = sceneId;
  const freeform = Boolean(String(scene.html || '').trim());
  // Creative free-form: scene-level photo slot (Make injects into html if needed).
  if (freeform) {
    slots.push({ kind: 'scene', sceneId: base });
  }
  if (
    scene.layout === 'title' ||
    scene.layout === 'stat' ||
    scene.layout === 'quote' ||
    scene.layout === 'split' ||
    scene.layout === 'figure' ||
    scene.layout === 'bleed'
  ) {
    if (!slots.some((s) => s.kind === 'scene')) {
      slots.push({ kind: 'scene', sceneId: base });
    }
  }
  if (Array.isArray(scene.items)) {
    scene.items.forEach((_, i) => slots.push({ kind: 'item', sceneId: base, index: i }));
  }
  if (scene.layout === 'compare') {
    slots.push({ kind: 'side', sceneId: base, side: 'left' });
    slots.push({ kind: 'side', sceneId: base, side: 'right' });
  }
  // Chart / other layouts: allow a scene-level hero image slot.
  if (
    !slots.length &&
    (scene.layout === 'chart' || scene.title != null || scene.caption != null)
  ) {
    slots.push({ kind: 'scene', sceneId: base });
  }
  return slots;
}

export function getSlotImage(scene, slot) {
  if (slot.kind === 'scene') return scene.image;
  if (slot.kind === 'item') return scene.items?.[slot.index]?.image;
  if (slot.kind === 'side') return scene[slot.side]?.image;
  return undefined;
}

export function setSlotImage(scene, slot, relative) {
  if (slot.kind === 'scene') {
    scene.image = relative;
    // Authoring visibility: patch free-form html so Assets assign shows in the editor.
    // Make also injects at compile if html still has no <img>.
    if (String(scene.html || '').trim() && relative) {
      scene.html = injectSceneImage(scene.html, relative);
    }
    return;
  }
  if (slot.kind === 'item') {
    if (!scene.items?.[slot.index]) return;
    scene.items[slot.index].image = relative;
    return;
  }
  if (slot.kind === 'side' && scene[slot.side]) {
    scene[slot.side].image = relative;
  }
}

/** Serialize a slot for LLM prompts / assignment JSON. */
export function slotKey(slot) {
  if (!slot) return '';
  if (slot.kind === 'scene') return 'scene';
  if (slot.kind === 'item') return `item:${slot.index}`;
  if (slot.kind === 'side') return `side:${slot.side}`;
  return '';
}

export function parseSlotKey(key, sceneId) {
  const k = String(key || '').trim();
  if (k === 'scene' || k === '') return { kind: 'scene', sceneId };
  const item = /^item:(\d+)$/.exec(k);
  if (item) return { kind: 'item', sceneId, index: Number(item[1]) };
  const side = /^side:(left|right)$/.exec(k);
  if (side) return { kind: 'side', sceneId, side: side[1] };
  return null;
}

/**
 * Local heuristic: match basename to scene id, then fill empty slots in order.
 * Mutates a deep clone of scenes; returns { scenes, assigned }.
 */
export function assignUnusedAssets(projectRoot, scenes, scriptSceneIds = null) {
  const files = listAssets(projectRoot);
  const next = structuredClone(scenes);
  const used = new Set(
    collectImageRefs(next)
      .map((r) => {
        try {
          return resolveAssetPath(projectRoot, r.relative).filename;
        } catch {
          return null;
        }
      })
      .filter(Boolean),
  );

  const ids = scriptSceneIds?.length ? scriptSceneIds : Object.keys(next);
  const assigned = [];

  // Pass 1: basename (sans ext) === scene id → scene-level or first empty item/side
  for (const file of files) {
    if (used.has(file)) continue;
    const stem = path.basename(file, path.extname(file));
    if (!next[stem]) continue;
    const scene = next[stem];
    const slots = sceneImageSlots(scene, stem);
    const empty = slots.find((s) => !getSlotImage(scene, s));
    if (!empty) continue;
    const relative = `assets/${file}`;
    setSlotImage(scene, empty, relative);
    used.add(file);
    assigned.push({ file, sceneId: stem, slot: empty, relative });
  }

  // Pass 2: remaining files → remaining empty slots in script order
  const emptySlots = [];
  for (const id of ids) {
    if (!next[id]) continue;
    for (const slot of sceneImageSlots(next[id], id)) {
      if (!getSlotImage(next[id], slot)) emptySlots.push(slot);
    }
  }

  let si = 0;
  for (const file of files) {
    if (used.has(file)) continue;
    while (si < emptySlots.length && getSlotImage(next[emptySlots[si].sceneId], emptySlots[si])) si++;
    if (si >= emptySlots.length) break;
    const slot = emptySlots[si++];
    const relative = `assets/${file}`;
    setSlotImage(next[slot.sceneId], slot, relative);
    used.add(file);
    assigned.push({ file, sceneId: slot.sceneId, slot, relative });
  }

  return { scenes: next, assigned };
}

export function sanitizeUploadFilename(name) {
  const base = path.basename(String(name || '')).replace(/[^\w.\-]+/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new ApexError('invalid upload filename', {
      code: 'bad_asset',
      path: 'filename',
      rule: 'asset_path',
    });
  }
  const ext = path.extname(base).toLowerCase();
  if (!ASSET_IMAGE_EXTS.has(ext)) {
    throw new ApexError(`unsupported image type "${ext || '(none)'}"`, {
      code: 'bad_asset',
      path: 'filename',
      rule: 'asset_type',
      hint: `Use one of: ${[...ASSET_IMAGE_EXTS].join(', ')}.`,
    });
  }
  return base;
}

export function writeAssetFile(projectRoot, filename, buffer) {
  const safe = sanitizeUploadFilename(filename);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApexError('empty upload body', {
      code: 'bad_asset',
      path: 'data',
      rule: 'nonempty',
    });
  }
  if (buffer.length > ASSET_MAX_BYTES) {
    throw new ApexError(`file too large (max ${ASSET_MAX_BYTES} bytes)`, {
      code: 'bad_asset',
      path: 'data',
      rule: 'asset_size',
    });
  }
  const dir = ensureAssetsDir(projectRoot);
  const abs = path.join(dir, safe);
  fs.writeFileSync(abs, buffer);
  return { filename: safe, relative: `assets/${safe}`, bytes: buffer.length };
}

export function deleteAssetFile(projectRoot, filename) {
  const resolved = resolveAssetPath(projectRoot, `assets/${path.basename(filename)}`);
  if (fs.existsSync(resolved.abs)) fs.unlinkSync(resolved.abs);
  return { ok: true, filename: resolved.filename };
}
