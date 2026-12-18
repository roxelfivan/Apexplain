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
export const ASSET_MUSIC_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg']);
export const ASSET_MAX_BYTES = 10 * 1024 * 1024;
export const ASSET_MUSIC_MAX_BYTES = 40 * 1024 * 1024;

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
  // Preview injects Twemoji as ./assets/<hex>.svg from scene.image emoji:…
  // Layout Apply may bake that into html without copying the file into assets/.
  if (ext === '.svg') {
    const stem = path.basename(filename, '.svg');
    if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(stem)) {
      const localOk = fs.existsSync(abs) && fs.statSync(abs).isFile();
      if (!localOk) {
        try {
          const resolved = resolveTwemojiRef(`emoji:${stem.toLowerCase()}`);
          return {
            abs: resolved.abs,
            filename: `${resolved.key}.svg`,
            relative: `assets/${resolved.key}.svg`,
            kind: 'emoji',
          };
        } catch {
          /* fall through — missing project file below */
        }
      }
    }
  }
  return { abs, filename, relative: `assets/${filename}` };
}

/**
 * Copy Twemoji SVGs referenced as assets/<hex>.svg in free-form html into the
 * project assets/ folder (so Make/UI see a real file after Layout Apply).
 * @returns {number} files newly copied
 */
export function materializeTwemojiHtmlAssets(projectRoot, html) {
  const dir = ensureAssetsDir(projectRoot);
  let copied = 0;
  for (const rel of harvestAssetSrcsFromHtml(html)) {
    const file = path.basename(rel);
    const stem = path.basename(file, path.extname(file));
    if (!/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(stem)) continue;
    const key = stem.toLowerCase();
    const dest = path.join(dir, `${key}.svg`);
    if (fs.existsSync(dest) && fs.statSync(dest).isFile()) continue;
    try {
      const r = resolveTwemojiRef(`emoji:${key}`);
      fs.copyFileSync(r.abs, dest);
      copied += 1;
    } catch {
      /* skip unknown / unset Twemoji cache */
    }
  }
  return copied;
}

function listAssetFiles(projectRoot, exts) {
  const { assets } = projectPaths(projectRoot);
  if (!fs.existsSync(assets)) return [];
  return fs
    .readdirSync(assets)
    .filter((name) => {
      if (name.startsWith('.')) return false;
      const ext = path.extname(name).toLowerCase();
      if (!exts.has(ext)) return false;
      try {
        return fs.statSync(path.join(assets, name)).isFile();
      } catch {
        return false;
      }
    })
    .sort();
}

/** Image files only (photos for scenes). */
export function listAssets(projectRoot) {
  return listAssetFiles(projectRoot, ASSET_IMAGE_EXTS);
}

/** Audio files under assets/ for background music. */
export function listMusicAssets(projectRoot) {
  return listAssetFiles(projectRoot, ASSET_MUSIC_EXTS);
}

/**
 * Resolve music path under assets/ (audio extensions only).
 * @returns {{ abs: string, filename: string, relative: string }}
 */
export function resolveMusicPath(projectRoot, relative) {
  if (relative == null || typeof relative !== 'string' || !relative.trim()) {
    throw new ApexError(`music path must be a non-empty string`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'nonempty',
      hint: 'Use "assets/bed.mp3".',
    });
  }
  const rel = relative.trim().replace(/\\/g, '/');
  const m = REL_RE.exec(rel);
  if (!m) {
    throw new ApexError(`music must look like "assets/filename.ext"`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'asset_path',
      hint: `Use assets/name.ext — ${[...ASSET_MUSIC_EXTS].join(', ')}.`,
    });
  }
  const filename = m[1];
  if (filename === '.' || filename === '..' || filename.includes('\0')) {
    throw new ApexError(`invalid music filename`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'asset_path',
    });
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ASSET_MUSIC_EXTS.has(ext)) {
    throw new ApexError(`unsupported music type "${ext || '(none)'}"`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'asset_type',
      hint: `Use one of: ${[...ASSET_MUSIC_EXTS].join(', ')}.`,
    });
  }
  const { root, assets } = projectPaths(projectRoot);
  const abs = path.resolve(assets, filename);
  const assetsRoot = path.resolve(assets) + path.sep;
  if (!abs.startsWith(assetsRoot) && abs !== path.resolve(assets)) {
    throw new ApexError(`music path escapes assets/`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'asset_path',
    });
  }
  const projectAbs = path.resolve(root) + path.sep;
  if (!abs.startsWith(projectAbs)) {
    throw new ApexError(`music path escapes project`, {
      code: 'bad_asset',
      path: 'music',
      rule: 'asset_path',
    });
  }
  return { abs, filename, relative: `assets/${filename}` };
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

/** Collect every img/src value (order-preserving). */
export function harvestHtmlSrcs(html) {
  const out = [];
  const re = /\bsrc\s*=\s*(['"])([^'"]*)\1/gi;
  let m;
  const s = String(html || '');
  while ((m = re.exec(s))) {
    const src = String(m[2] || '').trim().replace(/\\/g, '/');
    if (!src) continue;
    out.push(src);
  }
  return out;
}

/** Harvest local `assets/…` / `./assets/…` paths from free-form scene html. */
export function harvestAssetSrcsFromHtml(html) {
  const out = [];
  for (const src of harvestHtmlSrcs(html)) {
    const rel = normalizeAssetSrc(src);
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

/** True when relative resolves to an on-disk project photo (not emoji). */
export function projectAssetExists(projectRoot, relative) {
  try {
    const r = resolveAssetPath(projectRoot, relative);
    if (r.kind === 'emoji') return true;
    return fs.existsSync(r.abs) && fs.statSync(r.abs).isFile();
  } catch {
    return false;
  }
}

/**
 * Map a missing/wrong-extension ref onto a real assets/ file by stem.
 * e.g. assets/images.png → assets/images.jpg when only .jpg exists.
 * @returns {string|null} corrected `assets/<file>` or null if no match
 */
export function remapToExistingAsset(projectRoot, relative) {
  const raw = String(relative || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (!raw || isEmojiImageRef(raw)) return null;
  if (projectAssetExists(projectRoot, raw.startsWith('assets/') ? raw : `assets/${path.basename(raw)}`)) {
    try {
      return resolveAssetPath(
        projectRoot,
        raw.startsWith('assets/') ? raw : `assets/${path.basename(raw)}`,
      ).relative;
    } catch {
      /* fall through */
    }
  }
  const want = path.basename(raw);
  const stem = path.basename(want, path.extname(want)).toLowerCase();
  if (!stem) return null;
  const files = listAssets(projectRoot);
  const exact = files.find((f) => f.toLowerCase() === want.toLowerCase());
  if (exact) return `assets/${exact}`;
  const byStem = files.filter(
    (f) => path.basename(f, path.extname(f)).toLowerCase() === stem,
  );
  if (!byStem.length) return null;
  // Prefer the uploaded extension order from listAssets (sorted); jpg before png alphabetically...
  // Prefer matching common photo types when LLM invented .png for a .jpg stem.
  const prefer = ['.jpg', '.jpeg', '.webp', '.png', '.svg'];
  byStem.sort(
    (a, b) =>
      prefer.indexOf(path.extname(a).toLowerCase()) - prefer.indexOf(path.extname(b).toLowerCase()) ||
      a.localeCompare(b),
  );
  return `assets/${byStem[0]}`;
}

function rewriteHtmlAssetFilename(html, fromFile, toFile) {
  if (!html || !fromFile || !toFile || fromFile === toFile) return html;
  const esc = String(fromFile).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(html).replace(
    new RegExp(`((?:\\./)?assets/)${esc}`, 'gi'),
    `$1${toFile}`,
  );
}

/**
 * Fix LLM-invented asset paths (wrong extension / casing) against files on disk.
 * @param {{ clearMissing?: boolean }} [opts] When true (default for assign), drop
 *   unmapped refs so empty slots can refill. Make/check uses clearMissing:false.
 * @returns {{ scenes: object, repairs: string[] }}
 */
export function repairAssetRefs(projectRoot, scenes, { clearMissing = true } = {}) {
  const next = structuredClone(scenes || {});
  const repairs = [];
  if (!projectRoot || !next || typeof next !== 'object') {
    return { scenes: next, repairs };
  }

  const fixRel = (rel, where) => {
    if (rel == null || rel === '') return rel;
    const s = String(rel).trim();
    if (!s || isEmojiImageRef(s)) return s;
    if (projectAssetExists(projectRoot, s)) {
      try {
        return resolveAssetPath(projectRoot, s).relative;
      } catch {
        return s;
      }
    }
    const mapped = remapToExistingAsset(projectRoot, s);
    if (mapped) {
      repairs.push(`${where}: ${s} → ${mapped}`);
      return mapped;
    }
    if (clearMissing) {
      repairs.push(`${where}: cleared missing ${s}`);
      return undefined;
    }
    return s;
  };

  for (const [id, scene] of Object.entries(next)) {
    if (!scene || typeof scene !== 'object') continue;
    if (scene.image != null) {
      const fixed = fixRel(scene.image, `${id}/image`);
      if (fixed === undefined) delete scene.image;
      else scene.image = fixed;
    }
    if (Array.isArray(scene.items)) {
      scene.items.forEach((it, i) => {
        if (!it || it.image == null) return;
        const fixed = fixRel(it.image, `${id}/items/${i}/image`);
        if (fixed === undefined) delete it.image;
        else it.image = fixed;
      });
    }
    for (const side of ['left', 'right']) {
      if (!scene[side] || scene[side].image == null) continue;
      const fixed = fixRel(scene[side].image, `${id}/${side}/image`);
      if (fixed === undefined) delete scene[side].image;
      else scene[side].image = fixed;
    }
    if (typeof scene.html === 'string' && scene.html.trim()) {
      let html = scene.html;
      for (const rel of harvestAssetSrcsFromHtml(html)) {
        if (projectAssetExists(projectRoot, rel)) continue;
        const mapped = remapToExistingAsset(projectRoot, rel);
        const fromFile = path.basename(rel);
        if (mapped) {
          const toFile = path.basename(mapped);
          html = rewriteHtmlAssetFilename(html, fromFile, toFile);
          repairs.push(`${id}/html: ${rel} → ${mapped}`);
        } else if (clearMissing) {
          // Drop broken img tags that point at missing files.
          const esc = fromFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          html = html.replace(
            new RegExp(`<img\\b[^>]*\\bsrc\\s*=\\s*(['"])(?:\\./)?assets/${esc}\\1[^>]*>`, 'gi'),
            '',
          );
          repairs.push(`${id}/html: removed missing ${rel}`);
        }
      }
      scene.html = html;
      // Keep free-form html in sync when we fixed the JSON image field.
      if (scene.image && String(scene.html || '').trim()) {
        const file = path.basename(String(scene.image));
        if (!harvestAssetSrcsFromHtml(scene.html).some((r) => path.basename(r) === file)) {
          scene.html = injectSceneImage(scene.html, scene.image);
        }
      }
    }
  }
  return { scenes: next, repairs };
}

/**
 * Ensure every referenced asset file exists on disk.
 * Auto-repairs wrong extensions (images.png → images.jpg) when a stem match exists.
 * @returns {{ ok: true, count: number, scenes: object, repairs: string[] }}
 */
export function checkProjectAssets(projectRoot, scenes) {
  // Remap wrong extensions; do not silently drop truly missing files.
  const { scenes: fixed, repairs } = repairAssetRefs(projectRoot, scenes, {
    clearMissing: false,
  });
  const refs = collectImageRefs(fixed);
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
    if (resolved.kind === 'emoji') continue;
    if (!fs.existsSync(resolved.abs) || !fs.statSync(resolved.abs).isFile()) {
      throw new ApexError(`missing asset file "${resolved.relative}"`, {
        code: 'bad_asset',
        path: ref.path,
        rule: 'asset_missing',
        hint: `Put the image at ${resolved.relative} under the project folder (UI Assets panel or copy the file).`,
      });
    }
  }
  return { ok: true, count: refs.length, scenes: fixed, repairs };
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
/** Slot is empty, or points at a missing/wrong-ext project file. */
export function slotNeedsProjectImage(projectRoot, scene, slot) {
  const img = getSlotImage(scene, slot);
  if (img == null || img === '') return true;
  if (isEmojiImageRef(String(img))) return false;
  return !projectAssetExists(projectRoot, img);
}

export function assignUnusedAssets(projectRoot, scenes, scriptSceneIds = null) {
  const repaired = repairAssetRefs(projectRoot, scenes);
  const files = listAssets(projectRoot);
  const next = repaired.scenes;
  const used = new Set(
    collectImageRefs(next)
      .map((r) => {
        try {
          const resolved = resolveAssetPath(projectRoot, r.relative);
          if (resolved.kind === 'emoji') return null;
          // Only count files that actually exist — invented .png must not block .jpg.
          if (!projectAssetExists(projectRoot, resolved.relative)) return null;
          return resolved.filename;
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
    const empty = slots.find((s) => slotNeedsProjectImage(projectRoot, scene, s));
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
      if (slotNeedsProjectImage(projectRoot, next[id], slot)) emptySlots.push(slot);
    }
  }

  let si = 0;
  for (const file of files) {
    if (used.has(file)) continue;
    while (
      si < emptySlots.length &&
      !slotNeedsProjectImage(projectRoot, next[emptySlots[si].sceneId], emptySlots[si])
    ) {
      si++;
    }
    if (si >= emptySlots.length) break;
    const slot = emptySlots[si++];
    const relative = `assets/${file}`;
    setSlotImage(next[slot.sceneId], slot, relative);
    used.add(file);
    assigned.push({ file, sceneId: slot.sceneId, slot, relative });
  }

  return { scenes: next, assigned, repairs: repaired.repairs };
}

function sanitizeFilenameWithExts(name, exts, kindLabel) {
  const base = path.basename(String(name || '')).replace(/[^\w.\-]+/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new ApexError('invalid upload filename', {
      code: 'bad_asset',
      path: 'filename',
      rule: 'asset_path',
    });
  }
  const ext = path.extname(base).toLowerCase();
  if (!exts.has(ext)) {
    throw new ApexError(`unsupported ${kindLabel} type "${ext || '(none)'}"`, {
      code: 'bad_asset',
      path: 'filename',
      rule: 'asset_type',
      hint: `Use one of: ${[...exts].join(', ')}.`,
    });
  }
  return base;
}

export function sanitizeUploadFilename(name) {
  return sanitizeFilenameWithExts(name, ASSET_IMAGE_EXTS, 'image');
}

export function sanitizeMusicUploadFilename(name) {
  return sanitizeFilenameWithExts(name, ASSET_MUSIC_EXTS, 'music');
}

function writeAssetBuffer(projectRoot, filename, buffer, { sanitize, maxBytes }) {
  const safe = sanitize(filename);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ApexError('empty upload body', {
      code: 'bad_asset',
      path: 'data',
      rule: 'nonempty',
    });
  }
  if (buffer.length > maxBytes) {
    throw new ApexError(`file too large (max ${maxBytes} bytes)`, {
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

export function writeAssetFile(projectRoot, filename, buffer) {
  return writeAssetBuffer(projectRoot, filename, buffer, {
    sanitize: sanitizeUploadFilename,
    maxBytes: ASSET_MAX_BYTES,
  });
}

export function writeMusicFile(projectRoot, filename, buffer) {
  return writeAssetBuffer(projectRoot, filename, buffer, {
    sanitize: sanitizeMusicUploadFilename,
    maxBytes: ASSET_MUSIC_MAX_BYTES,
  });
}

export function deleteAssetFile(projectRoot, filename) {
  const resolved = resolveAssetPath(projectRoot, `assets/${path.basename(filename)}`);
  if (fs.existsSync(resolved.abs)) fs.unlinkSync(resolved.abs);
  return { ok: true, filename: resolved.filename };
}

export function deleteMusicFile(projectRoot, filename) {
  const resolved = resolveMusicPath(projectRoot, `assets/${path.basename(filename)}`);
  if (fs.existsSync(resolved.abs)) fs.unlinkSync(resolved.abs);
  return { ok: true, filename: resolved.filename };
}
