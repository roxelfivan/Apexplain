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
  };
}

/** Instruction prompt for the New HTML move/resize agent (exported for tests / docs). */
export function buildNewHtmlMessages({ title, lang, theme, size, width, height, scenes }) {
  const payload = scenesPayloadForPrompt(scenes);
  const ids = Object.keys(payload);
  const classList = FREEFORM_CLASSES.join(', ');
  const stage = resolveNewHtmlStage({ size, width, height });
  const type = resolveCreativeScale(stage.width, stage.height);
  return [
    {
      role: 'system',
      content:
        'You are a presentation layout agent for Apexplain HyperFrames free-form HTML. ' +
        'Your only job is to MOVE and RESIZE existing text and images into a clean PPT-style slide. ' +
        'Keep the same DOM tree, words, images, classes, and nesting — change inline size/position only. ' +
        `Fit the fixed ${stage.width}×${stage.height}px (${stage.aspect}) stage: full safe width, readable type, clearly visible photos. ` +
        'Never mix CSS grid with absolute positioning on the same scene. Return JSON only.',
    },
    {
      role: 'user',
      content: [
        `Project: ${title || 'explainer'}`,
        `lang=${lang || 'en'} theme=${theme || 'studio'} size=${stage.sizeLabel}`,
        '',
        '## Slide geometry (hard — design inside these pixels)',
        `- Full frame (video canvas): ${stage.width}×${stage.height}px · aspect ${stage.aspect} · ${stage.orient}`,
        `- Stage padding / safe margin: ${stage.margin}px on every side (~7% of the short edge)`,
        `- Safe content box (.scene-inner): ${stage.innerWidth}×${stage.innerHeight}px — ALL markup lives here`,
        `- Coordinate origin: top-left of .scene-inner (0,0). X grows right to ${stage.innerWidth}; Y grows down to ${stage.innerHeight}.`,
        `- Absolute CSS px: left/top/width/height must keep every box inside ` +
          `[0 … ${stage.innerWidth}] × [0 … ${stage.innerHeight}] ` +
          `(left ≥ 0, top ≥ 0, left+width ≤ ${stage.innerWidth}, top+height ≤ ${stage.innerHeight}).`,
        `- Percent sizes are % of the ${stage.innerWidth}×${stage.innerHeight} content box, not the outer ${stage.width}×${stage.height} frame.`,
        '- Do not invent a different aspect ratio or taller/wider canvas.',
        '',
        '## Goal (PPT slide — move / resize only)',
        'For EVERY scene id below, adjust layout so it reads like a proper presentation slide:',
        '- Identical visible text (every character / punctuation).',
        '- Identical <img> set and src values (no add / remove / reorder of images).',
        '- Keep the SAME element tree: same tags, classes, nesting, data-* hooks, and img nodes.',
        '- ONLY change inline layout styles: position, left, top, width, height, max-width, max-height, ' +
          'font-size, flex / align-self / gap / justify-content / align-items, ' +
          'display (flex|grid|block), grid-template-*/grid-column/grid-row when using grid, z-index, text-align.',
        '- Do NOT switch FREEFORM patterns, wrap/unwrap nodes, rename classes, or invent new markup.',
        '- Aim for a polished PPT look: clear hierarchy, balanced gaps, aligned edges, generous readable type, images sized to support (not dominate or crush) the copy.',
        '',
        '## Layout model (one mode per scene — never mix)',
        '- Prefer absolute PPT placement: position:absolute + left/top/width/height on blocks (origin = .scene-inner).',
        '- OR keep flow via existing .split / .gap-row / .card-row / .flow-row (flex or grid) and size with width/flex/gap only.',
        '- NEVER combine display:grid / grid-template-* with position:absolute on descendants — absolute children leave the grid, overlap, and look like missing images.',
        '- If you use grid-column / grid-row: children stay position:relative or static; size them with % / fr / stretch — no left/top px on those nodes.',
        '- Pick one mode and stay consistent for the whole scene.',
        '',
        '## Full-width slide use (hard)',
        `- Top-level .split / .gap-row / .card-row / .flow-row / .photo-row must span the full safe width (~${stage.innerWidth}px or width:100%).`,
        '- Do not cluster content into a narrow band that leaves a large empty stage side (rough guide: unused horizontal free space < ~20% of the safe width).',
        '- Multi-column slides: columns share the full width (e.g. ~40/60 or 50/50). Photos fill their column or a full-width band — never a postage-stamp while empty stage remains.',
        '',
        '## Type / size floors (sufficient font size)',
        `- Headline / title text: font-size ≥ ${type.headlineMin}px (prefer ~${type.headline}px).`,
        `- Sub / body / card claims: font-size ≥ ${type.body}px.`,
        `- Labels / chips / kickers: font-size ≥ ${type.label}px.`,
        `- Big numbers / stats: font-size ≥ ${type.stat}px when those roles exist.`,
        '- Prefer enlarging undersized type over shrinking. Never make body/title hard to read from a slide distance.',
        '',
        '## Images (visible + no distortion)',
        '- Preserve each image’s natural aspect ratio — never stretch or squash the bitmap.',
        '- Photos must stay clearly visible: a side column typically ≥ ~28% of safe width, or a full-width band ≥ ~220px tall.',
        '- Preferred: width (or max-width) in px + height:auto + object-fit:contain.',
        '- If you set both width AND height on a photo box, use object-fit:cover (crop) — never object-fit:fill / stretch.',
        '- Emoji (.emoji): keep square — same px for width and height (or width only + height: auto); object-fit:contain.',
        '- Shrink photos before shrinking title/body below the floors above — but do not shrink photos into near-invisible strips.',
        '',
        '## Hard bounds (must not violate)',
        `1. Everything stays inside the ${stage.innerWidth}×${stage.innerHeight}px safe content box — no overflow, no clipping off the frame.`,
        `2. Absolute left/top/width/height in px: left+width ≤ ${stage.innerWidth}; top+height ≤ ${stage.innerHeight}; keep a little air from the edges.`,
        '3. Spread or tighten spacing with left/top/width — do not rebuild the structure to "fix" overflow.',
        '4. Cards/panels/chips must fully contain their labels — no glyph hanging outside the component box.',
        '5. Dense scenes: reduce gaps / image size first; keep fonts at or above the floors.',
        '',
        '## Colour / contrast',
        '6. Theme is "' +
          (theme || 'studio') +
          '". Keep existing colour classes; do not fight the theme with new inline color/#hex.',
        '7. Never introduce light/near-white text on the cream/studio stage, or dark-on-dark for dark theme.',
        '8. Headlines/body stay readable ink; secondary stays muted.',
        '9. Static viewers show the final frame — assume no GSAP yet, so contrast must work with full opacity.',
        '',
        '## Motion / markup hygiene',
        '10. Do NOT bake opacity:0, visibility:hidden, or autoAlpha into inline style — entrance states stay in tweens.from / tweens.to only.',
        '11. Prefer keeping existing tweens unchanged (selectors stay the same when the tree is preserved).',
        '12. Scene-inner markup only: reuse the given nodes — no script/iframe/button/form, no new decorative elements.',
        '',
        '## Forbidden',
        '- Changing, adding, or removing on-screen words',
        '- Changing image src values or dropping images',
        '- Changing tag structure, class names, or nesting (no pattern swap)',
        '- Adding new text/image nodes that were not in the input',
        '- Mixing display:grid with position:absolute on grid children / descendants',
        '- Leaving large empty horizontal bands while content is clustered on one side',
        '- Stretching/squashing images (object-fit:fill, or mismatched width×height without cover)',
        '- Tiny / near-invisible photos when stage width is still free',
        '- Inline opacity:0 / visibility:hidden (tweens.from only)',
        `- Elements overflowing or clipped beyond the ${stage.innerWidth}×${stage.innerHeight}px content box`,
        `- Font sizes below the floors (headline < ${type.headlineMin}px, body < ${type.body}px, label < ${type.label}px)`,
        '- Low-contrast text',
        '- Labels overflowing their card/panel/chip box',
        '',
        'Existing classes you may see (do not rename):',
        classList,
        '',
        'Return JSON exactly:',
        '{ "scenes": { "<id>": { "html": "...", "tweens": [ ... ] } } }',
        `Only include these scene ids: ${ids.join(', ')}`,
        '',
        'CURRENT free-form scenes (move/resize these into PPT-style slides):',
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
      const body = prepareStaticSceneHtml(sc.html, { assetBase });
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

  const settings = loadLlmSettings();
  let reviewed = null;
  let source = 'mock';

  if (useStubLlm() && !complete) {
    log('new-html: APEXPLAIN_LLM=mock — synthetic rearrange');
    reviewed = mockRearrangeScenes(project.scenes);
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
          `safe content ${stage.innerWidth}×${stage.innerHeight}px`,
      );
      const messages = buildNewHtmlMessages({
        title: project.video?.title,
        lang: project.video?.lang,
        theme: project.video?.theme,
        size: project.video?.size,
        width: stage.width,
        height: stage.height,
        scenes: project.scenes,
      });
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
      const raw = await runner(messages, { log, signal, maxTokens });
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
      reviewed =
        parsed?.scenes && typeof parsed.scenes === 'object'
          ? parsed.scenes
          : parsed && typeof parsed === 'object' && !parsed.script
            ? parsed
            : null;
      if (!reviewed) {
        throw new ApexError('New HTML agent returned no scenes object', {
          code: 'bad_llm',
          path: 'new-html',
          rule: 'json',
          hint: 'Retry New HTML.',
        });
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

  const merged = mergeReviewedScenes(project.scenes, reviewed, {
    log: (line) => log(String(line).replace(/^review-html:/, 'new-html:')),
  });
  log(`new-html: accepted ${merged.updated}, kept original layout ${merged.kept}`);

  if (!merged.updated) {
    throw new ApexError('New HTML agent did not produce any accepted rearrangements', {
      code: 'bad_llm',
      path: 'new-html',
      rule: 'merge',
      hint: 'Text or image src may have drifted; retry. scenes.json was not modified.',
    });
  }

  const paths = projectPaths(projectRoot);
  const size = project.video?.size === '9:16' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  const newScenesPath = path.join(paths.root, 'new-html-scenes.json');
  const newHtmlPath = path.join(paths.root, 'new-html.html');
  const projectName = path.basename(paths.root);

  const scenesOnly = {};
  for (const id of freeformIds) {
    const sc = merged.scenes[id];
    if (!sc || !isFreeformScene(sc)) continue;
    // Persist undistorted image styles so Adopt / viewer don't reintroduce stretch.
    scenesOnly[id] = {
      ...sc,
      html: undistortImgStylesInHtml(sanitizeSceneHtml(sc.html) || sc.html),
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

/** Normalize New HTML scene map (strip opacity:0 leftovers + undistort images). */
export function normalizeNewHtmlScenes(incoming) {
  const normalized = {};
  for (const [id, sc] of Object.entries(incoming || {})) {
    if (!sc || typeof sc !== 'object') continue;
    const html = prepareStaticSceneHtml(sc.html);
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
  const normalized = normalizeNewHtmlScenes(incoming);
  const ids = Object.keys(project.scenes || {}).filter((id) => normalized[id]);
  if (!ids.length) {
    const fallback = Object.keys(normalized);
    if (!fallback.length) return null;
    ids.push(...fallback);
  }
  const stage = resolveNewHtmlStage({ size: project.video?.size });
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
  const normalized = normalizeNewHtmlScenes(incoming);
  const readyIds = [];
  const matchedIds = [];
  for (const id of freeformIds) {
    const cand = normalized[id];
    if (!cand || !isFreeformScene(cand)) continue;
    readyIds.push(id);
    const live = project.scenes[id];
    const liveHtml = prepareStaticSceneHtml(live?.html || '');
    if (liveHtml && liveHtml === cand.html) matchedIds.push(id);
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

  const normalized = normalizeNewHtmlScenes(incoming);

  const project = loadProject(projectRoot);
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

  const merged = mergeReviewedScenes(project.scenes, normalized, {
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

  const paths = projectPaths(projectRoot);
  const scenesText = JSON.stringify(merged.scenes, null, 2) + '\n';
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
