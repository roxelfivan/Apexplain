/**
 * Validate scenes.json: HyperFrames visual beats (+ SoftIn layout alias).
 *
 * HyperFrames itself has no SoftIn "layout" enum — only HTML clips + GSAP.
 * Creative mode authors with `beat`; `layout` remains for SoftIn slides and
 * backward-compatible scenes.json.
 */
import { ApexError } from './errors.js';
import { hasClipart, CLIPART_NAMES } from './clipart.js';
import { validateMotion } from './motion.js';
import { emojiToKey } from './twemoji.js';

/** Project photo: assets/<file>.(jpg|png|webp|svg) */
const IMAGE_ASSET_RE = /^assets\/[^/]+\.(jpe?g|png|webp|svg)$/i;
/** Twemoji: emoji:rocket | emoji:1f680 | emoji/1f680.svg */
const IMAGE_EMOJI_RE = /^emoji:([a-z0-9_]+|[0-9a-f]+(?:-[0-9a-f]+)*)$/i;
const IMAGE_EMOJI_FILE_RE = /^emoji\/[0-9a-f]+(?:-[0-9a-f]+)*\.svg$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|svg)$/i;
const BARE_SLUG_RE = /^[a-z0-9_+-]+$/i;
/** Likely a single emoji / ZWJ sequence (not plain ASCII). */
const UNICODE_EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji}\uFE0F)(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji}\uFE0F))*$/u;

/**
 * Coerce common Autogenerate / hand-edit image shapes into valid refs.
 * @returns {string|null} normalized ref, or null if unrecoverable
 */
export function coerceImageRef(value) {
  if (value == null) return null;
  let rel = String(value)
    .trim()
    .replace(/\\/g, '/');
  if (!rel) return null;

  // `:rocket:` → rocket
  const colonWrapped = rel.match(/^:([a-z0-9_+-]+):$/i);
  if (colonWrapped) rel = colonWrapped[1];

  // twemoji: / image: → emoji:
  if (/^(twemoji|image):/i.test(rel)) {
    rel = `emoji:${rel.slice(rel.indexOf(':') + 1)}`;
  }

  // emoji:face-with-tears → underscores (keep hex codes with hyphens)
  if (/^emoji:/i.test(rel)) {
    const body = rel.slice(6);
    if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(body)) {
      rel = `emoji:${body.toLowerCase()}`;
    } else {
      rel = `emoji:${body.toLowerCase().replace(/-/g, '_')}`;
    }
  } else if (/^emoji\/[0-9a-f]+(?:-[0-9a-f]+)*\.svg$/i.test(rel)) {
    rel = rel.toLowerCase();
  } else if (IMAGE_ASSET_RE.test(rel)) {
    // already valid asset path
  } else if (IMAGE_EXT_RE.test(rel) && !rel.includes('/')) {
    // photo.jpg → assets/photo.jpg
    rel = `assets/${rel}`;
  } else if (BARE_SLUG_RE.test(rel) && !/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(rel)) {
    // bare shortcode (not a lone hex key without emoji: prefix)
    rel = `emoji:${rel.toLowerCase().replace(/-/g, '_')}`;
  } else if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(rel)) {
    rel = `emoji:${rel.toLowerCase()}`;
  } else if (UNICODE_EMOJI_RE.test(rel)) {
    const key = emojiToKey(rel);
    if (key) rel = `emoji:${key}`;
  }

  if (IMAGE_EMOJI_RE.test(rel) || IMAGE_EMOJI_FILE_RE.test(rel)) {
    return rel.toLowerCase().startsWith('emoji:')
      ? `emoji:${rel.slice(6).toLowerCase()}`
      : rel.toLowerCase();
  }
  if (IMAGE_ASSET_RE.test(rel)) return rel;
  return null;
}

export function isValidImageRef(value) {
  return coerceImageRef(value) != null;
}

/** SoftIn / slides template kinds (kept for SoftIn mode + legacy scenes). */
export const LAYOUTS = new Set([
  'title',
  'cards',
  'steps',
  'compare',
  'flow',
  'stat',
  'chart',
  'timeline',
  'quote',
  'funnel',
  'split',
  'figure',
  'bleed',
]);

/**
 * HyperFrames Creative visual-beat patterns (film composition, not SoftIn layouts).
 * Authors should prefer `beat` in scenes.json for Creative projects.
 */
export const BEATS = new Set([
  'hook', // kicker + headline + optional hero (was title/bleed/split/figure)
  'stack', // vertical claim cards (was steps/cards/timeline)
  'flow', // horizontal process
  'compare', // two panels
  'punch', // big number (was stat)
  'bars', // chart
  'takeaway', // closing line (was quote)
  'funnel', // narrowing stages
]);

/** SoftIn layout → HyperFrames beat (Creative compile). */
export const LAYOUT_TO_BEAT = Object.freeze({
  title: 'hook',
  bleed: 'hook',
  split: 'hook',
  figure: 'hook',
  steps: 'stack',
  cards: 'stack',
  timeline: 'stack',
  flow: 'flow',
  compare: 'compare',
  stat: 'punch',
  chart: 'bars',
  quote: 'takeaway',
  funnel: 'funnel',
});

/** HyperFrames beat → SoftIn layout (slides / legacy validators). */
export const BEAT_TO_LAYOUT = Object.freeze({
  hook: 'title',
  stack: 'steps',
  flow: 'flow',
  compare: 'compare',
  punch: 'stat',
  bars: 'chart',
  takeaway: 'quote',
  funnel: 'funnel',
});

export const CHART_KINDS = new Set(['bar', 'line', 'pie']);

/** Resolve HyperFrames beat from scene (prefer `beat`, else map SoftIn `layout`). */
export function resolveSceneBeat(scene) {
  const beat = String(scene?.beat || '')
    .trim()
    .toLowerCase();
  if (BEATS.has(beat)) return beat;
  const layout = String(scene?.layout || '')
    .trim()
    .toLowerCase();
  return LAYOUT_TO_BEAT[layout] || 'hook';
}

/** Resolve SoftIn layout alias (prefer `layout`, else map from `beat`). */
export function resolveSceneLayout(scene) {
  const layout = String(scene?.layout || '')
    .trim()
    .toLowerCase();
  if (LAYOUTS.has(layout)) return layout;
  const beat = String(scene?.beat || '')
    .trim()
    .toLowerCase();
  return BEAT_TO_LAYOUT[beat] || 'title';
}

/**
 * Fill both `beat` and `layout` so Creative and SoftIn paths share one scene object.
 * Mutates and returns `scene`.
 */
export function normalizeSceneBeatFields(scene) {
  if (!scene || typeof scene !== 'object') return scene;
  const beat = resolveSceneBeat(scene);
  const layout = resolveSceneLayout(scene);
  scene.beat = beat;
  scene.layout = layout;
  return scene;
}

function fail(path, rule, message, hint = null) {
  throw new ApexError(message, {
    code: 'bad_scenes',
    path,
    rule,
    hint,
  });
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function requireString(obj, key, path, { optional = false, allowEmpty = false } = {}) {
  if (obj[key] === undefined || obj[key] === null) {
    if (optional) return;
    fail(`${path}/${key}`, 'required', `missing "${key}"`, `Add a string "${key}" field.`);
  }
  if (typeof obj[key] !== 'string') {
    fail(`${path}/${key}`, 'type', `"${key}" must be a string`);
  }
  if (!allowEmpty && !obj[key].trim()) {
    fail(`${path}/${key}`, 'nonempty', `"${key}" must not be empty`);
  }
}

function optionalString(obj, key, path) {
  if (obj[key] === undefined || obj[key] === null) return;
  requireString(obj, key, path, { allowEmpty: false });
}

function optionalClipart(obj, path) {
  if (obj.clipart === undefined || obj.clipart === null) return;
  requireString(obj, 'clipart', path);
  if (!hasClipart(obj.clipart)) {
    fail(
      `${path}/clipart`,
      'clipart',
      `unknown clipart "${obj.clipart}"`,
      `Use one of: ${CLIPART_NAMES.join(', ')}.`,
    );
  }
}

function optionalImage(obj, path) {
  if (obj.image === undefined || obj.image === null) return;
  requireString(obj, 'image', path);
  const coerced = coerceImageRef(obj.image);
  if (!coerced) {
    fail(
      `${path}/image`,
      'asset_path',
      `image must be "assets/name.jpg" or "emoji:rocket" / "emoji:1f680"`,
      'User photos go in assets/. Twemoji shortcodes need npm run setup:twemoji.',
    );
  }
  obj.image = coerced;
}

function requireImage(obj, path) {
  if (obj.image === undefined || obj.image === null) {
    fail(
      `${path}/image`,
      'required',
      `missing "image"`,
      'Photo-first layouts need "image":"assets/name.jpg" (or emoji:… as a fallback).',
    );
  }
  optionalImage(obj, path);
}

function validateCueFields(scene, path, { hasItems }) {
  if (scene.cue !== undefined && scene.cue !== null) {
    if (scene.cue !== 'sentence') {
      fail(`${path}/cue`, 'enum', `cue must be "sentence" when set`, 'Use "sentence" or omit cue.');
    }
    if (!hasItems) {
      fail(
        `${path}/cue`,
        'cue_needs_items',
        `cue is only valid on steps/cards/flow/chart/compare/timeline/funnel`,
      );
    }
  }
}

function validateCueTarget(obj, path) {
  if (obj.at !== undefined && obj.at !== null) {
    if (!Number.isInteger(obj.at) || obj.at < 0) {
      fail(`${path}/at`, 'sentence_index', `"at" must be a non-negative integer (sentence index)`);
    }
  }
  if (obj.marker !== undefined && obj.marker !== null) {
    if (typeof obj.marker !== 'string' || !/^[A-Za-z0-9_-]+$/.test(obj.marker)) {
      fail(`${path}/marker`, 'marker', `"marker" must look like a [#name] id (letters, digits, -, _)`);
    }
  }
  if (obj.at != null && obj.marker != null) {
    fail(path, 'cue_xor', `cannot set both "at" and "marker"`);
  }
}

function validateItem(item, path, index) {
  const ip = `${path}/items/${index}`;
  if (!isPlainObject(item)) fail(ip, 'type', `items[${index}] must be an object`);
  requireString(item, 'text', ip);
  optionalString(item, 'icon', ip);
  optionalClipart(item, ip);
  optionalImage(item, ip);
  validateCueTarget(item, ip);
}

function validateItems(scene, path, { min = 1 } = {}) {
  if (!Array.isArray(scene.items)) {
    fail(`${path}/items`, 'required', `missing "items" array`);
  }
  if (scene.items.length < min) {
    fail(`${path}/items`, 'min_items', `"items" needs at least ${min} entr${min === 1 ? 'y' : 'ies'}`);
  }
  scene.items.forEach((it, i) => validateItem(it, path, i));
}

function validateSide(side, path) {
  if (!isPlainObject(side)) fail(path, 'type', `must be an object with "text"`);
  requireString(side, 'text', path);
  optionalString(side, 'title', path);
  optionalString(side, 'icon', path);
  optionalClipart(side, path);
  optionalImage(side, path);
  validateCueTarget(side, path);
}

function validateSeriesPoint(point, path, index) {
  const sp = `${path}/series/${index}`;
  if (!isPlainObject(point)) fail(sp, 'type', `series[${index}] must be an object`);
  requireString(point, 'label', sp);
  if (typeof point.value !== 'number' || !Number.isFinite(point.value)) {
    fail(`${sp}/value`, 'type', `"value" must be a finite number`);
  }
  validateCueTarget(point, sp);
}

function validateChart(scene, path) {
  requireString(scene, 'kind', path);
  if (!CHART_KINDS.has(scene.kind)) {
    fail(
      `${path}/kind`,
      'enum',
      `kind must be one of: ${[...CHART_KINDS].join(', ')}`,
      'Pick bar, line, or pie.',
    );
  }
  optionalString(scene, 'title', path);
  if (!Array.isArray(scene.series)) {
    fail(`${path}/series`, 'required', `chart layout needs a "series" array`);
  }
  if (scene.series.length < 2 || scene.series.length > 8) {
    fail(`${path}/series`, 'series_len', `"series" needs 2–8 points`);
  }
  scene.series.forEach((p, i) => validateSeriesPoint(p, path, i));
  if (scene.highlight !== undefined && scene.highlight !== null) {
    if (!Number.isInteger(scene.highlight) || scene.highlight < 0 || scene.highlight >= scene.series.length) {
      fail(`${path}/highlight`, 'highlight', `"highlight" must be a series index`);
    }
  }
  if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `chart layout has no "items"`);
  validateCueFields(scene, path, { hasItems: true });
}

function validateStat(scene, path) {
  requireString(scene, 'value', path);
  optionalString(scene, 'unit', path);
  optionalString(scene, 'caption', path);
  optionalClipart(scene, path);
  optionalImage(scene, path);
  if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `stat layout has no "items"`);
  validateCueFields(scene, path, { hasItems: false });
}

function validateFreeformTweens(scene, path) {
  if (scene.tweens === undefined || scene.tweens === null) return;
  if (!Array.isArray(scene.tweens)) {
    fail(`${path}/tweens`, 'type', `"tweens" must be an array of declarative GSAP tweens`);
  }
  if (scene.tweens.length > 40) {
    fail(`${path}/tweens`, 'max', `"tweens" may have at most 40 entries`);
  }
  scene.tweens.forEach((t, i) => {
    const p = `${path}/tweens/${i}`;
    if (!isPlainObject(t)) fail(p, 'type', `tween must be an object`);
    const sel = String(t.sel || t.selector || '').trim();
    if (!sel) fail(`${p}/sel`, 'required', `tween needs "sel" (CSS selector inside the scene)`);
    if (!t.from && !t.to) {
      fail(p, 'required', `tween needs "from" and/or "to" transform/opacity props`);
    }
  });
}

function validateScene(id, scene) {
  const path = `scenes.json/${id}`;
  if (!isPlainObject(scene)) fail(path, 'type', `scene "${id}" must be an object`);

  const hasHtml = scene.html != null && String(scene.html).trim() !== '';
  const hasBeat = scene.beat != null && String(scene.beat).trim() !== '';
  const hasLayout = scene.layout != null && String(scene.layout).trim() !== '';

  // Free-form HyperFrames: html (+ optional tweens). SoftIn/beat templates remain as fallback.
  if (hasHtml) {
    if (typeof scene.html !== 'string') {
      fail(`${path}/html`, 'type', `"html" must be a string (scene-inner markup)`);
    }
    if (scene.html.length > 80_000) {
      fail(`${path}/html`, 'max', `"html" is too large (max 80k chars)`);
    }
    optionalString(scene, 'title', path);
    optionalString(scene, 'kicker', path);
    validateFreeformTweens(scene, path);
    if (scene.motion !== undefined) {
      validateMotion(scene.motion, `${path}/motion`);
    }
    if (hasBeat || hasLayout) {
      if (hasBeat) {
        const beat = String(scene.beat).trim().toLowerCase();
        if (!BEATS.has(beat)) {
          fail(`${path}/beat`, 'enum', `beat must be one of: ${[...BEATS].join(', ')}`);
        }
        scene.beat = beat;
      }
      if (hasLayout) {
        const layout = String(scene.layout).trim().toLowerCase();
        if (!LAYOUTS.has(layout)) {
          fail(`${path}/layout`, 'enum', `layout must be one of: ${[...LAYOUTS].join(', ')}`);
        }
        scene.layout = layout;
      }
      if (hasBeat || hasLayout) normalizeSceneBeatFields(scene);
    }
    // Timing locks live on tweens[].sentence — SoftIn cue is optional noise; drop invalid.
    if (scene.cue != null && scene.cue !== 'sentence') delete scene.cue;
    return;
  }

  if (!hasBeat && !hasLayout) {
    fail(
      path,
      'required',
      `scene "${id}" needs "html" (free-form HyperFrames), "beat", or "layout"`,
      `Prefer "html" + "tweens" for Creative. SoftIn "layout" only when slides checkbox is on.`,
    );
  }
  if (hasBeat) {
    const beat = String(scene.beat).trim().toLowerCase();
    if (!BEATS.has(beat)) {
      fail(
        `${path}/beat`,
        'enum',
        `beat must be one of: ${[...BEATS].join(', ')}`,
        'HyperFrames Creative uses beats (hook, stack, flow…), not SoftIn layouts.',
      );
    }
    scene.beat = beat;
  }
  if (hasLayout) {
    const layout = String(scene.layout).trim().toLowerCase();
    if (!LAYOUTS.has(layout)) {
      fail(
        `${path}/layout`,
        'enum',
        `layout must be one of: ${[...LAYOUTS].join(', ')}`,
        'Pick title, cards, steps, compare, flow, stat, chart, timeline, quote, funnel, split, figure, or bleed.',
      );
    }
    scene.layout = layout;
  }
  normalizeSceneBeatFields(scene);

  if (scene.motion !== undefined) {
    validateMotion(scene.motion, `${path}/motion`);
  }

  switch (scene.layout) {
    case 'title':
      requireString(scene, 'title', path);
      optionalString(scene, 'subtitle', path);
      optionalClipart(scene, path);
      optionalImage(scene, path);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `title layout has no "items"`);
      validateCueFields(scene, path, { hasItems: false });
      break;
    case 'split':
      requireImage(scene, path);
      optionalString(scene, 'title', path);
      requireString(scene, 'text', path);
      optionalClipart(scene, path);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `split layout has no "items"`);
      validateCueFields(scene, path, { hasItems: false });
      break;
    case 'figure':
      requireImage(scene, path);
      optionalString(scene, 'title', path);
      requireString(scene, 'text', path);
      optionalClipart(scene, path);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `figure layout has no "items"`);
      validateCueFields(scene, path, { hasItems: false });
      break;
    case 'bleed':
      requireImage(scene, path);
      requireString(scene, 'title', path);
      optionalString(scene, 'subtitle', path);
      optionalClipart(scene, path);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `bleed layout has no "items"`);
      validateCueFields(scene, path, { hasItems: false });
      break;
    case 'cards':
    case 'steps':
    case 'flow':
    case 'timeline':
    case 'funnel':
      validateItems(scene, path, { min: scene.layout === 'funnel' ? 2 : 1 });
      validateCueFields(scene, path, { hasItems: true });
      break;
    case 'compare':
      if (!scene.left) fail(`${path}/left`, 'required', `compare layout needs "left"`);
      if (!scene.right) fail(`${path}/right`, 'required', `compare layout needs "right"`);
      validateSide(scene.left, `${path}/left`);
      validateSide(scene.right, `${path}/right`);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `compare layout has no "items"`);
      // cue:"sentence" reveals left then right
      validateCueFields(scene, path, { hasItems: true });
      break;
    case 'stat':
      validateStat(scene, path);
      break;
    case 'chart':
      validateChart(scene, path);
      break;
    case 'quote':
      requireString(scene, 'text', path);
      optionalString(scene, 'attrib', path);
      optionalClipart(scene, path);
      optionalImage(scene, path);
      if (scene.items !== undefined) fail(`${path}/items`, 'unexpected', `quote layout has no "items"`);
      validateCueFields(scene, path, { hasItems: false });
      break;
    default:
      break;
  }
}

/**
 * Parse + validate scenes.json object. Returns normalized scenes map.
 */
export function validateScenes(raw) {
  if (!isPlainObject(raw)) {
    fail('scenes.json', 'object', 'scenes.json must be an object of scene id → beat (or layout)');
  }
  const ids = Object.keys(raw);
  if (!ids.length) fail('scenes.json', 'scenes', 'scenes.json has no scenes');

  for (const id of ids) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) {
      fail(`scenes.json/${id}`, 'scene_id', `scene id "${id}" may only use letters, digits, "-" and "_"`);
    }
    validateScene(id, raw[id]);
  }
  return raw;
}

export function cueTargets(layout) {
  if (!layout) return [];
  if (Array.isArray(layout.items)) return layout.items;
  if (layout.layout === 'chart' && Array.isArray(layout.series)) return layout.series;
  if (layout.layout === 'compare' && (layout.cue === 'sentence' || layout.left?.marker || layout.right?.marker || layout.left?.at != null || layout.right?.at != null)) {
    return [layout.left, layout.right].filter(Boolean);
  }
  return [];
}

/**
 * Make scenes.json keys match script ## ids.
 * Prefer exact id hits; if counts match, remap 1:1 by order (fixes intro→open drift).
 */
export function alignScenesToScriptIds(scenes, scriptIds) {
  if (!scenes || typeof scenes !== 'object' || Array.isArray(scenes)) return scenes;
  const scriptList = (scriptIds || []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!scriptList.length) return scenes;
  const sceneList = Object.keys(scenes);
  const exact = {};
  let hits = 0;
  for (const id of scriptList) {
    if (scenes[id]) {
      exact[id] = scenes[id];
      hits += 1;
    }
  }
  if (hits === scriptList.length && hits === sceneList.length) return exact;
  if (scriptList.length === sceneList.length) {
    const out = {};
    for (let i = 0; i < scriptList.length; i++) out[scriptList[i]] = scenes[sceneList[i]];
    return out;
  }
  // Unequal counts: keep exact hits, then fill remaining script ids from unused scene values.
  const usedVals = new Set(Object.keys(exact).map((k) => exact[k]));
  const unused = sceneList.map((k) => scenes[k]).filter((v) => !usedVals.has(v));
  let ui = 0;
  const out = { ...exact };
  for (const id of scriptList) {
    if (out[id]) continue;
    out[id] = unused[ui++] || unused[unused.length - 1] || scenes[sceneList[0]];
  }
  return out;
}

/** Minimal placeholder when script has more ## scenes than scenes.json entries. */
function stubSceneForId(id) {
  return {
    html: `<h1 class="headline">${id}</h1>`,
    tweens: [],
  };
}

/**
 * Ensure every script ## id has a scenes.json entry (remap by order when needed).
 * @returns {{ scenes: object, repaired: boolean, repairs: string[] }}
 */
export function ensureScenesMatchScript(script, scenes) {
  const scriptList = (script?.scenes || []).map((s) => s.id).filter(Boolean);
  const before = Object.keys(scenes || {});
  const aligned = alignScenesToScriptIds(scenes, scriptList) || {};
  const repairs = [];
  if (before.join('\0') !== Object.keys(aligned).join('\0')) {
    repairs.push(
      `aligned scenes.json keys to script ## ids (${before.join(', ') || '∅'} → ${scriptList.join(', ')})`,
    );
  }
  // Force-fill any still-missing ids; drop orphans not in script.
  const values = Object.values(aligned);
  const next = {};
  let filled = 0;
  for (let i = 0; i < scriptList.length; i++) {
    const id = scriptList[i];
    if (aligned[id]) {
      next[id] = aligned[id];
    } else {
      next[id] = values[i] || values[values.length - 1] || stubSceneForId(id);
      filled += 1;
    }
  }
  if (filled) repairs.push(`filled ${filled} missing scene(s) from neighbors/stubs`);
  return { scenes: next, repaired: repairs.length > 0, repairs };
}

/**
 * Cross-check script scene ids against scenes.json keys and cue markers.
 */
export function crossCheck(script, scenes) {
  const scriptIds = script.scenes.map((s) => s.id);
  const sceneIds = Object.keys(scenes);

  for (const id of scriptIds) {
    if (!scenes[id]) {
      fail(
        `scenes.json/${id}`,
        'missing_scene',
        `script has scene "${id}" but scenes.json does not`,
        `Add a "${id}" entry to scenes.json, or rename the ## heading.`,
      );
    }
  }
  for (const id of sceneIds) {
    if (!scriptIds.includes(id)) {
      fail(
        `scenes.json/${id}`,
        'orphan_scene',
        `scenes.json has "${id}" but script.md has no "## ${id}"`,
        `Add "## ${id}" to script.md, or remove the unused layout.`,
      );
    }
  }

  const notes = [];
  for (const sc of script.scenes) {
    const layout = scenes[sc.id];
    if (!layout) continue;
    const targets = cueTargets(layout);

    if (targets.length && layout.cue === 'sentence') {
      const nItems = targets.length;
      const nSent = sc.sentenceCount;
      if (nSent > 0 && nItems !== nSent) {
        notes.push(
          `${sc.id}: cue "sentence" has ${nItems} item${nItems === 1 ? '' : 's'} but ${nSent} sentence${nSent === 1 ? '' : 's'} — extras stay hidden or last item holds`,
        );
      }
    }

    targets.forEach((it, i) => {
      let base;
      if (layout.layout === 'chart') base = `scenes.json/${sc.id}/series/${i}`;
      else if (layout.layout === 'compare') base = `scenes.json/${sc.id}/${i === 0 ? 'left' : 'right'}`;
      else base = `scenes.json/${sc.id}/items/${i}`;
      if (it.marker && !(it.marker in sc.marks)) {
        fail(
          `${base}/marker`,
          'unknown_marker',
          `marker "${it.marker}" is not in script scene "${sc.id}"`,
          `Add [#${it.marker}] to that scene's narration, or fix the marker name.`,
        );
      }
      if (it.at != null && sc.sentenceCount > 0 && it.at >= sc.sentenceCount) {
        fail(
          `${base}/at`,
          'sentence_range',
          `"at": ${it.at} is past the last sentence index (${sc.sentenceCount - 1}) in "${sc.id}"`,
        );
      }
    });
  }

  return notes;
}
