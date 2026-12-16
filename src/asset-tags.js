/**
 * Vision-tag project photos (MiniMax) and match them into scenes.json via LLM.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ASSET_MAX_BYTES,
  assignUnusedAssets,
  collectImageRefs,
  getSlotImage,
  listAssets,
  parseSlotKey,
  projectAssetExists,
  remapToExistingAsset,
  repairAssetRefs,
  resolveAssetPath,
  sceneImageSlots,
  setSlotImage,
  slotKey,
  slotNeedsProjectImage,
} from './assets.js';
import { isEmojiImageRef } from './twemoji.js';
import { completeChat, completeMinimaxVision, minimaxVisionReady } from './llm/complete.js';
import { loadLlmSettings } from './llm/config.js';
import { projectPaths } from './paths.js';

const VISION_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export function assetTagsPath(projectRoot) {
  return path.join(projectPaths(projectRoot).assets, '.tags.json');
}

export function loadAssetTags(projectRoot) {
  const file = assetTagsPath(projectRoot);
  if (!fs.existsSync(file)) return { version: 1, files: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const files = raw?.files && typeof raw.files === 'object' ? raw.files : {};
    return { version: 1, files };
  } catch {
    return { version: 1, files: {} };
  }
}

export function saveAssetTags(projectRoot, store) {
  ensureAssetsDirSilent(projectRoot);
  const file = assetTagsPath(projectRoot);
  const payload = {
    version: 1,
    files: store?.files && typeof store.files === 'object' ? store.files : {},
  };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n');
  return file;
}

function ensureAssetsDirSilent(projectRoot) {
  const { assets } = projectPaths(projectRoot);
  fs.mkdirSync(assets, { recursive: true });
}

function fileFingerprint(abs) {
  const st = fs.statSync(abs);
  return { mtimeMs: st.mtimeMs, size: st.size };
}

function cacheHit(entry, fp) {
  if (!entry || typeof entry !== 'object') return false;
  return Number(entry.mtimeMs) === fp.mtimeMs && Number(entry.size) === fp.size;
}

function tagsFromFilename(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem
    .replace(/[_\-]+/g, ' ')
    .split(/\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 1);
  return {
    description: parts.length ? parts.join(' ') : stem || filename,
    tags: parts.slice(0, 8),
  };
}

function parseTagJson(text) {
  let raw = String(text || '').trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
  const obj = JSON.parse(raw);
  const description = String(obj.description || obj.caption || obj.summary || '').trim();
  let tags = obj.tags;
  if (!Array.isArray(tags)) tags = [];
  tags = tags
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!description && !tags.length) {
    throw new Error('empty tag payload');
  }
  return { description: description || tags.join(', '), tags };
}

function toDataUrl(abs, ext) {
  const buf = fs.readFileSync(abs);
  if (buf.length > ASSET_MAX_BYTES) {
    throw new Error(`file too large (${buf.length} bytes)`);
  }
  const mime = MIME[ext] || 'application/octet-stream';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

/**
 * Tag each project photo with MiniMax vision (cached in assets/.tags.json).
 * Falls back to filename stems when vision is unavailable.
 * @returns {{ catalog: Array<{ relative: string, filename: string, description: string, tags: string[] }>, source: 'vision'|'filename'|'mixed', tagged: number, cached: number }}
 */
export async function tagProjectAssets(
  projectRoot,
  { completeVision, settings, log = () => {}, force = false } = {},
) {
  const files = listAssets(projectRoot);
  const { assets } = projectPaths(projectRoot);
  const store = loadAssetTags(projectRoot);
  const catalog = [];
  let tagged = 0;
  let cached = 0;
  let usedVision = false;
  let usedFilename = false;

  const canVision = Boolean(completeVision) || minimaxVisionReady(settings || loadLlmSettings());
  const vision =
    completeVision ||
    ((msgs, opts) => completeMinimaxVision(msgs, { ...opts, settings: settings || loadLlmSettings() }));

  for (const filename of files) {
    const abs = path.join(assets, filename);
    const relative = `assets/${filename}`;
    const ext = path.extname(filename).toLowerCase();
    let fp;
    try {
      fp = fileFingerprint(abs);
    } catch {
      continue;
    }

    const prev = store.files[filename];
    if (!force && cacheHit(prev, fp) && (prev.description || prev.tags?.length)) {
      catalog.push({
        relative,
        filename,
        description: String(prev.description || ''),
        tags: Array.isArray(prev.tags) ? prev.tags : [],
      });
      cached += 1;
      continue;
    }

    let description;
    let tags;
    if (canVision && VISION_EXTS.has(ext)) {
      try {
        const dataUrl = toDataUrl(abs, ext);
        log(`asset-tags: vision tagging ${filename}…`);
        const text = await vision(
          [
            {
              role: 'system',
              content:
                'You tag photos for an explainer video. Reply with ONLY JSON: ' +
                '{ "description": "one short sentence", "tags": ["word", ...] }. ' +
                'Keep description under 20 words; 3–8 topical tags. No markdown fences.',
            },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `Filename: ${filename}. Describe what this photo shows for matching it to a narration beat.`,
                },
                {
                  type: 'image_url',
                  image_url: { url: dataUrl, detail: 'low' },
                },
              ],
            },
          ],
          { log, maxTokens: 400 },
        );
        const parsed = parseTagJson(text);
        description = parsed.description;
        tags = parsed.tags;
        usedVision = true;
        tagged += 1;
      } catch (e) {
        log(`asset-tags: vision failed for ${filename} (${e.message}); using filename`);
        const fb = tagsFromFilename(filename);
        description = fb.description;
        tags = fb.tags;
        usedFilename = true;
      }
    } else {
      const fb = tagsFromFilename(filename);
      description = fb.description;
      tags = fb.tags;
      usedFilename = true;
      if (!canVision && VISION_EXTS.has(ext)) {
        // one-time style note — avoid spam by only logging on first filename fallback for vision files
      }
    }

    store.files[filename] = {
      mtimeMs: fp.mtimeMs,
      size: fp.size,
      description,
      tags,
      updatedAt: new Date().toISOString(),
    };
    catalog.push({ relative, filename, description, tags });
  }

  if (!canVision && files.some((f) => VISION_EXTS.has(path.extname(f).toLowerCase()))) {
    log('asset-tags: MiniMax API key missing — photo tags from filenames only (heuristic match later)');
  }

  saveAssetTags(projectRoot, store);
  const source = usedVision && usedFilename ? 'mixed' : usedVision ? 'vision' : 'filename';
  return { catalog, source, tagged, cached };
}

function summarizeScene(id, scene) {
  if (!scene || typeof scene !== 'object') return { id, layout: 'unknown', text: '' };
  const bits = [
    scene.title,
    scene.subtitle,
    scene.caption,
    scene.text,
    scene.value,
    scene.unit,
    ...(Array.isArray(scene.items) ? scene.items.map((it) => it?.text) : []),
    scene.left?.title,
    scene.left?.text,
    scene.right?.title,
    scene.right?.text,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  return {
    id,
    layout: String(scene.layout || ''),
    text: bits.slice(0, 8).join(' · ').slice(0, 240),
  };
}

function listEmptySlots(projectRoot, scenes, scriptIds) {
  const ids = scriptIds?.length ? scriptIds : Object.keys(scenes || {});
  const empty = [];
  for (const id of ids) {
    const scene = scenes?.[id];
    if (!scene) continue;
    for (const slot of sceneImageSlots(scene, id)) {
      if (slotNeedsProjectImage(projectRoot, scene, slot)) {
        empty.push({
          sceneId: id,
          slot: slotKey(slot),
          ...summarizeScene(id, scene),
        });
      }
    }
  }
  return empty;
}

function usedAssetFilenames(projectRoot, scenes) {
  const used = new Set();
  for (const ref of collectImageRefs(scenes)) {
    try {
      if (isEmojiImageRef(ref.relative)) continue;
      if (!projectAssetExists(projectRoot, ref.relative)) continue;
      const r = resolveAssetPath(projectRoot, ref.relative);
      if (r.kind !== 'emoji' && r.filename) used.add(r.filename);
    } catch {
      /* ignore bad refs */
    }
  }
  return used;
}

function parseAssignmentsJson(text) {
  let raw = String(text || '').trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
  const obj = JSON.parse(raw);
  const list = Array.isArray(obj.assignments) ? obj.assignments : Array.isArray(obj) ? obj : [];
  return list
    .map((a) => ({
      image: String(a.image || a.relative || '').trim(),
      sceneId: String(a.sceneId || a.scene || '').trim(),
      slot: String(a.slot || 'scene').trim() || 'scene',
    }))
    .filter((a) => a.image && a.sceneId);
}

/**
 * Apply validated LLM assignment rows onto a scenes clone.
 */
export function applyAssetAssignments(projectRoot, scenes, assignments) {
  const next = structuredClone(scenes);
  const assigned = [];
  const usedFiles = usedAssetFilenames(projectRoot, next);

  for (const row of assignments || []) {
    let relative = String(row.image || '').trim().replace(/\\/g, '/');
    if (!relative.startsWith('assets/')) {
      relative = `assets/${path.basename(relative)}`;
    }
    // LLM often swaps .png for .jpg — remap by stem before rejecting.
    if (!projectAssetExists(projectRoot, relative)) {
      const mapped = remapToExistingAsset(projectRoot, relative);
      if (mapped) relative = mapped;
    }
    let resolved;
    try {
      resolved = resolveAssetPath(projectRoot, relative);
    } catch {
      continue;
    }
    if (resolved.kind === 'emoji') continue;
    if (!fs.existsSync(resolved.abs)) continue;
    if (usedFiles.has(resolved.filename)) continue;

    const scene = next[row.sceneId];
    if (!scene) continue;
    const slot = parseSlotKey(row.slot, row.sceneId);
    if (!slot) continue;
    const validSlots = sceneImageSlots(scene, row.sceneId);
    const ok = validSlots.some(
      (s) =>
        s.kind === slot.kind &&
        (slot.kind !== 'item' || s.index === slot.index) &&
        (slot.kind !== 'side' || s.side === slot.side),
    );
    if (!ok) continue;
    if (!slotNeedsProjectImage(projectRoot, scene, slot)) continue;

    setSlotImage(scene, slot, resolved.relative);
    usedFiles.add(resolved.filename);
    assigned.push({
      file: resolved.filename,
      sceneId: row.sceneId,
      slot,
      relative: resolved.relative,
    });
  }

  return { scenes: next, assigned };
}

/**
 * Match unused tagged photos into empty scene slots via text LLM.
 * Falls back to assignUnusedAssets on failure / empty response.
 */
export async function assignAssetsWithLlm(
  projectRoot,
  scenes,
  {
    catalog = null,
    scriptIds = null,
    complete,
    settings,
    log = () => {},
  } = {},
) {
  const ids = scriptIds?.length ? scriptIds : Object.keys(scenes || {});
  let cat = catalog;
  if (!cat) {
    const tagged = await tagProjectAssets(projectRoot, { settings, log });
    cat = tagged.catalog;
  }
  const repaired = repairAssetRefs(projectRoot, scenes);
  let working = repaired.scenes;
  if (repaired.repairs.length) {
    log(
      `asset-match: repaired ${repaired.repairs.length} asset path(s) (wrong extension / missing → stem match)`,
    );
  }
  const used = usedAssetFilenames(projectRoot, working);
  const unused = (cat || []).filter((c) => !used.has(c.filename));
  const empty = listEmptySlots(projectRoot, working, ids);

  if (!unused.length || !empty.length) {
    return {
      scenes: working,
      assigned: [],
      source: repaired.repairs.length ? 'repair' : 'none',
      repairs: repaired.repairs,
    };
  }

  const run =
    complete || ((msgs, opts) => completeChat(msgs, { ...opts, settings: settings || loadLlmSettings() }));

  const payload = {
    assets: unused.map((c) => ({
      image: c.relative,
      description: c.description,
      tags: c.tags,
    })),
    emptySlots: empty.map((e) => ({
      sceneId: e.sceneId,
      slot: e.slot,
      layout: e.layout,
      text: e.text,
    })),
  };

  try {
    log(`asset-match: LLM matching ${unused.length} photo(s) → ${empty.length} empty slot(s)`);
    const text = await run(
      [
        {
          role: 'system',
          content:
            'You place user photos into explainer scene slots. Reply with ONLY JSON: ' +
            '{ "assignments": [{ "image":"assets/name.jpg", "sceneId":"id", "slot":"scene"|"item:0"|"side:left" }] }. ' +
            'Copy image paths EXACTLY from the assets list (same filename + extension — never invent .png for a .jpg). ' +
            'Use each image at most once. Only use listed emptySlots. Prefer topical match (description/tags ↔ slot text). ' +
            'Skip a photo rather than force a bad fit. No markdown fences.',
        },
        { role: 'user', content: JSON.stringify(payload, null, 2) },
      ],
      { log, maxTokens: 1200 },
    );
    const rows = parseAssignmentsJson(text);
    const applied = applyAssetAssignments(projectRoot, working, rows);
    if (applied.assigned.length) {
      return { ...applied, source: 'llm', repairs: repaired.repairs };
    }
    log('asset-match: LLM returned no valid assignments; using heuristic');
  } catch (e) {
    log(`asset-match: LLM failed (${e.message}); using heuristic`);
  }

  const heuristic = assignUnusedAssets(projectRoot, working, ids);
  return {
    ...heuristic,
    source: 'heuristic',
    repairs: [...(repaired.repairs || []), ...(heuristic.repairs || [])],
  };
}
