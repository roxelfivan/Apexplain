/**
 * New HTML: separate LLM agent that reads current free-form scenes (Review deliverable)
 * and writes a PPT-style layout pass — same DOM / words / images, only move + resize.
 * Does not overwrite scenes.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { isFreeformScene, sanitizeSceneHtml } from './hyperframes/freeform.js';
import { FREEFORM_CLASSES } from './hyperframes/creative-classes.js';
import {
  creativeCompositionCss,
  resolveCreativeScale,
} from './hyperframes/creative-css.js';
import {
  parseStyleAttribute,
  serializeStyleMap,
} from './hyperframes/layout-edit.js';
import { parseHTML } from 'linkedom';
import { llmMaxOutputTokens } from './llm/tokens.js';
import { scenesPayloadForPrompt, useStubLlm } from './hyperframes/freeform-llm.js';
import { completeChat, llmReady } from './llm/complete.js';
import { loadLlmSettings } from './llm/config.js';
import { extractJsonObject, extractReasoning, logModelThinking } from './llm/parse.js';
import { normalizeAssetSrc } from './assets.js';
import { projectPaths } from './paths.js';
import { loadProject } from './project.js';
import {
  compileHtmlPreview,
  harvestImgSrcs,
  mergeReviewedScenes,
  visibleTextFingerprint,
} from './review-html.js';
import { frameSize, safeArea } from './theme.js';

/**
 * Resolve slide canvas geometry for New HTML prompts (same as Make / preview).
 * @param {{ size?: string, width?: number, height?: number }} opts
 */
export function resolveNewHtmlStage(opts = {}) {
  const sizeLabel = opts.size === '9:16' ? '9:16' : '16:9';
  const fromVideo = frameSize(sizeLabel);
  const width = Number(opts.width) > 0 ? Math.round(Number(opts.width)) : fromVideo.width;
  const height = Number(opts.height) > 0 ? Math.round(Number(opts.height)) : fromVideo.height;
  const safe = safeArea(width, height);
  const orient = width >= height ? 'landscape' : 'portrait';
  const aspect =
    sizeLabel === '9:16' ? '9:16' : width === 1920 && height === 1080 ? '16:9' : `${width}:${height}`;
  const type = resolveCreativeScale(width, height);
  // Burned-in captions sit on the frame bottom — keep 2 subtitle rows clear.
  const captionLine = Math.max(type.caption, Math.round(height * 0.042));
  const captionReserve = Math.round(captionLine * 1.4 * 2 + 32);
  return {
    sizeLabel,
    width,
    height,
    aspect,
    orient,
    safe,
    /** Usable .scene-inner box after stage padding (px). */
    innerWidth: safe.w,
    innerHeight: safe.h,
    margin: safe.margin,
    /** Bottom band reserved for 1–2 subtitle rows (px). */
    captionReserve,
    /** Layout height for scene components (innerHeight − captionReserve). */
    contentHeight: Math.max(160, safe.h - captionReserve),
  };
}

/**
 * Restore dropped <img src> from the original scene html, else scene.image.
 * New HTML must keep the same images; the model sometimes strips src.
 */
export function restoreMissingImgSrcs(html, origHtml = '', sceneImage = '') {
  const raw = String(html || '');
  if (!raw || !/<img\b/i.test(raw)) return raw;
  const origSrcs = harvestImgSrcs(origHtml);
  const fallback = sceneImageSrc(sceneImage);
  const wrapped = parseHTML(`<div id="apexplain-src-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-src-root');
  if (!root) return raw;
  const imgs = Array.from(root.querySelectorAll('img'));
  imgs.forEach((img, i) => {
    const cur = String(img.getAttribute('src') || '').trim();
    if (cur) return;
    const next = origSrcs[i] || (i === 0 || !fallback ? fallback : '');
    if (next) img.setAttribute('src', next);
  });
  return root.innerHTML.trim();
}

function sceneImageSrc(image) {
  const raw = String(image || '').trim().replace(/\\/g, '/');
  if (!raw) return '';
  if (/^(?:https?:|data:|emoji:)/i.test(raw)) return raw;
  if (raw.startsWith('./')) return raw;
  if (raw.startsWith('assets/')) return `./${raw}`;
  if (!raw.includes('/')) return `./assets/${raw}`;
  return raw;
}

/** Canonical local img src for Adopt comparison (`./assets/x` vs `assets/x`). */
export function canonicalImgSrc(src) {
  const raw = String(src || '').trim().replace(/\\/g, '/');
  if (!raw) return '';
  const rel = normalizeAssetSrc(raw);
  if (rel) return `./${rel}`;
  return raw;
}

/** Rewrite local img srcs to `./assets/<file>` so merge sees one path form. */
export function canonicalizeHtmlImgSrcs(html) {
  const raw = String(html || '');
  if (!raw || !/<img\b/i.test(raw)) return raw;
  const wrapped = parseHTML(`<div id="apexplain-canon-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-canon-root');
  if (!root) return raw;
  for (const img of Array.from(root.querySelectorAll('img'))) {
    const cur = String(img.getAttribute('src') || '').trim();
    if (!cur) continue;
    const next = canonicalImgSrc(cur);
    if (next && next !== cur) img.setAttribute('src', next);
  }
  return root.innerHTML.trim();
}

/**
 * Put back `<img>` tags that New HTML dropped. Match by canonical src so a
 * layout pass cannot silently lose live Free-form images.
 */
export function restoreMissingImgElements(html, origHtml = '') {
  const raw = String(html || '');
  const orig = String(origHtml || '');
  if (!orig || !/<img\b/i.test(orig)) return raw;
  const origWrapped = parseHTML(`<div id="apexplain-orig-img-root">${orig}</div>`);
  const origRoot = origWrapped.document.getElementById('apexplain-orig-img-root');
  const nextWrapped = parseHTML(`<div id="apexplain-next-img-root">${raw}</div>`);
  const nextRoot = nextWrapped.document.getElementById('apexplain-next-img-root');
  if (!origRoot || !nextRoot) return raw;
  const nextSrcs = new Set(
    Array.from(nextRoot.querySelectorAll('img'))
      .map((img) => canonicalImgSrc(img.getAttribute('src')))
      .filter(Boolean),
  );
  let restored = false;
  for (const img of Array.from(origRoot.querySelectorAll('img'))) {
    const src = canonicalImgSrc(img.getAttribute('src'));
    if (!src || nextSrcs.has(src)) continue;
    nextRoot.appendChild(img.cloneNode(true));
    nextSrcs.add(src);
    restored = true;
  }
  return restored ? nextRoot.innerHTML.trim() : raw;
}

/**
 * Repair live + New HTML images before Adopt merge: fill missing src from
 * scene.image / the other side, reinsert dropped tags, canonicalize paths.
 * Re-packs when incoming markup changed so PPT boxes still hold.
 */
export function reconcileNewHtmlAdoptScene(live, incoming, stage) {
  const image = live?.image || incoming?.image || '';
  let liveHtml = restoreMissingImgSrcs(live?.html || '', live?.html || '', image);
  liveHtml = canonicalizeHtmlImgSrcs(liveHtml);

  let nextHtml = String(incoming?.html || '');
  const before = nextHtml;
  nextHtml = restoreMissingImgSrcs(nextHtml, liveHtml, image);
  nextHtml = restoreMissingImgElements(nextHtml, liveHtml);
  nextHtml = canonicalizeHtmlImgSrcs(nextHtml);
  if (nextHtml && nextHtml !== before) {
    nextHtml = finalizeNewHtmlSceneHtml(nextHtml, { stage });
  }
  return { liveHtml, incomingHtml: nextHtml };
}

const PROMPT_STRIP_STYLE_KEYS = new Set([
  'position',
  'left',
  'top',
  'right',
  'bottom',
  'width',
  'height',
  'max-width',
  'max-height',
  'min-width',
  'min-height',
  'font-size',
  'inset',
]);

/** Drop stale layout numbers so the model cannot copy overlapping coordinates. */
export function stripLayoutStylesForPrompt(html) {
  const raw = String(html || '');
  if (!raw) return raw;
  const wrapped = parseHTML(`<div id="apexplain-strip-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-strip-root');
  if (!root) return raw;
  for (const el of Array.from(root.querySelectorAll('[style]'))) {
    const map = styleMapOf(el);
    let touched = false;
    for (const key of Object.keys(map)) {
      if (PROMPT_STRIP_STYLE_KEYS.has(key)) {
        delete map[key];
        touched = true;
      }
    }
    if (touched) writeStyleMap(el, map);
  }
  return root.innerHTML.trim();
}

function scenesPayloadForNewHtml(scenes) {
  const payload = scenesPayloadForPrompt(scenes);
  for (const [id, sc] of Object.entries(payload)) {
    const orig = scenes?.[id] || {};
    payload[id] = {
      ...sc,
      html: stripLayoutStylesForPrompt(restoreMissingImgSrcs(sc.html, orig.html, orig.image)),
    };
  }
  return payload;
}

function classTokens(el) {
  return String(el?.getAttribute?.('class') || '')
    .split(/\s+/)
    .filter(Boolean);
}

function hasClass(el, name) {
  return classTokens(el).includes(name);
}

function isTopLevelMedia(el) {
  const tag = String(el?.tagName || '').toLowerCase();
  if (tag === 'img') return true;
  return (
    hasClass(el, 'hero-media') ||
    hasClass(el, 'hero-asset') ||
    hasClass(el, 'asset-img') ||
    hasClass(el, 'emoji') ||
    hasClass(el, 'hero-emoji') ||
    hasClass(el, 'asset-feature')
  );
}

function visibleLen(el) {
  return String(el?.textContent || '')
    .replace(/\s+/g, '')
    .length;
}

function layoutRank(el) {
  if (isTopLevelMedia(el)) return 90;
  if (hasClass(el, 'kicker')) return 0;
  if (hasClass(el, 'headline') || hasClass(el, 'big-num')) return 1;
  if (hasClass(el, 'sub')) return 2;
  if (hasClass(el, 'panel') || hasClass(el, 'quote-text')) return 3;
  if (
    hasClass(el, 'split') ||
    hasClass(el, 'card-row') ||
    hasClass(el, 'step-col') ||
    hasClass(el, 'tl') ||
    hasClass(el, 'flow-row') ||
    hasClass(el, 'bar-chart') ||
    hasClass(el, 'year-pair') ||
    hasClass(el, 'gap-row')
  ) {
    return 4;
  }
  if (hasClass(el, 'chip-row')) return 5;
  if (hasClass(el, 'callout') || hasClass(el, 'warn') || hasClass(el, 'alert')) return 6;
  if (hasClass(el, 'quote-attr')) return 7;
  return 4;
}

/**
 * Tallest authored child box of a row/card container.
 * Autogenerate authors panels/cards/steps with explicit px heights, so the
 * fixed guesses below (208px for .split) are far too small: the packed box
 * clipped the row and sliced the headline in half on Make.
 */
function authoredChildHeight(el) {
  let max = 0;
  for (const kid of Array.from(el?.children || [])) {
    const map = styleMapOf(kid);
    for (const key of ['height', 'min-height']) {
      const m = /^(-?\d+(?:\.\d+)?)px$/i.exec(String(map[key] || '').trim());
      if (!m) continue;
      const v = Number(m[1]);
      if (Number.isFinite(v) && v > max) max = v;
    }
  }
  return max;
}

function estimateBlockHeight(el, type) {
  if (isTopLevelMedia(el)) return 148;
  if (hasClass(el, 'kicker')) return 48;
  if (hasClass(el, 'headline')) return visibleLen(el) > 16 ? 128 : 112;
  if (hasClass(el, 'big-num')) return 140;
  if (hasClass(el, 'sub')) return visibleLen(el) > 22 ? 80 : 64;
  if (hasClass(el, 'chip-row')) {
    const n = el.querySelectorAll('.chip, .badge').length || 1;
    return n > 4 ? 128 : 92;
  }
  if (hasClass(el, 'card-row')) return Math.max(188, authoredChildHeight(el));
  if (hasClass(el, 'gap-row')) return Math.max(112, authoredChildHeight(el));
  if (hasClass(el, 'step-col')) {
    const n = Math.max(1, el.querySelectorAll('.step-item').length);
    return Math.max(n * 112 + 8, authoredChildHeight(el));
  }
  if (hasClass(el, 'tl')) {
    const n = Math.max(1, el.querySelectorAll('.tl-item').length);
    return n * 112 + 8;
  }
  if (hasClass(el, 'split')) return Math.max(208, authoredChildHeight(el));
  if (hasClass(el, 'flow-row')) {
    return flowRowContentHeight(el);
  }
  if (hasClass(el, 'panel')) {
    if (el.querySelector('.quote-attr')) return 196;
    if (hasClass(el, 'quote-text') || el.querySelector('.quote-text')) return 168;
    return Math.max(120, authoredChildHeight(el));
  }
  if (hasClass(el, 'callout') || hasClass(el, 'warn') || hasClass(el, 'alert')) return 76;
  if (hasClass(el, 'quote-text')) return 100;
  if (hasClass(el, 'bar-chart')) return 220;
  const tag = String(el?.tagName || '').toLowerCase();
  if (tag === 'h1' || tag === 'h2') return type.headline + 24;
  return 88;
}

function minBlockHeight(el) {
  if (hasClass(el, 'kicker')) return 40;
  if (hasClass(el, 'headline') || hasClass(el, 'big-num')) return 88;
  if (hasClass(el, 'sub')) return 52;
  if (hasClass(el, 'step-col')) {
    return Math.max(
      Math.max(1, el.querySelectorAll('.step-item').length) * 104,
      authoredChildHeight(el),
    );
  }
  if (hasClass(el, 'tl')) {
    return Math.max(1, el.querySelectorAll('.tl-item').length) * 100;
  }
  if (hasClass(el, 'flow-row')) return Math.max(220, flowRowContentHeight(el) - 40);
  if (hasClass(el, 'card-row') || hasClass(el, 'split')) {
    return Math.max(140, authoredChildHeight(el));
  }
  if (hasClass(el, 'chip-row')) return 72;
  if (hasClass(el, 'gap-row')) return Math.max(72, authoredChildHeight(el));
  if (hasClass(el, 'panel') && el.querySelector('.quote-text, .quote-attr')) return 140;
  if (hasClass(el, 'callout') || hasClass(el, 'warn') || hasClass(el, 'alert') || hasClass(el, 'panel')) {
    return 64;
  }
  return 56;
}

function fontForBlock(el, type) {
  if (hasClass(el, 'kicker')) return type.kicker;
  if (hasClass(el, 'headline')) return type.headline;
  if (hasClass(el, 'big-num')) return type.bigNum;
  if (hasClass(el, 'sub')) return type.sub;
  if (hasClass(el, 'chip-row')) return type.chip;
  if (hasClass(el, 'callout') || hasClass(el, 'warn') || hasClass(el, 'alert')) return type.callout;
  if (hasClass(el, 'quote-text')) return type.quoteMin;
  return type.body;
}

function keepFlowStyles(map) {
  const keep = {};
  for (const key of [
    'display',
    'flex-direction',
    'flex-wrap',
    'justify-content',
    'align-items',
    'align-content',
    'gap',
    'grid-template-columns',
    'grid-template-rows',
    'grid-auto-flow',
    'text-align',
  ]) {
    if (map[key]) keep[key] = map[key];
  }
  return keep;
}

function flowRowBands(row) {
  const kids = Array.from(row?.children || []);
  const pipeline = kids.filter((el) => hasClass(el, 'flow-node') || hasClass(el, 'flow-arrow'));
  const bands = kids.filter((el) => !pipeline.includes(el));
  return { pipeline, bands };
}

function flowBandHeight(el) {
  if (hasClass(el, 'card-row') || hasClass(el, 'card') || hasClass(el, 'panel')) return 196;
  if (hasClass(el, 'chip-row') || hasClass(el, 'chip')) return 84;
  if (String(el?.tagName || '').toLowerCase() === 'img') return 148;
  return 108;
}

function flowRowContentHeight(row) {
  const { pipeline, bands } = flowRowBands(row);
  const gap = 16;
  let h = pipeline.length ? 124 : 0;
  for (const band of bands) h += flowBandHeight(band);
  const rows = (pipeline.length ? 1 : 0) + bands.length;
  h += Math.max(0, rows - 1) * gap;
  return Math.max(220, h);
}

/** Rebuild a flow slide into a readable pipeline row plus full-width support bands. */
function normalizeFlowRow(row) {
  if (!row || !hasClass(row, 'flow-row')) return;
  const { pipeline, bands } = flowRowBands(row);
  if (!pipeline.length && !bands.length) return;
  const cols = pipeline.length
    ? pipeline.map((el) => (hasClass(el, 'flow-arrow') ? '56px' : 'minmax(0,1fr)')).join(' ')
    : 'minmax(0,1fr)';
  const rows = [];
  if (pipeline.length) rows.push('minmax(120px,1.1fr)');
  for (const band of bands) rows.push(`minmax(${flowBandHeight(band)}px,1fr)`);
  const map = styleMapOf(row);
  map.display = 'grid';
  map['grid-template-columns'] = cols;
  map['grid-template-rows'] = rows.join(' ') || 'minmax(120px,1fr)';
  map['align-items'] = 'stretch';
  map['align-content'] = 'stretch';
  map.gap = '18px';
  map.overflow = 'hidden';
  writeStyleMap(row, map);
  pipeline.forEach((el, i) => {
    const cm = styleMapOf(el);
    cm['grid-column'] = String(i + 1);
    cm['grid-row'] = '1';
    cm.width = '100%';
    cm['box-sizing'] = 'border-box';
    if (hasClass(el, 'flow-arrow')) {
      cm.display = 'flex';
      cm['align-items'] = 'center';
      cm['justify-content'] = 'center';
    }
    writeStyleMap(el, cm);
  });
  bands.forEach((el, i) => {
    const cm = styleMapOf(el);
    cm['grid-column'] = '1 / -1';
    cm['grid-row'] = String((pipeline.length ? 1 : 0) + i + 1);
    cm.width = '100%';
    cm['box-sizing'] = 'border-box';
    writeStyleMap(el, cm);
  });
}

function tidyNestedLayout(root) {
  for (const row of Array.from(root.querySelectorAll('.flow-row'))) normalizeFlowRow(row);
  for (const node of Array.from(root.querySelectorAll('.flow-row .flow-node'))) {
    const map = styleMapOf(node);
    map.width = '100%';
    map['max-width'] = '100%';
    map['box-sizing'] = 'border-box';
    const only = node.children?.length === 1 ? node.children[0] : null;
    if (only && hasClass(only, 'flow-node')) {
      map.background = 'transparent';
      map.border = 'none';
      map['box-shadow'] = 'none';
      map.padding = '0';
      const inner = styleMapOf(only);
      inner.width = '100%';
      inner.height = '100%';
      inner.display = 'flex';
      inner['align-items'] = 'center';
      inner['justify-content'] = 'center';
      writeStyleMap(only, inner);
    }
    writeStyleMap(node, map);
  }
  for (const item of Array.from(root.querySelectorAll('.tl-item'))) {
    const map = styleMapOf(item);
    map.margin = '0';
    map.flex = '1 1 0';
    map['min-height'] = '0';
    map.overflow = 'visible';
    writeStyleMap(item, map);
  }
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (img.parentElement === root) continue;
    const map = styleMapOf(img);
    map.width = '148px';
    map.height = '148px';
    map['max-width'] = '148px';
    map['max-height'] = '148px';
    map['object-fit'] = 'contain';
    map['object-position'] = 'center center';
    writeStyleMap(img, map);
  }
  for (const card of Array.from(root.querySelectorAll('.flow-row .card, .card-row > .card'))) {
    const map = styleMapOf(card);
    map.flex = '1 1 0';
    map.width = 'auto';
    map['max-width'] = 'none';
    map['min-height'] = '100%';
    map['box-sizing'] = 'border-box';
    map.overflow = 'visible';
    writeStyleMap(card, map);
  }
}

function applyNestedType(root, type) {
  const setFont = (sel, px) => {
    for (const el of Array.from(root.querySelectorAll(sel))) {
      const map = styleMapOf(el);
      map['font-size'] = `${px}px`;
      writeStyleMap(el, map);
    }
  };
  setFont('.value, .card h3, .card p, .panel h3, .step-item h3, .flow-node, .tl-title', type.body);
  setFont('.step-item p, .step-item .value', type.chip);
  setFont('.tl-time, .quote-attr', type.quoteAttr);
  setFont('.quote-text', type.quoteMin);
  setFont('.step-num', type.label);
}

function clearDescendantAbsolutes(root) {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.parentElement === root) continue;
    const map = styleMapOf(el);
    const pos = String(map.position || '').toLowerCase();
    if (pos === 'absolute' || pos === 'fixed' || map.left || map.top || map.right || map.bottom) {
      delete map.position;
      delete map.left;
      delete map.top;
      delete map.right;
      delete map.bottom;
      delete map.inset;
      writeStyleMap(el, map);
    }
  }
}

/**
 * Deterministic PPT pack: same DOM/words/images, stacked boxes, subtitle band clear.
 * Free models keep emitting static/overlapping coordinates; this is the layout guarantee.
 */
export function packPptLayoutHtml(html, stageInput = {}) {
  const raw = String(html || '').trim();
  if (!raw) return raw;
  const stage = stageInput.innerWidth
    ? stageInput
    : resolveNewHtmlStage(stageInput);
  const type = resolveCreativeScale(stage.width, stage.height);
  const wrapped = parseHTML(`<div id="apexplain-pack-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-pack-root');
  if (!root) return raw;

  clearDescendantAbsolutes(root);
  tidyNestedLayout(root);
  applyNestedType(root, type);

  const kids = Array.from(root.children || []);
  if (!kids.length) return raw;

  const media = [];
  const seenMedia = new Set();
  for (const el of kids.filter((node) => isTopLevelMedia(node))) {
    const src = String(el.getAttribute?.('src') || el.querySelector?.('img')?.getAttribute('src') || '').trim();
    const key = src || `node-${media.length}`;
    if (src && seenMedia.has(key)) {
      el.remove();
      continue;
    }
    if (src) seenMedia.add(key);
    media.push(el);
  }
  const blocks = kids
    .filter((el) => !isTopLevelMedia(el))
    .map((el, index) => ({ el, index, rank: layoutRank(el) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((row) => row.el);

  const mediaSize = 148;
  const mediaGap = 16;
  const mediaBand = media.length ? media.length * mediaSize + Math.max(0, media.length - 1) * mediaGap + 20 : 0;
  const gap0 = 16;
  const top0 = 28;
  const fillMax = Math.min(stage.contentHeight, Math.round(stage.innerHeight * 0.8));
  const fillMin = Math.min(fillMax, Math.round(stage.innerHeight * 0.7));
  const fillTarget = Math.min(fillMax, Math.round(stage.innerHeight * 0.76));
  const avail = Math.max(200, fillMax - top0);

  let heights = blocks.map((el) => estimateBlockHeight(el, type));
  let gap = gap0;
  const pairTail =
    blocks.length >= 2 &&
    hasClass(blocks[blocks.length - 2], 'chip-row') &&
    hasClass(blocks[blocks.length - 1], 'warn');
  const stackH = () => {
    const rows = pairTail ? blocks.length - 1 : blocks.length;
    let total = 0;
    for (let i = 0; i < blocks.length; i++) {
      if (pairTail && i === blocks.length - 1) {
        total += Math.max(0, heights[i] - heights[i - 1]);
        continue;
      }
      total += heights[i];
    }
    return total + Math.max(0, rows - 1) * gap;
  };
  if (stackH() > avail) gap = 10;
  let guard = 0;
  while (stackH() > avail && guard < 40) {
    guard += 1;
    let idx = -1;
    let extra = 0;
    for (let i = 0; i < blocks.length; i++) {
      const room = heights[i] - minBlockHeight(blocks[i]);
      if (room > extra) {
        extra = room;
        idx = i;
      }
    }
    if (idx < 0 || extra <= 0) break;
    heights[idx] -= Math.min(12, extra, stackH() - avail);
  }
  if (stackH() > stage.contentHeight - top0) {
    // Keep every label readable even if the 80% band is tight.
  } else if (top0 + stackH() < fillMin) {
    gap = Math.min(36, gap + 8);
    const growable = (el) =>
      hasClass(el, 'card-row') ||
      hasClass(el, 'split') ||
      hasClass(el, 'flow-row') ||
      hasClass(el, 'panel') ||
      hasClass(el, 'step-col') ||
      hasClass(el, 'tl') ||
      hasClass(el, 'gap-row');
    let growGuard = 0;
    let cursor = 0;
    while (top0 + stackH() < fillTarget && growGuard < 48) {
      growGuard += 1;
      let idx = -1;
      for (let n = 0; n < blocks.length; n++) {
        const i = (cursor + n) % blocks.length;
        if (growable(blocks[i]) && heights[i] < estimateBlockHeight(blocks[i], type) + 96) {
          idx = i;
          break;
        }
      }
      if (idx < 0) {
        if (gap >= 36) break;
        gap += 4;
        continue;
      }
      heights[idx] += 12;
      cursor = idx + 1;
    }
    const rows = pairTail ? blocks.length - 1 : blocks.length;
    if (rows > 1 && top0 + stackH() < fillTarget) {
      gap += (fillTarget - (top0 + stackH())) / (rows - 1);
    }
  }

  let y = top0;
  blocks.forEach((el, i) => {
    const map = keepFlowStyles(styleMapOf(el));
    const fullW = Math.max(240, stage.innerWidth);
    const titleLike =
      hasClass(el, 'kicker') || hasClass(el, 'headline') || hasClass(el, 'big-num') || hasClass(el, 'sub');
    const paired = pairTail && i >= blocks.length - 2;
    const width = paired
      ? i === blocks.length - 2
        ? Math.round(fullW * 0.62)
        : Math.round(fullW * 0.35)
      : titleLike && mediaBand
        ? Math.max(240, fullW - mediaBand)
        : fullW;
    const left = paired && i === blocks.length - 1 ? Math.round(fullW * 0.65) : 0;
    const top = paired && i === blocks.length - 1 ? y - heights[i - 1] - gap : y;
    map.position = 'absolute';
    map.left = `${left}px`;
    map.top = `${Math.round(top)}px`;
    map.width = `${Math.round(width)}px`;
    map.height = `${Math.round(paired ? Math.max(heights[blocks.length - 2], heights[blocks.length - 1]) : heights[i])}px`;
    map['box-sizing'] = 'border-box';
    map['font-size'] = `${fontForBlock(el, type)}px`;
    map.overflow = 'hidden';
    if (hasClass(el, 'headline') || hasClass(el, 'sub') || hasClass(el, 'callout') || hasClass(el, 'kicker')) {
      map['text-align'] = map['text-align'] || 'center';
    }
    if (hasClass(el, 'kicker')) map['text-align'] = 'center';
    if (
      hasClass(el, 'chip-row') ||
      hasClass(el, 'card-row') ||
      hasClass(el, 'gap-row') ||
      hasClass(el, 'split')
    ) {
      map.display = map.display || 'flex';
      map['flex-direction'] = map['flex-direction'] || 'row';
      map['align-items'] = map['align-items'] || 'stretch';
      map['justify-content'] =
        map['justify-content'] || (hasClass(el, 'chip-row') ? 'center' : 'space-between');
      map.gap = map.gap || (hasClass(el, 'chip-row') ? '16px' : '28px');
      // Rows hold cards/panels with their own boxes — clipping the row cuts
      // whole cards (and their text) instead of trimming one box.
      map.overflow = 'visible';
    }
    if (hasClass(el, 'step-col') || hasClass(el, 'tl')) {
      map.display = map.display || 'flex';
      map['flex-direction'] = 'column';
      map['justify-content'] = 'stretch';
      map['align-items'] = 'stretch';
      map.gap = hasClass(el, 'tl') ? '6px' : map.gap || '10px';
      map.overflow = 'visible';
    }
    if (hasClass(el, 'flow-row') && !map.display) {
      map.display = 'flex';
      map['flex-direction'] = 'row';
      map['align-items'] = 'stretch';
      map.gap = map.gap || '16px';
    }
    if (hasClass(el, 'flow-row')) map.overflow = 'visible';
    // Quote blocks hold several stacked lines; a 100px guess used to clip the
    // second line in half on Make.
    if (hasClass(el, 'quote-text') || hasClass(el, 'quote-attr')) map.overflow = 'visible';
    writeStyleMap(el, map);

    if (hasClass(el, 'chip-row')) {
      for (const chip of Array.from(el.querySelectorAll('.chip, .badge'))) {
        const cm = styleMapOf(chip);
        cm['font-size'] = `${hasClass(chip, 'badge') ? type.badge : type.chip}px`;
        writeStyleMap(chip, cm);
      }
    }
    if (hasClass(el, 'step-col')) {
      for (const item of Array.from(el.querySelectorAll('.step-item'))) {
        const im = styleMapOf(item);
        im.flex = '1 1 0';
        im['min-height'] = '0';
        im.display = 'flex';
        im['align-items'] = 'center';
        im.overflow = 'visible';
        im['box-sizing'] = 'border-box';
        writeStyleMap(item, im);
      }
    }
    y += heights[i] + gap;
  });

  media.forEach((el, i) => {
    const map = styleMapOf(el);
    const left = stage.innerWidth - mediaSize - i * (mediaSize + mediaGap);
    map.position = 'absolute';
    map.left = `${Math.max(0, Math.round(left))}px`;
    map.top = '24px';
    map.width = `${mediaSize}px`;
    map.height = `${mediaSize}px`;
    map['box-sizing'] = 'border-box';
    map['object-fit'] = 'contain';
    map['object-position'] = 'center center';
    delete map.right;
    delete map.bottom;
    writeStyleMap(el, map);
    if (String(el.tagName || '').toLowerCase() !== 'img') {
      for (const img of Array.from(el.querySelectorAll('img'))) {
        const im = styleMapOf(img);
        im.width = '100%';
        im.height = '100%';
        im['object-fit'] = 'contain';
        writeStyleMap(img, im);
      }
    }
  });

  return root.innerHTML.trim();
}

/** Viewer/adopt HTML: static prep, then packed PPT boxes. */
export function finalizeNewHtmlSceneHtml(html, { assetBase = '', stage } = {}) {
  const prepared = prepareStaticSceneHtml(html, { assetBase });
  return packPptLayoutHtml(prepared, stage || resolveNewHtmlStage({ size: '16:9' }));
}

/** Instruction prompt for the New HTML move/resize agent (exported for tests / docs). */
export function buildNewHtmlMessages({ title, lang, theme, size, width, height, scenes }) {
  const payload = scenesPayloadForNewHtml(scenes);
  const ids = Object.keys(payload);
  const classList = FREEFORM_CLASSES.join(', ');
  const stage = resolveNewHtmlStage({ size, width, height });
  const type = resolveCreativeScale(stage.width, stage.height);
  const gap = 16;
  const contentH = stage.contentHeight;
  return [
    {
      role: 'system',
      content:
        'You rewrite Apexplain free-form scene HTML into a clean PPT slide. ' +
        'Keep the same words, images, tags, classes, and nesting. Recompute every layout style. ' +
        'Every top-level block is position:absolute with left/top/width/height. ' +
        'No overlapping boxes. Leave the bottom subtitle band empty. Return JSON only.',
    },
    {
      role: 'user',
      content: [
        `Project: ${title || 'explainer'}`,
        `lang=${lang || 'en'} theme=${theme || 'studio'} size=${stage.sizeLabel}`,
        '',
        'The CURRENT html below has layout styles STRIPPED on purpose. ' +
          'Do NOT copy old coordinates. Write a NEW style attribute on every top-level block.',
        '',
        '## Canvas',
        `- Frame ${stage.width}×${stage.height}px · ${stage.aspect} · ${stage.orient}. Safe .scene-inner ${stage.innerWidth}×${stage.innerHeight}px. Origin (0,0) is top-left of .scene-inner.`,
        `- Place ALL components in y=0…${contentH} (x=0…${stage.innerWidth}).`,
        `- Keep y=${contentH}…${stage.innerHeight} EMPTY — ${stage.captionReserve}px subtitle band (1–2 caption rows).`,
        `- The laid-out stack should finish in the upper 70–80% of .scene-inner height (${Math.round(stage.innerHeight * 0.7)}–${Math.round(stage.innerHeight * 0.8)}px). Do not leave a large empty field under a short cluster, and do not push content into the subtitle band.`,
        '',
        '## Required style on EACH direct child of the scene root',
        'Use exactly this pattern (px numbers):',
        '`style="position:absolute;left:0px;top:Ypx;width:Wpx;height:Hpx;font-size:Fpx;box-sizing:border-box"`',
        '- position MUST be absolute. Never static. Never omit position.',
        '- left/top/width/height MUST be px. Never width:100% on a top-level image.',
        '- Nested nodes inside a row/card/step/panel stay in normal flow (no left/top). Parent height must fit them.',
        '',
        '## PPT layout best practice',
        '- One idea per slide. Kicker is the section label, headline is the claim, body rows are the evidence, callout/chip is the takeaway.',
        '- Step rows use a title plus a smaller supporting line. Timeline items stay inside the timeline box and must not collide with the takeaway row.',
        '- Keep a clear hierarchy and one alignment: titles centered, body rows full width, equal gaps, shared left and right edges.',
        '- Give every card, step, flow node, and quote enough height for its full text. Never clip a label.',
        '- Flow slides: put flow-node and flow-arrow on ONE horizontal row. Put any card-row, chip-row, or panel on the NEXT full-width rows inside the same flow-row. Do not reuse a short grid row that cuts the node labels.',
        '- Nested flow-node wrappers stay transparent; the inner node carries the pill. Parent height must fit every nested row.',
        '- Hero image is a 148px mark at top-right, never a full-bleed layer.',
        `- Use the upper 70–80% of the slide for the component stack, with even spacing. Leave the lower band empty for subtitles.`,
        '',
        '## Stacking recipe (use this unless two blocks share one row)',
        `1. Start y=28. Gap=${gap}px between blocks; open the gap if the stack would otherwise sit only in the top half.`,
        '2. Order: kicker, headline, sub/big-num, then content rows (chip-row / card-row / step-col / tl / split / panel / callout), image at top-right.',
        `3. Full-width text/rows: left=0, width=${stage.innerWidth}.`,
        '4. Next top = previous top + previous height + gap. Never reuse the same top for two full-width blocks.',
        '5. After writing styles, verify no two top-level rectangles intersect and no nested text is clipped.',
        '',
        '## Worked numbers (16:9 landscape — scale the same way for 9:16)',
        `- kicker: top=24 height=44 font=${type.kicker} width=${stage.innerWidth}`,
        `- headline: top=84 height=110 font=${type.headline} width=${stage.innerWidth}`,
        `- sub: top=210 height=56 font=${type.sub} width=${stage.innerWidth}`,
        `- chip-row / card-row: height=88–180 (must fit chip/card text), font chips=${type.chip} cards=${type.body}`,
        `- step-col / timeline: height = itemCount × 112 so each title and supporting line fit without clipping`,
        `- emoji/hero img: width=148 height=148 left=${Math.max(0, stage.innerWidth - 168)} — NOT width 100%, NOT top=700 if that hits another block or the subtitle band`,
        '',
        '## Type ladder',
        `- headline ${type.headlineMin}–${type.headline}px > sub/body ${type.body}px > kicker/chip ${type.label}–${type.chip}px`,
        '- Do not set every node to 41px. Do not shrink below those floors.',
        '',
        '## Keep unchanged',
        '- Visible text, img src, tags, class names, nesting, data-* .',
        '- Tweens may stay as given. No opacity:0. No new nodes. No #hex colours.',
        `Theme "${theme || 'studio'}".`,
        '',
        '## Reject these outputs',
        '- Any top-level `position:static` or missing position',
        '- `top` on a static node (CSS ignores it → overlap)',
        '- Two full-width blocks with overlapping y-ranges',
        '- Image `width:100%` covering the slide, or image inside the subtitle band',
        '- Copied input html with only tiny edits',
        '',
        'Classes (do not rename): ' + classList,
        '',
        'Return compact JSON only:',
        '{ "scenes": { "<id>": { "html": "...", "tweens": [ ... ] } } }',
        `Scene ids: ${ids.join(', ')}`,
        '',
        'CURRENT scenes (layout styles stripped — rewrite layout):',
        JSON.stringify({ scenes: payload }, null, 2),
      ].join('\n'),
    },
  ];
}

/**
 * Fix stretched photos from LLM layouts.
 * Keep the authored width×height box, but force object-fit:cover so the bitmap
 * crops instead of stretching. Emoji stay square + contain.
 */
export function undistortImgStylesInHtml(html) {
  return String(html || '').replace(/<img\b([^>]*)>/gi, (full, attrs) => {
    const m = String(attrs || '').match(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/i);
    if (!m) return full;
    const q = m[1];
    const map = parseStyleAttribute(m[2]);
    if (!Object.keys(map).length) return full;
    const isEmoji = /\bclass\s*=\s*(["'][^"']*\bemoji\b|\bemoji\b)/i.test(String(attrs));
    if (isEmoji) {
      if (map.width && map.height && map.width !== map.height) map.height = map.width;
      map['object-fit'] = 'contain';
    } else {
      // cover = fill the box without stretching (crop). fill/default stretches.
      map['object-fit'] = 'cover';
      map['object-position'] = map['object-position'] || 'center center';
    }
    const next = serializeStyleMap(map);
    const cleanedAttrs = String(attrs).replace(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/i, '');
    return next ? `<img${cleanedAttrs} style=${q}${next}${q}>` : `<img${cleanedAttrs}>`;
  });
}

function styleMapOf(el) {
  return parseStyleAttribute(el?.getAttribute?.('style') || '');
}

function writeStyleMap(el, map) {
  const next = serializeStyleMap(map);
  if (next) el.setAttribute('style', next);
  else el.removeAttribute('style');
}

function isDisplayGrid(map) {
  return String(map?.display || '').toLowerCase() === 'grid';
}

function ancestorIsGrid(el, stopId) {
  let p = el?.parentElement;
  while (p && p.id !== stopId) {
    if (isDisplayGrid(styleMapOf(p))) return true;
    p = p.parentElement;
  }
  return false;
}

/**
 * Later slides often bake display:grid + position:absolute together — absolute
 * children leave the grid and overlap/clip. Keep the grid tracks; only drop the
 * absolute offsets so nodes rejoin their grid cells. Do not flatten to equal
 * flex columns (that wastes width and shrinks photos).
 */
export function relaxGridAbsoluteClash(html) {
  const raw = String(html || '').trim();
  if (!raw || !/display\s*:\s*grid/i.test(raw)) return raw;
  const wrapped = parseHTML(`<div id="apexplain-grid-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-grid-root');
  if (!root) return raw;

  for (const el of Array.from(root.querySelectorAll('[style]'))) {
    const map = styleMapOf(el);
    let touched = false;
    const tag = String(el.tagName || '').toLowerCase();
    const inGrid = ancestorIsGrid(el, 'apexplain-grid-root');
    const hasPlacement = !!(map['grid-column'] || map['grid-row'] || map['grid-area']);

    // Full-stage wrapper widths fight .scene-inner; keep height for tall grids.
    if (isDisplayGrid(map) && map.width && /px$/i.test(map.width)) {
      const w = parseFloat(map.width);
      if (Number.isFinite(w) && w >= 1600) {
        map.width = '100%';
        map['max-width'] = '100%';
        map['box-sizing'] = 'border-box';
        touched = true;
      }
    }

    if (
      (inGrid || hasPlacement) &&
      String(map.position || '').toLowerCase() === 'absolute'
    ) {
      map.position = 'relative';
      delete map.left;
      delete map.top;
      delete map.right;
      delete map.bottom;
      touched = true;
      // Absolute-baked px boxes fight fr tracks — fill the grid cell instead.
      if (map.width && /px$/i.test(map.width)) {
        const w = parseFloat(map.width);
        if (Number.isFinite(w) && w >= 180) {
          map.width = '100%';
          map['max-width'] = '100%';
        }
      }
      if (map.height && /px$/i.test(map.height)) {
        const h = parseFloat(map.height);
        if (Number.isFinite(h) && h >= 180) {
          map.height = '100%';
          map['min-height'] = '0';
          delete map['max-height'];
        }
      }
      if (tag !== 'img') {
        map.overflow = map.overflow || 'hidden';
        map['min-width'] = map['min-width'] || '0';
      }
    }

    if (tag === 'img' && (inGrid || hasPlacement)) {
      map.display = 'block';
      map.width = '100%';
      map.height = '100%';
      map['max-width'] = '100%';
      map['max-height'] = 'none';
      map['min-height'] = '0';
      map['object-fit'] = 'cover';
      map['object-position'] = map['object-position'] || 'center center';
      delete map.position;
      delete map.left;
      delete map.top;
      touched = true;
    }

    if (touched) writeStyleMap(el, map);
  }

  return root.innerHTML.trim();
}

/**
 * Non-grid flex rows: stretch children across the full slide width and make
 * nested photos fill their columns. Skips CSS Grid roots (preserve tracks) and
 * absolute-pinned rows (slide-1 style).
 */
export function expandSlideFlexRows(html) {
  const raw = String(html || '').trim();
  if (!raw) return raw;
  const wrapped = parseHTML(`<div id="apexplain-flex-root">${raw}</div>`);
  const root = wrapped.document.getElementById('apexplain-flex-root');
  if (!root) return raw;
  const rows = root.querySelectorAll('.split, .gap-row, .flow-row, .card-row, .photo-row');
  rows.forEach((row) => {
    const rowMap = styleMapOf(row);
    if (isDisplayGrid(rowMap)) return;
    const kids = Array.from(row.children || []);
    if (kids.length < 2) return;
    if (
      kids.some((k) => {
        const s = k.getAttribute('style') || '';
        return /position\s*:\s*absolute/i.test(s) || /grid-(?:column|row|area)\s*:/i.test(s);
      })
    ) {
      return;
    }
    row.style.display = 'flex';
    row.style.flexDirection = 'row';
    row.style.flexWrap = 'nowrap';
    row.style.alignItems = 'stretch';
    row.style.justifyContent = 'space-between';
    row.style.width = '100%';
    row.style.maxWidth = '100%';
    row.style.boxSizing = 'border-box';
    row.style.gap = row.style.gap || '28px';
    kids.forEach((ch) => {
      ch.style.flex = '1 1 0';
      ch.style.minWidth = '0';
      ch.style.maxWidth = 'none';
      ch.style.boxSizing = 'border-box';
      ch.querySelectorAll('img').forEach((img) => {
        if (/\bemoji\b/i.test(img.getAttribute('class') || '')) return;
        img.style.display = 'block';
        img.style.width = '100%';
        img.style.maxWidth = '100%';
        img.style.height = '100%';
        img.style.minHeight = '240px';
        img.style.maxHeight = 'none';
        img.style.objectFit = 'cover';
        img.style.objectPosition = 'center center';
      });
    });
  });
  return root.innerHTML.trim();
}

/**
 * Prepare scene HTML for a static multi-slide viewer (no GSAP).
 * Tween start-states often bake opacity:0 into markup — force visible, fix asset URLs.
 */
export function prepareStaticSceneHtml(html, { assetBase = '' } = {}) {
  let s = sanitizeSceneHtml(html) || '';
  // Drop invisible tween-from leftovers so the static page is readable.
  s = s.replace(/\bopacity\s*:\s*0(?:\s*!important)?\s*;?/gi, '');
  s = s.replace(/\bvisibility\s*:\s*hidden(?:\s*!important)?\s*;?/gi, '');
  s = relaxGridAbsoluteClash(s);
  s = expandSlideFlexRows(s);
  s = undistortImgStylesInHtml(s);
  s = s.replace(/style="\s*;+\s*"/gi, '');
  s = s.replace(/style='\s*;+\s*'/gi, '');
  s = s.replace(/style="\s*;*/gi, 'style="');
  s = s.replace(/style='\s*;*/gi, "style='");
  s = s.replace(/;\s*;+/g, ';');
  s = s.replace(/\s*style="\s*"/gi, '');
  s = s.replace(/\s*style='\s*'/gi, '');
  if (assetBase) {
    const base = String(assetBase).replace(/\/?$/, '/');
    s = s.replace(
      /\bsrc\s*=\s*(['"])(?:\.\/)?assets\/([^'"]+)\1/gi,
      (_m, q, file) => `src=${q}${base}${file}${q}`,
    );
  }
  return s;
}

/**
 * Scope HyperFrames creative CSS for a multi-slide static viewer
 * (fixed-pixel canvas per slide, scaled to fit — same bounds as Make preview).
 */
export function viewerCreativeCss({ width, height, lang, theme } = {}) {
  let css = creativeCompositionCss({ width, height, lang, theme });
  // Page chrome owns html/body; map #stage → per-slide canvas.
  css = css.replace(/html,\s*body\s*\{[\s\S]*?\}\s*/m, '');
  css = css.replace(/#stage\s*\{/g, '.slide-canvas {');
  css = css.replace(
    /(\.scene\s*\{[^}]*)visibility:\s*hidden;/,
    '$1visibility: visible;',
  );
  css += `
/* Static viewer chrome */
body.new-html-viewer {
  margin: 0;
  padding: 1.5rem;
  background: #111;
  color: #f5f5f4;
  font-family: ui-sans-serif, system-ui, sans-serif;
  width: auto !important;
  height: auto !important;
  overflow: auto !important;
}
body.new-html-viewer > h1 {
  font-size: 1.25rem;
  font-weight: 650;
  margin: 0 0 0.35rem;
  color: #f5f5f4;
}
body.new-html-viewer > .meta {
  opacity: 0.7;
  font-size: 0.9rem;
  margin-bottom: 1.5rem;
  color: #f5f5f4;
}
.slide {
  margin: 0 0 2rem;
  padding: 1rem;
  border: 1px solid #333;
  border-radius: 12px;
  background: #1a1a1a;
}
.slide.apexplain-active-slide {
  border-color: #d89612;
  box-shadow: 0 0 0 2px rgba(216, 150, 18, 0.3);
}
.slide-label {
  font-size: 0.75rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  opacity: 0.65;
  margin-bottom: 0.75rem;
  color: #f5f5f4;
}
.slide-frame {
  container-type: inline-size;
  width: min(100%, 1100px);
  aspect-ratio: ${Number(width) || 1920} / ${Number(height) || 1080};
  position: relative;
  overflow: hidden;
  margin: 0 auto;
  border-radius: 8px;
  background: #0e0c0a;
}
.slide-canvas {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  /* scale() needs a unitless number — divisor must be px (cqw/n is invalid). */
  transform: scale(calc(100cqw / ${Number(width) || 1920}px));
  /* html/body font rule is stripped for page chrome — re-apply presentation face. */
  font-family: var(--font);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}
.slide-canvas .scene {
  position: absolute;
  inset: 0;
  visibility: visible !important;
  opacity: 1 !important;
  font-family: var(--font);
  color: var(--ink);
}
.slide-canvas .scene-inner {
  /* Avoid center+clip (tall stacks lose top and bottom). */
  justify-content: flex-start !important;
  overflow: hidden;
  font-family: var(--font);
  color: var(--ink);
  /* Keep authored type scale — do not shrink via nested zoom for “fit”. */
  zoom: 1 !important;
}
.slide-canvas .scene-inner > [style*="position: absolute"],
.slide-canvas .scene-inner > [style*="position:absolute"] {
  margin: 0 !important;
}
/* Ignore GSAP start-state opacity baked into markup. */
.slide-canvas .scene-inner,
.slide-canvas .scene-inner * {
  opacity: 1 !important;
  visibility: visible !important;
}
.slide-canvas .headline,
.slide-canvas .sub,
.slide-canvas .value,
.slide-canvas .kicker,
.slide-canvas .callout,
.slide-canvas .chip,
.slide-canvas .panel,
.slide-canvas .quote-text,
.slide-canvas .quote-attr,
.slide-canvas .claim,
.slide-canvas .label,
.slide-canvas .body,
.slide-canvas .card,
.slide-canvas .tl-title,
.slide-canvas .tl-text {
  font-family: var(--font);
  color: var(--ink);
  -webkit-text-fill-color: currentColor;
}
.slide-canvas .kicker,
.slide-canvas .sub,
.slide-canvas .quote-attr,
.slide-canvas .label {
  color: var(--muted);
}
.slide-canvas .value,
.slide-canvas .claim {
  color: var(--earth);
}
.slide-canvas .headline {
  /* Keep PPT title shape — don't shatter words for overflow. */
  overflow-wrap: normal;
  word-break: normal;
  max-width: 100%;
}
.slide-canvas .sub,
.slide-canvas .claim,
.slide-canvas .callout {
  overflow-wrap: break-word;
  word-break: normal;
  max-width: 100%;
}
.slide-canvas .card,
.slide-canvas .panel,
.slide-canvas .callout,
.slide-canvas .chip {
  max-width: 100%;
  min-width: 0;
  height: auto;
}
.slide-canvas .card-row,
.slide-canvas .gap-row,
.slide-canvas .flow-row,
.slide-canvas .split {
  max-width: 100%;
  min-width: 0;
}
/* Rows fill the safe area; keep authored grid tracks when present. */
.slide-canvas .split,
.slide-canvas .gap-row,
.slide-canvas .flow-row,
.slide-canvas .card-row,
.slide-canvas .photo-row {
  width: 100% !important;
  max-width: 100% !important;
  box-sizing: border-box;
}
.slide-canvas .hero-media {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.slide-canvas img,
.slide-canvas .asset-img,
.slide-canvas .hero-asset,
.slide-canvas .asset-feature {
  /* Never stretch the bitmap; beat theme max-height that makes photos look gone. */
  object-fit: cover !important;
  object-position: center center !important;
  max-width: 100%;
  max-height: none !important;
}
/* Absolute-pinned photos (slide 1): keep authored box; don't force fill. */
.slide-canvas img[style*="position: absolute"],
.slide-canvas img[style*="position:absolute"] {
  max-height: none !important;
  min-height: 0 !important;
}
.slide-canvas .card .asset-img,
.slide-canvas .card .hero-asset,
.slide-canvas .panel .asset-img,
.slide-canvas .panel .hero-asset,
.slide-canvas .hero-media .asset-img,
.slide-canvas .hero-media .hero-asset {
  width: 100% !important;
  height: 100% !important;
  min-height: 240px !important;
  max-height: none !important;
  display: block !important;
}
.slide-canvas .emoji,
.slide-canvas .hero-emoji {
  object-fit: contain !important;
  height: auto !important;
  min-height: 0 !important;
  max-height: none !important;
  width: auto !important;
}
.slide-canvas .scene-inner > .panel,
.slide-canvas .scene-inner > .step-col,
.slide-canvas .scene-inner > .card,
.slide-canvas .card-row > .card,
.slide-canvas .flow-row .card,
.slide-canvas .tl {
  max-width: none !important;
}
.slide-canvas .step-col {
  overflow: visible !important;
  justify-content: stretch !important;
}
.slide-canvas .step-item {
  flex: 1 1 0 !important;
  min-height: 0 !important;
  padding: 8px 16px !important;
  align-items: center !important;
  overflow: visible !important;
}
.slide-canvas .step-item h3,
.slide-canvas .step-item p {
  line-height: 1.15 !important;
  margin: 0 !important;
}
.slide-canvas .step-item h3 + p,
.slide-canvas .step-item h3 + .value {
  margin-top: 4px !important;
}
.slide-canvas .tl-item {
  flex: 1 1 0 !important;
  margin: 0 !important;
  min-height: 0 !important;
}
.slide-canvas .tl-time,
.slide-canvas .tl-title {
  line-height: 1.12 !important;
  margin: 0 !important;
}
.slide-canvas .scene-inner > img.hero-asset,
.slide-canvas .scene-inner > img.asset-img {
  object-fit: contain !important;
}
`;
  return css;
}

/**
 * Build a standalone multi-slide HTML document from rearranged scene html snippets.
 */
export function buildNewHtmlDocument({
  title,
  theme,
  lang,
  width,
  height,
  scenes,
  order,
  assetBase = '',
} = {}) {
  const w = Number(width) || 1920;
  const h = Number(height) || 1080;
  const ids = Array.isArray(order) && order.length ? order : Object.keys(scenes || {});
  const slides = ids
    .map((id, i) => {
      const sc = scenes?.[id];
      if (!sc || !isFreeformScene(sc)) return '';
      const body = finalizeNewHtmlSceneHtml(sc.html, {
        assetBase,
        stage: resolveNewHtmlStage({ width: w, height: h, size: w < h ? '9:16' : '16:9' }),
      });
      return `
<section class="slide" id="${escapeAttr(id)}" data-scene-id="${escapeAttr(id)}" data-index="${i}">
  <header class="slide-label">${escapeHtml(id)}</header>
  <div class="slide-frame" data-stage-w="${w}" data-stage-h="${h}">
    <div class="slide-canvas" style="width:${w}px;height:${h}px">
      <section class="scene clip" data-scene-id="${escapeAttr(id)}" style="visibility:visible;opacity:1">
        <div class="scene-inner">${body}</div>
      </section>
    </div>
  </div>
</section>`;
    })
    .filter(Boolean)
    .join('\n');

  const creative = viewerCreativeCss({ width: w, height: h, lang, theme });

  return `<!DOCTYPE html>
<html lang="${escapeAttr(lang || 'en')}" data-theme="${escapeAttr(theme || 'studio')}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title || 'New HTML')} — PPT layout pass</title>
  <style>
${creative}
  </style>
</head>
<body class="new-html-viewer">
  <h1>${escapeHtml(title || 'New HTML')}</h1>
  <p class="meta">PPT layout pass · ${ids.length} screen(s) · ${w}×${h} · same words &amp; images — moved/resized only · fixed stage scaled to fit</p>
  ${slides}
  <script>
(function () {
  function overflowPx(inner) {
    var ir = inner.getBoundingClientRect();
    var maxB = ir.top;
    var maxR = ir.left;
    var nodes = inner.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var r = nodes[i].getBoundingClientRect();
      if (r.width < 1 && r.height < 1) continue;
      if (r.bottom > maxB) maxB = r.bottom;
      if (r.right > maxR) maxR = r.right;
    }
    return {
      y: Math.max(0, maxB - ir.bottom),
      x: Math.max(0, maxR - ir.right),
    };
  }
  function fitSlides() {
    document.querySelectorAll('.slide-frame').forEach(function (frame) {
      var canvas = frame.querySelector('.slide-canvas');
      var inner = frame.querySelector('.scene-inner');
      if (!canvas) return;
      var sw = Number(frame.getAttribute('data-stage-w')) || canvas.offsetWidth || 1920;
      var sh = Number(frame.getAttribute('data-stage-h')) || canvas.offsetHeight || 1080;
      var scale = frame.clientWidth / sw;
      if (!Number.isFinite(scale) || scale <= 0) scale = 1;
      canvas.style.transform = 'scale(' + scale + ')';
      frame.style.height = Math.round(sh * scale) + 'px';
      // Keep presentation type size — do not nest-zoom .scene-inner down to "fit".
      if (inner) inner.style.zoom = '1';
    });
  }
  function whenImagesReady(cb) {
    var imgs = Array.prototype.slice.call(document.images || []);
    if (!imgs.length) { cb(); return; }
    var left = imgs.length;
    var done = function () { left -= 1; if (left <= 0) cb(); };
    imgs.forEach(function (img) {
      if (img.complete) done();
      else {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      }
    });
  }
  window.addEventListener('resize', fitSlides);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      fitSlides();
      whenImagesReady(fitSlides);
    });
  } else {
    fitSlides();
    whenImagesReady(fitSlides);
  }
  window.addEventListener('load', fitSlides);

  // PostMessage protocol for preview modal integration.
  window.addEventListener('message', function (ev) {
    var data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'apexplain-scene') {
      var sceneId = data.sceneId;
      if (!sceneId) return;
      var slide = document.querySelector('.slide[data-scene-id="' + sceneId + '"]');
      if (slide) {
        slide.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // Highlight the active slide for visual feedback.
        document.querySelectorAll('.slide').forEach(function (s) {
          s.classList.remove('apexplain-active-slide');
        });
        slide.classList.add('apexplain-active-slide');
      }
    }
  });
})();
  </script>
</body>
</html>
`;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

/**
 * Mock rearrange: nudge inline sizes so tests/offline still produce a distinct file.
 */
export function mockRearrangeScenes(scenes) {
  const out = {};
  for (const [id, sc] of Object.entries(scenes || {})) {
    if (!isFreeformScene(sc)) continue;
    let html = String(sc.html || '');
    if (/style="/i.test(html)) {
      html = html.replace(/font-size:\s*([\d.]+)px/gi, (_, n) => {
        const v = Math.round(Number(n) * 1.08);
        return `font-size: ${v}px`;
      });
    } else {
      html = html.replace(
        /class="(headline|kicker|sub|card|panel)"/i,
        'class="$1" style="position:relative"',
      );
    }
    out[id] = {
      html,
      tweens: Array.isArray(sc.tweens) ? sc.tweens : [],
    };
  }
  return out;
}

/**
 * Run the New HTML agent: rearrange free-form scenes → new-html.html (+ new-html-scenes.json).
 * Leaves scenes.json untouched.
 */
export async function generateNewHtml(
  projectRoot,
  { complete, log = () => {}, signal } = {},
) {
  const project = loadProject(projectRoot);
  const freeformIds = Object.entries(project.scenes || {})
    .filter(([, s]) => isFreeformScene(s))
    .map(([id]) => id);

  if (!freeformIds.length) {
    throw new ApexError('no free-form HTML scenes to rearrange', {
      code: 'no_freeform',
      path: 'scenes.json',
      rule: 'html',
      hint: 'Add free-form html on scenes, or run Review Free-form HTML / Autogenerate first.',
    });
  }

  // Work on a copy: put dropped <img src> back from scene.image so the layout
  // pass (and merge) can keep the same images. scenes.json on disk stays untouched.
  const scenesIn = { ...project.scenes };
  for (const id of freeformIds) {
    const sc = project.scenes[id];
    scenesIn[id] = {
      ...sc,
      html: restoreMissingImgSrcs(sc.html, sc.html, sc.image),
    };
  }

  const settings = loadLlmSettings();
  let reviewed = null;
  let source = 'mock';

  if (useStubLlm() && !complete) {
    log('new-html: APEXPLAIN_LLM=mock — synthetic rearrange');
    reviewed = mockRearrangeScenes(scenesIn);
    source = 'mock';
  } else {
    try {
      if (!complete) {
        const ready = llmReady(settings);
        if (!ready.ok) {
          throw new ApexError(ready.detail, {
            code: 'llm_config',
            path: 'settings',
            rule: 'llm',
            hint: ready.fix,
          });
        }
      }
      log(`new-html: PPT move/resize for ${freeformIds.length} free-form scene(s)…`);
      const stage = resolveNewHtmlStage({ size: project.video?.size });
      log(
        `new-html: stage ${stage.width}×${stage.height}px (${stage.aspect}), ` +
          `safe content ${stage.innerWidth}×${stage.innerHeight}px, ` +
          `layout band ${stage.innerWidth}×${stage.contentHeight}px, ` +
          `subtitle reserve ${stage.captionReserve}px`,
      );
      const maxTokens = llmMaxOutputTokens(120, {
        exactSpeech: false,
        provider: settings.provider,
      });
      const runner =
        complete ||
        ((msgs, opts) =>
          completeChat(msgs, {
            ...opts,
            settings,
            signal,
            maxTokens,
          }));
      const parseScenes = (raw) => {
        const { reasoning, body } = extractReasoning(raw);
        logModelThinking(log, reasoning);
        if (!String(body || '').trim()) {
          throw new ApexError('New HTML agent returned empty text', {
            code: 'bad_llm',
            path: 'new-html',
            rule: 'json',
            hint: 'Retry New HTML; check LLM settings.',
          });
        }
        const parsed = extractJsonObject(body);
        const scenesOut =
          parsed?.scenes && typeof parsed.scenes === 'object'
            ? parsed.scenes
            : parsed && typeof parsed === 'object' && !parsed.script
              ? parsed
              : null;
        if (!scenesOut) {
          throw new ApexError('New HTML agent returned no scenes object', {
            code: 'bad_llm',
            path: 'new-html',
            rule: 'json',
            hint: 'Retry New HTML.',
          });
        }
        return scenesOut;
      };
      // Small batches keep free/cloud models from truncating a 10-scene JSON blob.
      const batchSize = 3;
      reviewed = {};
      for (let i = 0; i < freeformIds.length; i += batchSize) {
        const batchIds = freeformIds.slice(i, i + batchSize);
        const batchScenes = {};
        for (const id of batchIds) batchScenes[id] = scenesIn[id];
        const messages = buildNewHtmlMessages({
          title: project.video?.title,
          lang: project.video?.lang,
          theme: project.video?.theme,
          size: project.video?.size,
          width: stage.width,
          height: stage.height,
          scenes: batchScenes,
        });
        log(`new-html: batch ${batchIds.join(', ')}`);
        let batchOut = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const req =
            attempt === 0
              ? messages
              : [
                  ...messages,
                  {
                    role: 'user',
                    content:
                      'Previous reply was not valid JSON. Return ONLY compact JSON ' +
                      '{ "scenes": { "<id>": { "html": "...", "tweens": [] } } } ' +
                      `for ids: ${batchIds.join(', ')}. Keep src on every <img>. No markdown.`,
                  },
                ];
          try {
            const raw = await runner(req, { log, signal, maxTokens });
            batchOut = parseScenes(raw);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            log(`new-html: batch ${batchIds.join(', ')} parse failed (${err.message}); ${attempt === 0 ? 'retrying' : 'giving up'}`);
          }
        }
        if (!batchOut) throw lastErr;
        Object.assign(reviewed, batchOut);
      }
      source = complete ? 'injected' : settings.provider;
    } catch (err) {
      if (err instanceof ApexError) throw err;
      throw new ApexError(err.message || String(err), {
        code: err.code || 'bad_llm',
        path: 'new-html',
        rule: err.rule || 'llm',
        hint: err.hint,
      });
    }
  }

  const merged = mergeReviewedScenes(scenesIn, reviewed, {
    log: (line) => log(String(line).replace(/^review-html:/, 'new-html:')),
  });
  log(`new-html: accepted ${merged.updated}, kept original layout ${merged.kept}`);
  if (!merged.updated) {
    log('new-html: no LLM rearrangements accepted — packing original scenes');
  }

  const paths = projectPaths(projectRoot);
  const stage = resolveNewHtmlStage({ size: project.video?.size });
  const size = { width: stage.width, height: stage.height };
  const newScenesPath = path.join(paths.root, 'new-html-scenes.json');
  const newHtmlPath = path.join(paths.root, 'new-html.html');
  const projectName = path.basename(paths.root);

  const scenesOnly = {};
  for (const id of freeformIds) {
    const sc = merged.scenes[id];
    if (!sc || !isFreeformScene(sc)) continue;
    const orig = scenesIn[id] || project.scenes[id] || {};
    // Persist undistorted image styles so Adopt / viewer don't reintroduce stretch.
    const restored = restoreMissingImgSrcs(
      sanitizeSceneHtml(sc.html) || sc.html,
      orig.html,
      orig.image || sc.image,
    );
    scenesOnly[id] = {
      ...sc,
      html: packPptLayoutHtml(undistortImgStylesInHtml(restored), stage),
    };
  }

  const scenesText = JSON.stringify(scenesOnly, null, 2) + '\n';
  fs.writeFileSync(newScenesPath, scenesText);

  const htmlDoc = buildNewHtmlDocument({
    title: project.video?.title,
    theme: project.video?.theme,
    lang: project.video?.lang,
    width: size.width,
    height: size.height,
    scenes: scenesOnly,
    order: freeformIds,
    // When opened via UI (`/api/projects/:name/new-html`), resolve photos through the assets route.
    assetBase: `/api/projects/${encodeURIComponent(projectName)}/assets/`,
  });
  fs.writeFileSync(newHtmlPath, htmlDoc);

  log(`new-html: wrote ${path.basename(newHtmlPath)} (${freeformIds.length} slide(s))`);
  log(`new-html: wrote ${path.basename(newScenesPath)} (scenes.json untouched)`);

  // Sanity: fingerprints still match originals for accepted scenes.
  let fingerprintOk = 0;
  for (const id of freeformIds) {
    const orig = project.scenes[id];
    const next = scenesOnly[id];
    if (!orig || !next) continue;
    if (visibleTextFingerprint(orig.html) === visibleTextFingerprint(next.html)) {
      fingerprintOk += 1;
    }
    const a = harvestImgSrcs(orig.html).join('\n');
    const b = harvestImgSrcs(next.html).join('\n');
    if (a && b && a !== b) {
      log(`new-html: warning — ${id} img src mismatch after merge`);
    }
  }

  // Build timeline scenes for the preview modal (id/start/dur format).
  const timelineScenes = freeformIds.map((id, i) => ({
    id,
    start: i * 10, // Each scene gets 10 seconds for preview navigation
    dur: 10,
  }));

  return {
    ok: true,
    source,
    updated: merged.updated,
    kept: merged.kept,
    freeformCount: freeformIds.length,
    fingerprintOk,
    newHtmlPath,
    newHtmlFile: 'new-html.html',
    newScenesPath,
    newScenesFile: 'new-html-scenes.json',
    scenes: scenesText,
    timelineScenes,
    width: size.width,
    height: size.height,
  };
}

function readNewHtmlScenesFile(projectRoot) {
  const paths = projectPaths(projectRoot);
  const newScenesPath = path.join(paths.root, 'new-html-scenes.json');
  if (!fs.existsSync(newScenesPath)) return { path: newScenesPath, scenes: null };
  let incoming;
  try {
    incoming = JSON.parse(fs.readFileSync(newScenesPath, 'utf8'));
  } catch (e) {
    throw new ApexError(`new-html-scenes.json is not valid JSON: ${e.message}`, {
      code: 'bad_json',
      path: 'new-html-scenes.json',
      rule: 'json',
    });
  }
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    throw new ApexError('new-html-scenes.json must be a scenes object', {
      code: 'bad_json',
      path: 'new-html-scenes.json',
      rule: 'object',
    });
  }
  return { path: newScenesPath, scenes: incoming };
}

/** Normalize New HTML scene map (strip opacity:0 leftovers + pack PPT boxes). */
export function normalizeNewHtmlScenes(incoming, stage) {
  const resolved = stage || resolveNewHtmlStage({ size: '16:9' });
  const normalized = {};
  for (const [id, sc] of Object.entries(incoming || {})) {
    if (!sc || typeof sc !== 'object') continue;
    const html = finalizeNewHtmlSceneHtml(sc.html, { stage: resolved });
    if (!html) continue;
    normalized[id] = {
      ...sc,
      html,
      ...(Array.isArray(sc.tweens) ? { tweens: sc.tweens } : {}),
    };
  }
  return normalized;
}

/**
 * Rebuild the multi-slide viewer from new-html-scenes.json with current CSS.
 * Returns null when the sidecar is missing.
 */
export function renderNewHtmlPageFromProject(projectRoot) {
  const project = loadProject(projectRoot);
  const { scenes: incoming } = readNewHtmlScenesFile(projectRoot);
  if (!incoming) return null;
  const stage = resolveNewHtmlStage({ size: project.video?.size });
  const normalized = normalizeNewHtmlScenes(incoming, stage);
  const ids = Object.keys(project.scenes || {}).filter((id) => normalized[id]);
  if (!ids.length) {
    const fallback = Object.keys(normalized);
    if (!fallback.length) return null;
    ids.push(...fallback);
  }
  const projectName = path.basename(project.paths.root);
  return buildNewHtmlDocument({
    title: project.video?.title,
    theme: project.video?.theme,
    lang: project.video?.lang,
    width: stage.width,
    height: stage.height,
    scenes: normalized,
    order: ids,
    assetBase: `/api/projects/${encodeURIComponent(projectName)}/assets/`,
  });
}

/**
 * Compare live Free-form HTML vs new-html-scenes.json.
 * @returns {{ status: 'missing'|'ready'|'adopted'|'partial', hasNewHtml: boolean, matched: number, total: number, readyIds: string[], matchedIds: string[] }}
 */
export function getNewHtmlAdoptStatus(projectRoot) {
  const project = loadProject(projectRoot);
  const freeformIds = Object.entries(project.scenes || {})
    .filter(([, s]) => isFreeformScene(s))
    .map(([id]) => id);
  const { scenes: incoming } = readNewHtmlScenesFile(projectRoot);
  if (!incoming) {
    return {
      status: 'missing',
      hasNewHtml: false,
      matched: 0,
      total: freeformIds.length,
      readyIds: [],
      matchedIds: [],
      label: 'No New HTML yet — run New HTML first',
    };
  }
  const stage = resolveNewHtmlStage({ size: project.video?.size });
  const normalized = normalizeNewHtmlScenes(incoming, stage);
  const readyIds = [];
  const matchedIds = [];
  for (const id of freeformIds) {
    const cand = normalized[id];
    if (!cand || !isFreeformScene(cand)) continue;
    readyIds.push(id);
    const live = project.scenes[id];
    const liveRaw = String(live?.html || '').trim();
    const liveHtml = finalizeNewHtmlSceneHtml(liveRaw, { stage });
    const reconciledHtml = reconcileNewHtmlAdoptScene(live, cand, stage).incomingHtml;
    if (
      liveRaw &&
      (liveRaw === cand.html ||
        liveRaw === reconciledHtml ||
        liveHtml === cand.html ||
        liveHtml === reconciledHtml)
    ) {
      matchedIds.push(id);
    }
  }
  const total = readyIds.length;
  const matched = matchedIds.length;
  let status = 'ready';
  let label = `New HTML ready to adopt (${total} scene${total === 1 ? '' : 's'})`;
  if (total === 0) {
    status = 'missing';
    label = 'New HTML file has no matching free-form scenes';
  } else if (matched === total) {
    status = 'adopted';
    label = `New HTML adopted (${matched}/${total} scene${total === 1 ? '' : 's'})`;
  } else if (matched > 0) {
    status = 'partial';
    label = `New HTML partly adopted (${matched}/${total}) — click to finish`;
  }
  return {
    status,
    hasNewHtml: true,
    matched,
    total,
    readyIds,
    matchedIds,
    label,
  };
}

/**
 * Adopt new-html-scenes.json into live scenes.json (Free-form HTML), then recompile preview.
 * Strips GSAP start-state opacity leftovers so the preview editor can see blocks.
 */
export function adoptNewHtmlIntoScenes(projectRoot, { log = () => {} } = {}) {
  const { path: newScenesPath, scenes: incoming } = readNewHtmlScenesFile(projectRoot);
  if (!incoming) {
    throw new ApexError('new-html-scenes.json not found', {
      code: 'missing_file',
      path: 'new-html-scenes.json',
      rule: 'required_file',
      hint: 'Run New HTML first, then Adopt New HTML from the Free-form HTML preview.',
    });
  }

  const project = loadProject(projectRoot);
  const stage = resolveNewHtmlStage({ size: project.video?.size });
  const normalized = normalizeNewHtmlScenes(incoming, stage);
  const freeformIds = Object.entries(project.scenes || {})
    .filter(([, s]) => isFreeformScene(s))
    .map(([id]) => id);
  if (!freeformIds.length) {
    throw new ApexError('no free-form HTML scenes to update', {
      code: 'no_freeform',
      path: 'scenes.json',
      rule: 'html',
    });
  }

  const beforeStatus = getNewHtmlAdoptStatus(projectRoot);
  if (beforeStatus.status === 'adopted') {
    log(`adopt-new-html: already adopted (${beforeStatus.matched}/${beforeStatus.total})`);
    const preview = compileHtmlPreview(project, { log });
    const scenesText = JSON.stringify(project.scenes, null, 2) + '\n';
    return {
      ok: true,
      alreadyAdopted: true,
      updated: 0,
      kept: beforeStatus.total,
      adoptStatus: beforeStatus,
      scenes: scenesText,
      previewUrl: preview.previewUrl,
      previewDir: preview.previewDir,
      timelineScenes: preview.scenes,
      width: preview.width,
      height: preview.height,
      duration: preview.duration,
    };
  }

  const liveForMerge = { ...project.scenes };
  const incomingForMerge = { ...normalized };
  for (const id of freeformIds) {
    const rec = reconcileNewHtmlAdoptScene(project.scenes[id], normalized[id], stage);
    liveForMerge[id] = { ...project.scenes[id], html: rec.liveHtml };
    if (normalized[id]) {
      incomingForMerge[id] = {
        ...normalized[id],
        html: rec.incomingHtml || normalized[id].html,
      };
    }
  }

  const merged = mergeReviewedScenes(liveForMerge, incomingForMerge, {
    log: (line) => log(String(line).replace(/^review-html:/, 'adopt-new-html:')),
  });
  if (!merged.updated) {
    throw new ApexError('nothing to adopt — no accepted New HTML scenes', {
      code: 'bad_layout',
      path: path.basename(newScenesPath),
      rule: 'merge',
      hint: 'New HTML may have drifted text/images versus Free-form HTML.',
    });
  }

  // Keep rejected scenes as they were on disk; write accepted New HTML layouts.
  const written = { ...project.scenes };
  for (const id of freeformIds) {
    const candHtml = sanitizeSceneHtml(incomingForMerge[id]?.html) || incomingForMerge[id]?.html;
    const next = merged.scenes[id];
    if (!next || !candHtml || next.html !== candHtml) continue;
    written[id] = {
      ...project.scenes[id],
      html: next.html,
      ...(Array.isArray(next.tweens) ? { tweens: next.tweens } : {}),
      ...(next.motion && typeof next.motion === 'object' ? { motion: next.motion } : {}),
    };
    if (project.scenes[id]?.image) written[id].image = project.scenes[id].image;
  }

  const paths = projectPaths(projectRoot);
  const scenesText = JSON.stringify(written, null, 2) + '\n';
  fs.writeFileSync(paths.scenes, scenesText);
  log(`adopt-new-html: wrote scenes.json (${merged.updated} scene(s) updated)`);

  const fresh = loadProject(projectRoot);
  log('adopt-new-html: recompiling Free-form HTML preview…');
  const preview = compileHtmlPreview(fresh, { log });
  const adoptStatus = getNewHtmlAdoptStatus(projectRoot);

  return {
    ok: true,
    alreadyAdopted: false,
    updated: merged.updated,
    kept: merged.kept,
    adoptStatus,
    scenes: scenesText,
    previewUrl: preview.previewUrl,
    previewDir: preview.previewDir,
    timelineScenes: preview.scenes,
    width: preview.width,
    height: preview.height,
    duration: preview.duration,
  };
}
