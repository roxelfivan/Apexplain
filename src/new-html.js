/**
 * New HTML: separate LLM agent that reads current free-form scenes (Review deliverable)
 * and writes a rearranged multi-slide HTML file — same words/images, new size/position.
 * Does not overwrite scenes.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ApexError } from './errors.js';
import { isFreeformScene, sanitizeSceneHtml } from './hyperframes/freeform.js';
import {
  FREEFORM_CLASSES,
  freeformPatternGuidance,
} from './hyperframes/creative-classes.js';
import { creativeCompositionCss } from './hyperframes/creative-css.js';
import { llmMaxOutputTokens } from './generate.js';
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

function useStubLlm() {
  return process.env.APEXPLAIN_LLM === 'mock';
}

function scenesPayloadForPrompt(scenes) {
  const out = {};
  for (const [id, scene] of Object.entries(scenes || {})) {
    if (!isFreeformScene(scene)) continue;
    out[id] = {
      html: scene.html,
      tweens: Array.isArray(scene.tweens) ? scene.tweens : [],
      ...(scene.image ? { image: scene.image } : {}),
      ...(scene.motion && typeof scene.motion === 'object' ? { motion: scene.motion } : {}),
    };
  }
  return out;
}

/** Instruction prompt for the New HTML rearrange agent (exported for tests / docs). */
export function buildNewHtmlMessages({ title, lang, theme, size, scenes }) {
  const payload = scenesPayloadForPrompt(scenes);
  const ids = Object.keys(payload);
  const classList = FREEFORM_CLASSES.join(', ');
  const guidance = freeformPatternGuidance();
  const stage =
    size === '9:16'
      ? '1080×1920 portrait stage (safe content area inside ~7% margin)'
      : '1920×1080 landscape stage (safe content area inside ~7% margin)';
  return [
    {
      role: 'system',
      content:
        'You are a separate layout agent for Apexplain HyperFrames free-form HTML. ' +
        'You read the Review Free-form HTML deliverable and produce a NEW arrangement for every scene. ' +
        'Same words and images; different size/position/composition. ' +
        'Layouts must fit the fixed pixel stage, stay fully inside the safe area, and use high-contrast theme colours. ' +
        'Return JSON only.',
    },
    {
      role: 'user',
      content: [
        `Project: ${title || 'explainer'}`,
        `lang=${lang || 'en'} theme=${theme || 'studio'} size=${size || '16:9'}`,
        `Stage: ${stage}`,
        '',
        '## Goal',
        'For EVERY scene id below, rewrite html (+ tweens) into a completely separate new layout:',
        '- Identical visible text (every character / punctuation).',
        '- Identical <img> set and src values (no add / remove / reorder of images).',
        '- Clearly different composition (not a 1–2% nudge or class rename).',
        '- Prefer a different FREEFORM pattern when the same components still fit (card-row ↔ split ↔ gap-row ↔ flow-row, etc.).',
        '',
        '## Hard bounds (must not violate)',
        '1. Everything stays inside the safe stage — no overflow, no clipping off the frame.',
        '2. If using absolute left/top/width/height (% or px): left/top ≥ 0; left+width ≤ 100%; top+height ≤ 100%; keep ~6–8% margin from edges.',
        '3. Prefer flex/grid pattern rows (card-row / split / gap-row) sized to content over stacking so much that the column exceeds stage height.',
        '4. Cap hero/card images so a row of photos + labels still fits (avoid huge intrinsic heights that push chips/footers off-stage).',
        '5. Cards/panels/chips must fully contain their labels — no glyph hanging outside the component box.',
        '6. Dense scenes: tighten gap, shrink non-hero type slightly, or switch to a wider multi-column pattern — do not spill past the bottom.',
        '',
        '## Colour / contrast',
        '7. Theme is "' +
          (theme || 'studio') +
          '". Use semantic classes only for colour (ink / muted / earth / sun / warn / badge / em).',
        '8. Never use light/near-white text on the cream/studio stage, and never dark-on-dark for dark theme.',
        '9. Do not set inline color/#hex that fights the theme. Headlines/body = readable ink; secondary = muted; accents via earth/sun/em/badge.',
        '10. Static viewers show the final frame — assume no GSAP yet, so contrast must work with full opacity.',
        '',
        '## Motion / markup hygiene',
        '11. Do NOT bake opacity:0, visibility:hidden, or autoAlpha into inline style — put entrance states only in tweens.from / tweens.to.',
        '12. Update tweens when selectors change; keep sentence-locked reveals ("sentence": N).',
        '13. May use inline left/top/width/font-size for deliberate placement; prefer allowed classes for structure and colour.',
        '14. Scene-inner markup only: div / span / h1 / h2 / p / img — no script/iframe/button/form.',
        '',
        '## Forbidden',
        '- Changing, adding, or removing on-screen words',
        '- Changing image src values or dropping images',
        '- Returning the same layout with only trivial class tweaks',
        '- Inline opacity:0 / visibility:hidden (tweens.from only)',
        '- Elements overflowing or clipped by the stage edge',
        '- Low-contrast text (e.g. light grey/white on cream, or ink washed to near-background)',
        '- Labels overflowing their card/panel/chip box',
        '',
        'Allowed classes:',
        classList,
        '',
        guidance,
        '',
        'Return JSON exactly:',
        '{ "scenes": { "<id>": { "html": "...", "tweens": [ ... ] } } }',
        `Only include these scene ids: ${ids.join(', ')}`,
        '',
        'CURRENT free-form scenes (Review Free-form HTML deliverable — rearrange these):',
        JSON.stringify({ scenes: payload }, null, 2),
      ].join('\n'),
    },
  ];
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
  /* Page chrome is light-on-dark; stage must re-establish ink on cream. */
  color: var(--ink);
}
.slide-canvas .scene {
  position: absolute;
  inset: 0;
  visibility: visible !important;
  opacity: 1 !important;
  color: var(--ink);
}
.slide-canvas .scene-inner {
  /* Avoid center+clip (tall stacks lose top and bottom). */
  justify-content: flex-start !important;
  gap: 22px !important;
  overflow: hidden;
  color: var(--ink);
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
.slide-canvas .quote-attr {
  color: var(--ink);
  -webkit-text-fill-color: currentColor;
}
.slide-canvas .kicker,
.slide-canvas .sub,
.slide-canvas .quote-attr {
  color: var(--muted);
}
.slide-canvas .value,
.slide-canvas .claim {
  color: var(--earth);
}
.slide-canvas .headline,
.slide-canvas .sub,
.slide-canvas .value,
.slide-canvas .quote-text,
.slide-canvas .kicker {
  overflow-wrap: anywhere;
  word-break: break-word;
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
/* Cap heroes so card rows don't blow past the stage before fitZoom. */
.slide-canvas .asset-img,
.slide-canvas .hero-asset {
  max-height: 240px;
  width: 100%;
  object-fit: cover;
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
  <title>${escapeHtml(title || 'New HTML')} — rearranged free-form slides</title>
  <style>
${creative}
  </style>
</head>
<body class="new-html-viewer">
  <h1>${escapeHtml(title || 'New HTML')}</h1>
  <p class="meta">Rearranged free-form slides · ${ids.length} screen(s) · ${w}×${h} · same words &amp; images, new size/position · fixed stage scaled to fit</p>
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
  function fitInner(inner) {
    if (!inner) return;
    inner.style.zoom = '1';
    var z = 1;
    for (var step = 0; step < 10; step++) {
      var o = overflowPx(inner);
      var scrollPad = Math.max(0, inner.scrollHeight - inner.clientHeight);
      var overY = Math.max(o.y, scrollPad);
      if (overY <= 2 && o.x <= 2) break;
      var have = Math.max(1, inner.clientHeight);
      var need = have + overY;
      var next = Math.max(0.45, Math.min(z * 0.98, (have * 0.88) / need));
      if (Math.abs(next - z) < 0.003) {
        z = Math.max(0.45, z * 0.96);
        inner.style.zoom = String(Number(z.toFixed(3)));
        break;
      }
      z = next;
      inner.style.zoom = String(Number(z.toFixed(3)));
    }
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
      fitInner(inner);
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
      log(`new-html: rearranging ${freeformIds.length} free-form scene(s)…`);
      const messages = buildNewHtmlMessages({
        title: project.video?.title,
        lang: project.video?.lang,
        theme: project.video?.theme,
        size: project.video?.size,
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
    if (sc && isFreeformScene(sc)) scenesOnly[id] = sc;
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

/** Normalize New HTML scene map (strip opacity:0 leftovers). */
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
