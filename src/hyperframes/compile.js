/**
 * Compile apexplain project + measured timeline → self-contained HyperFrames HTML.
 * Default visual: creative kinetic (leap-creative style). Opt into slides via video.visual="slides".
 */
import fs from 'node:fs';
import path from 'node:path';
import { formatCaptionText, sceneSpeakerIds } from '../captions.js';
import { chromeGeometry, resolveChapters } from '../chrome.js';
import { resolveMotion } from '../motion.js';
import { createFrameContext } from '../engine.js';
import { isEmojiImageRef, resolveTwemojiRef } from '../twemoji.js';
import { gsapVendorPath } from './paths.js';
import { collectSoftTargets, renderLayoutHtml } from './html-layouts.js';
import { renderCreativeScene } from './creative-layouts.js';
import { planCreativeSceneAnims } from './creative-anim.js';
import { harvestAssetSrcsFromHtml } from '../assets.js';
import {
  isFreeformScene,
  planFreeformAnims,
  wrapFreeformBody,
} from './freeform.js';
import { collectProjectReadingHoldWarnings } from './reading-hold.js';
import { compositionCss } from './theme-css.js';
import { creativeCompositionCss, resolveCreativeScale } from './creative-css.js';
import { loadHyperuiUtilitiesCss } from '../hyperui.js';
import { esc, escAttr } from './escape.js';
import { resolveVisualMode } from './visual.js';

export { resolveVisualMode } from './visual.js';

// #region agent log
/** Debug: estimate free-form content height vs safe area (session fd11f8). */
function debugEstimateFreeformFit(sceneId, html, { width, height, safe }) {
  const s = resolveCreativeScale(width, height);
  const h = String(html || '');
  const counts = {
    flowNodes: (h.match(/flow-node/g) || []).length,
    flowRows: (h.match(/flow-row/g) || []).length,
    cards: (h.match(/class=["']card["']/g) || []).length,
    panels: (h.match(/class=["']panel["']/g) || []).length,
    headlines: (h.match(/class=["'][^"']*headline/g) || []).length,
    kickers: (h.match(/class=["'][^"']*kicker/g) || []).length,
    callouts: (h.match(/callout|alert/g) || []).length,
    subs: (h.match(/class=["'][^"']*\bsub\b/g) || []).length,
    imgs: (h.match(/<img\b/gi) || []).length,
    heroes: (h.match(/hero-asset/g) || []).length,
  };
  const longestNodeText = Math.max(
    0,
    ...[...h.matchAll(/<div class="flow-node"[^>]*>([\s\S]*?)<\/div>/g)].map((m) =>
      String(m[1] || '')
        .replace(/<[^>]+>/g, '')
        .trim().length,
    ),
    ...[...h.matchAll(/<(?:p|h3)[^>]*>([\s\S]*?)<\/(?:p|h3)>/g)].map((m) =>
      String(m[1] || '')
        .replace(/<[^>]+>/g, '')
        .trim().length,
    ),
  );
  // Rough vertical budget: type + gaps + hero + one row of boxes per flow-row/card-row.
  const headerH =
    counts.kickers * (s.kicker * 1.4 + s.gap) +
    counts.headlines * (s.headline * 1.2 + s.gap) +
    counts.subs * (s.sub * 1.4 + s.gap) +
    counts.callouts * (s.callout * 1.5 + s.padY * 2 + s.gap);
  const heroH = counts.heroes * (s.assetHeroMaxH + s.gap) + Math.max(0, counts.imgs - counts.heroes) * (s.asset + s.gap);
  const rowCount = Math.max(counts.flowRows, counts.cards || counts.panels ? 1 : 0, 0);
  const boxLineH = s.body * 1.35;
  const boxH = s.padY * 2 + boxLineH * 2 + s.badge * 1.4 + s.u * 1.4;
  const rowsH = Math.max(counts.flowRows, 1) * (boxH + s.gapLg) + (counts.cards || counts.panels ? boxH + s.gap : 0);
  // Prefer measured row count from flow-rows; if card-row of imgs above flow, add that.
  const imgRowH = counts.imgs >= 2 && counts.flowRows ? s.assetHeroMaxH * 0.55 + s.gap : 0;
  const estimated = Math.round(headerH + heroH + imgRowH + rowsH);
  const safeH = safe?.h ?? height - (safe?.margin ?? 0) * 2;
  const overflowPx = estimated - safeH;
  const nodeWidthBudget =
    counts.flowNodes > 0
      ? Math.floor((safe?.w ?? width) / Math.max(3, Math.ceil(counts.flowNodes / Math.max(1, counts.flowRows))))
      : safe?.w ?? width;
  const charsFitAtBody = Math.max(1, Math.floor(nodeWidthBudget / (s.body * 0.95)));
  const panelLike =
    counts.panels + counts.cards + counts.flowNodes + (h.match(/step-item/g) || []).length;
  const density =
    overflowPx > safeH * 0.55 || panelLike >= 6 || counts.heroes >= 3
      ? 'packed'
      : overflowPx > 0 || panelLike >= 4 || counts.heroes >= 2
        ? 'compact'
        : 'normal';
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': 'fd11f8' },
    body: JSON.stringify({
      sessionId: 'fd11f8',
      runId: 'post-fix',
      hypothesisId: 'A',
      location: 'compile.js:debugEstimateFreeformFit',
      message: 'freeform fit estimate',
      data: {
        sceneId,
        density,
        frame: { width, height, safeH, safeW: safe?.w, margin: safe?.margin },
        scale: {
          body: s.body,
          headline: s.headline,
          padY: s.padY,
          padX: s.padX,
          assetHeroMaxH: s.assetHeroMaxH,
          gap: s.gap,
          gapLg: s.gapLg,
        },
        counts: { ...counts, panelLike },
        longestNodeText,
        charsFitAtBody,
        textMayOverflowBox: longestNodeText > charsFitAtBody,
        estimatedContentH: estimated,
        overflowPx,
        overflowsSafe: overflowPx > 0,
      },
      timestamp: Date.now(),
    }),
  }).catch(() => {});
  // Fit zoom: shrink whole scene uniformly when stacked content exceeds safe height.
  const fitZoom =
    estimated > 0 && overflowPx > 0
      ? Math.max(0.55, Math.min(1, (safeH * 0.96) / estimated))
      : 1;
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': 'fd11f8' },
    body: JSON.stringify({
      sessionId: 'fd11f8',
      runId: 'post-fix',
      hypothesisId: 'F',
      location: 'compile.js:fitZoom',
      message: 'scene fitZoom',
      data: { sceneId, density, estimated, safeH, overflowPx, fitZoom },
      timestamp: Date.now(),
    }),
  }).catch(() => {});
  return {
    estimated,
    overflowPx,
    counts,
    density,
    fitZoom,
    textMayOverflowBox: longestNodeText > charsFitAtBody,
  };
}
// #endregion

function copyIfExists(src, dest) {
  if (!src || !fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return true;
}

function gatherImageFields(scenes) {
  const photos = new Set();
  const emojis = new Set();
  const visit = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (typeof obj.image === 'string') {
      const img = obj.image;
      if (isEmojiImageRef(img)) emojis.add(img);
      else if (!img.startsWith('http') && !img.startsWith('data:')) photos.add(img);
    }
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v === 'object') visit(v);
    }
  };
  for (const layout of Object.values(scenes || {})) {
    visit(layout);
    // Free-form html may reference ./assets/… without a JSON image field.
    if (typeof layout?.html === 'string') {
      for (const rel of harvestAssetSrcsFromHtml(layout.html)) photos.add(rel);
    }
  }
  return { photos: [...photos], emojis: [...emojis] };
}

function copyProjectAssets(projectRoot, outAssets, scenes) {
  fs.mkdirSync(outAssets, { recursive: true });
  const { photos } = gatherImageFields(scenes);
  for (const ref of photos) {
    const rel = ref.replace(/^assets\//, '');
    const src = path.isAbsolute(ref)
      ? ref
      : path.join(projectRoot, ref.startsWith('assets/') ? ref : path.join('assets', rel));
    const dest = path.join(outAssets, path.basename(rel));
    copyIfExists(src, dest);
  }
}

/** Copy Twemoji SVGs into composition assets/ so emoji: refs render as <img>, not hex text. */
function copyTwemojiAssets(outAssets, scenes, log = () => {}) {
  fs.mkdirSync(outAssets, { recursive: true });
  const { emojis } = gatherImageFields(scenes);
  const copied = [];
  const failed = [];
  for (const ref of emojis) {
    try {
      const r = resolveTwemojiRef(ref);
      const dest = path.join(outAssets, `${r.key}.svg`);
      if (copyIfExists(r.abs, dest)) copied.push({ ref, key: r.key });
      else failed.push({ ref, reason: 'missing_src' });
    } catch (e) {
      failed.push({ ref, reason: e.message || String(e) });
      log(`twemoji skip ${ref}: ${e.message || e}`);
    }
  }
  if (copied.length) log(`hyperframes: copied ${copied.length} Twemoji SVG(s)`);
  return copied;
}

/** Safe DOM id fragment from a scene id. */
function slugDomId(ident) {
  const s = String(ident || 'scene')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'scene';
}

/**
 * @returns {{ dir: string, entryFile: string, htmlPath: string, duration: number, width: number, height: number, visual: string }}
 */
export function compileHyperframesComposition(project, timeline, { log = () => {} } = {}) {
  const visual = resolveVisualMode(project.video);
  log(`hyperframes: visual=${visual}${visual === 'slides' ? ' (SoftIn slides opted in)' : ' (HyperFrames free-form / beats — default)'}`);
  if (visual === 'slides') {
    return compileSlides(project, timeline, { log });
  }
  return compileCreative(project, timeline, { log });
}

function compileCreative(project, timeline, { log }) {
  const frameCtx = createFrameContext(project.video);
  const { width, height, theme, safe, type } = frameCtx;
  const fps = timeline.fps || project.video.fps || 30;
  const duration = timeline.duration;
  const lang = project.video.lang || 'en';

  const outDir = path.join(project.paths.build, 'hyperframes');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const gsapSrc = gsapVendorPath();
  if (!fs.existsSync(gsapSrc)) {
    throw new Error(`gsap.min.js not found at ${gsapSrc} — run npm install`);
  }
  fs.copyFileSync(gsapSrc, path.join(outDir, 'gsap.min.js'));
  const assetsDir = path.join(outDir, 'assets');
  copyProjectAssets(project.paths.root, assetsDir, project.scenes);
  copyTwemojiAssets(assetsDir, project.scenes, log);

  const chapters = resolveChapters({
    video: project.video,
    timeline,
    storyboard: project.storyboard || '',
  });
  const geo = chromeGeometry({ width, height, safe, type });
  const burnCaptions =
    project.video.size === '9:16' ||
    project.video.captions === true ||
    project.video.captions === 'on' ||
    (project.video.captions === 'auto' && project.video.size === '9:16');
  const captionBottom = chapters.enabled
    ? Math.round(geo.inset || safe.margin * 0.85)
    : Math.round(safe.margin * 0.15);

  const sceneHtml = [];
  const animPlan = [];
  const captionCues = [];

  let freeformCount = 0;
  let templateCount = 0;
  for (const sc of timeline.scenes) {
    const layout = project.scenes[sc.id];
    if (!layout) continue;
    const sceneDomId = `scene-${slugDomId(sc.id)}`;
    let body;
    const motion = resolveMotion(project.video?.motion, layout.motion);
    let density = 'normal';
    let fitZoom = 1;
    if (isFreeformScene(layout)) {
      freeformCount += 1;
      body = wrapFreeformBody(layout.html, { sceneId: sc.id, image: layout.image });
      // #region agent log
      const fit = debugEstimateFreeformFit(sc.id, body, { width, height, safe });
      density = fit.density || 'normal';
      fitZoom = Number.isFinite(fit.fitZoom) ? fit.fitZoom : 1;
      // #endregion
      animPlan.push(...planFreeformAnims(sc, layout, sceneDomId, { motion }));
    } else {
      templateCount += 1;
      ({ html: body } = renderCreativeScene(layout, { sceneId: sc.id, theme }));
      animPlan.push(...planCreativeSceneAnims(sc, layout, sceneDomId, { motion }));
    }
    const zoomAttr =
      fitZoom < 0.999
        ? ` style="zoom:${Number(fitZoom.toFixed(3))}"`
        : '';
    sceneHtml.push(
      `<section class="clip scene" id="${escAttr(sceneDomId)}" data-scene-id="${escAttr(sc.id)}" data-density="${escAttr(density)}" data-fit-zoom="${escAttr(String(Number(fitZoom.toFixed(3))))}" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="0" data-track-kind="graphics">
  <div class="scene-inner"${zoomAttr}>${body}</div>
</section>`,
    );

    if (burnCaptions) {
      const multi = sceneSpeakerIds(sc).length >= 2;
      for (const sentence of sc.sentences || []) {
        const text = formatCaptionText(sentence, {
          multiSpeaker: multi,
          speakers: project.video.speakers,
        });
        if (!text) continue;
        const start = sc.start + sentence.start;
        const end = start + Math.max(sentence.dur || 0.4, 0.4) + 0.35;
        captionCues.push({ start, end, text });
      }
    }
  }

  captionCues.sort((a, b) => a.start - b.start);
  for (let i = 0; i < captionCues.length - 1; i++) {
    captionCues[i].end = Math.min(captionCues[i].end, captionCues[i + 1].start);
  }

  log(
    `hyperframes creative: ${freeformCount} free-form HTML scene(s), ${templateCount} beat-template scene(s), ${animPlan.length} GSAP tweens`,
  );
  if (freeformCount) {
    for (const w of collectProjectReadingHoldWarnings(timeline, project.scenes)) {
      log(`warn: ${w}`);
    }
  }

  const chromeHtml = chapters.enabled
    ? `<div id="chrome">
  <div class="chrome-labels">
    ${chapters.items
      .map(
        (c, i) =>
          `<div class="chrome-label" data-chapter="${i}">${c.label ? esc(c.label) : ''}</div>`,
      )
      .join('\n')}
  </div>
  <div class="chrome-bar"><div class="chrome-fill" id="chrome-fill"></div></div>
</div>`
    : '';

  const captionsHtml = burnCaptions
    ? `<div id="captions" style="bottom:${captionBottom + (chapters.enabled ? Math.round(safe.margin * 0.7) : 0)}px"><div class="caption-pill" id="caption-pill"></div></div>`
    : '';

  const hyperuiCss = loadHyperuiUtilitiesCss();
  const creativeCss = creativeCompositionCss({
    width,
    height,
    lang,
    theme,
    safeMargin: safe.margin,
  });
  // #region agent log
  {
    const s = resolveCreativeScale(width, height);
    fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': 'fd11f8' },
      body: JSON.stringify({
        sessionId: 'fd11f8',
        runId: 'post-fix',
        hypothesisId: 'C',
        location: 'compile.js:creativeCss',
        message: 'creative scale + safe margin at compile',
        data: {
          width,
          height,
          safeMargin: safe.margin,
          safeH: safe.h,
          safeW: safe.w,
          body: s.body,
          headline: s.headline,
          assetHeroMaxH: s.assetHeroMaxH,
          stripHeroMaxH: s.stripHeroMaxH,
          padY: s.padY,
          padX: s.padX,
          hasPanelH2: /\.panel h2/.test(creativeCss),
          hasDensityPacked: /\[data-density="packed"\]/.test(creativeCss),
          sceneInnerOverflowHidden: /\.scene-inner \{[\s\S]*overflow: hidden/.test(creativeCss),
          sceneInnerJustify: (creativeCss.match(/\.scene-inner \{[^}]*justify-content:\s*([^;]+)/) || [])[1] || null,
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
  }
  // #endregion
  const css =
    creativeCss +
    (hyperuiCss
      ? `\n/* HyperUI Tailwind utilities (offline ~/.cache/apexplain/hyperui) */\n${hyperuiCss}\n`
      : '');
  const chapterBands = chapters.enabled
    ? chapters.items.map((c, i) => ({ i, start: c.start, end: c.end }))
    : [];

  const runtime = `
const DURATION = ${JSON.stringify(duration)};
const CHAPTERS = ${JSON.stringify(chapterBands)};
const CAPTIONS = ${JSON.stringify(captionCues)};
const ANIMS = ${JSON.stringify(animPlan)};

(function seedStars() {
  const host = document.getElementById('stars');
  if (!host) return;
  let s = 7;
  const next = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let i = 0; i < 110; i++) {
    const el = document.createElement('div');
    el.className = 'star';
    el.style.left = (next() * 100).toFixed(2) + '%';
    el.style.top = (next() * 100).toFixed(2) + '%';
    const base = 0.12 + next() * 0.55;
    el.style.opacity = base.toFixed(2);
    el.style.transform = 'scale(' + (0.55 + next() * 1.9).toFixed(2) + ')';
    el.dataset.baseOp = String(base);
    host.appendChild(el);
  }
})();

const tl = gsap.timeline({ paused: true });

// Ambient star twinkle across the whole film (seek-safe opacity pulses).
document.querySelectorAll('#stars .star').forEach((el, i) => {
  const base = Number(el.dataset.baseOp) || 0.3;
  const peak = Math.min(0.95, base + 0.35 + (i % 5) * 0.04);
  const period = 2.4 + (i % 7) * 0.35;
  tl.fromTo(
    el,
    { opacity: base },
    { opacity: peak, duration: period / 2, yoyo: true, repeat: Math.ceil(DURATION / period) * 2, ease: 'sine.inOut' },
    (i % 9) * 0.11,
  );
});

document.querySelectorAll('.scene.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  const inner = el.querySelector('.scene-inner');
  if (!inner) return;
  // CSS defaults .scene to visibility:hidden (HF capture toggles clips). Drive .scene
  // autoAlpha here too so UI html-preview (no HF player) can actually show screens.
  tl.set(el, { autoAlpha: 0 }, 0);
  tl.set(el, { autoAlpha: 1 }, start);
  if (start + dur < DURATION - 1e-6) {
    tl.set(el, { autoAlpha: 0 }, start + dur);
  }
  // HyperFrames: prefer fromTo on .scene-inner for seek-safe endpoints.
  tl.fromTo(inner, { autoAlpha: 0, y: 28 }, { autoAlpha: 1, y: 0, duration: 0.01, ease: 'none' }, start);
  if (start + dur < DURATION - 1e-6) {
    tl.fromTo(
      inner,
      { autoAlpha: 1, y: 0 },
      { autoAlpha: 0, y: -16, duration: 0.32, ease: 'power2.in' },
      start + dur - 0.32,
    );
  }
});

// First scene: keep hero visible at t=0 for social thumbnail
(function firstFrame() {
  const first = document.querySelector('.scene.clip');
  if (!first) return;
  const start = Number(first.dataset.start) || 0;
  if (start > 0.05) return;
  const hero = first.querySelector('[data-anim="hero"]');
  const inner = first.querySelector('.scene-inner');
  gsap.set(first, { autoAlpha: 1 });
  if (inner) gsap.set(inner, { autoAlpha: 1, y: 0 });
  if (hero) gsap.set(hero, { autoAlpha: 1, y: 0 });
})();

for (const a of ANIMS) {
  const els = document.querySelectorAll(a.sel);
  if (!els.length) continue;
  const d = Number(a.dur) || 0.45;
  if (a.kind === 'free' && a.from && a.to) {
    // Autogenerate free-form declarative tweens (seek-safe fromTo).
    const vars = Object.assign({}, a.to, {
      duration: d,
      ease: a.ease || 'power3.out',
    });
    if (a.stagger != null) vars.stagger = a.stagger;
    if (a.yoyo) vars.yoyo = true;
    if (a.repeat != null) vars.repeat = a.repeat;
    tl.fromTo(els, a.from, vars, a.at);
    continue;
  }
  if (a.kind === 'bars') {
    // HyperFrames: animate transform (scaleX), not layout width.
    els.forEach((el) => {
      const target = el.getAttribute('data-target-width') || '100%';
      el.style.width = target;
      el.style.transformOrigin = 'left center';
      tl.fromTo(
        el,
        { scaleX: 0, autoAlpha: 1 },
        { scaleX: 1, duration: d || 0.65, ease: 'power2.out' },
        a.at,
      );
    });
    continue;
  }
  if (a.kind === 'pulse') {
    tl.fromTo(
      els,
      { scale: 1 },
      { scale: 1.05, duration: (d || 0.5) / 2, yoyo: true, repeat: 1, ease: 'sine.inOut' },
      a.at,
    );
    continue;
  }
  if (a.kind === 'kick') {
    // leap-creative-style hold energy (finite yoyo — never repeat: -1).
    const reps = Number.isFinite(Number(a.repeat)) ? Math.max(0, Math.trunc(Number(a.repeat))) : 1;
    tl.fromTo(
      els,
      { scale: 1 },
      { scale: 1.07, duration: (d || 0.55) / 2, yoyo: true, repeat: reps * 2, ease: 'sine.inOut' },
      a.at,
    );
    continue;
  }
  const slideY = Number.isFinite(Number(a.slidePx)) ? Number(a.slidePx) : null;
  if (a.kind === 'hero') {
    const y = slideY != null ? slideY : 36;
    tl.fromTo(
      els,
      { autoAlpha: 0, y },
      { autoAlpha: 1, y: 0, duration: d || 0.65, ease: 'power4.out' },
      a.at,
    );
    continue;
  }
  if (a.kind === 'pop') {
    tl.fromTo(
      els,
      { autoAlpha: 0, scale: 0.86 },
      { autoAlpha: 1, scale: 1, duration: d || 0.5, ease: 'back.out(1.6)' },
      a.at,
    );
    continue;
  }
  if (a.kind === 'slide') {
    const y = slideY != null ? Math.min(16, slideY) : 12;
    const x = slideY != null ? -Math.max(24, Math.round(slideY * 2.2)) : -40;
    tl.fromTo(
      els,
      { autoAlpha: 0, x, y },
      { autoAlpha: 1, x: 0, y: 0, duration: d || 0.48, ease: 'power3.out' },
      a.at,
    );
    continue;
  }
  if (a.kind === 'stagger') {
    const x = slideY != null ? -Math.max(20, Math.round(slideY * 2)) : -36;
    tl.fromTo(
      els,
      { autoAlpha: 0, x },
      {
        autoAlpha: 1,
        x: 0,
        duration: d || 0.45,
        ease: 'power3.out',
        stagger: Number(a.stagger) || 0.32,
      },
      a.at,
    );
    continue;
  }
  {
    const y = slideY != null ? slideY : 28;
    tl.fromTo(
      els,
      { autoAlpha: 0, y },
      { autoAlpha: 1, y: 0, duration: d || 0.45, ease: 'power3.out' },
      a.at,
    );
  }
}

const fill = document.getElementById('chrome-fill');
const labels = document.querySelectorAll('.chrome-label');
if (fill) {
  tl.fromTo(fill, { width: '0%' }, { width: '100%', duration: DURATION, ease: 'none' }, 0);
}
if (CHAPTERS.length && labels.length) {
  for (const ch of CHAPTERS) {
    tl.call(() => {
      labels.forEach((el) => el.classList.remove('active'));
      const el = document.querySelector('.chrome-label[data-chapter="' + ch.i + '"]');
      if (el) el.classList.add('active');
    }, null, ch.start);
  }
}

const pill = document.getElementById('caption-pill');
if (pill && CAPTIONS.length) {
  for (const c of CAPTIONS) {
    tl.call(() => { pill.textContent = c.text; pill.classList.add('show'); }, null, c.start);
    tl.call(() => { pill.classList.remove('show'); }, null, c.end);
  }
}

window.__timelines = window.__timelines || {};
window.__timelines.apexplain = tl;
tl.seek(0);

// UI html-preview: parent can seek via postMessage.
// { type:'apexplain-seek', t } | { type:'apexplain-scene', start, dur } (settled = near scene end)
window.addEventListener('message', (ev) => {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object') return;
  const timeline = window.__timelines && window.__timelines.apexplain;
  if (!timeline) return;
  if (data.type === 'apexplain-seek' && Number.isFinite(Number(data.t))) {
    timeline.seek(Math.max(0, Number(data.t)));
    return;
  }
  if (data.type === 'apexplain-scene' && Number.isFinite(Number(data.start))) {
    const start = Math.max(0, Number(data.start));
    const dur = Number.isFinite(Number(data.dur)) ? Math.max(0.2, Number(data.dur)) : 1;
    // Land just before the exit fade so every entrance tween has completed (all elements visible).
    const settle = start + Math.max(0.35, dur - 0.45);
    timeline.seek(Math.min(settle, Math.max(0, DURATION - 0.05)));
  }
});
`

  const html = `<!DOCTYPE html>
<html lang="${escAttr(lang)}" data-resolution="${width >= height ? 'landscape' : 'portrait'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>apexplain</title>
  <style>${css}</style>
</head>
<body>
  <div id="stage"
    data-composition-id="apexplain"
    data-start="0"
    data-duration="${duration}"
    data-width="${width}"
    data-height="${height}"
    data-layout-allow-overflow="true">
    <div class="stars" id="stars" aria-hidden="true"></div>
${sceneHtml.join('\n')}
${chromeHtml}
${captionsHtml}
  </div>
  <script src="./gsap.min.js"><\/script>
  <script>${runtime}<\/script>
</body>
</html>
`;

  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(htmlPath, html);
  log(
    `hyperframes: creative compile ${timeline.scenes.length} scenes → ${htmlPath} (${width}x${height}, ${duration.toFixed(2)}s)`,
  );

  return {
    dir: outDir,
    entryFile: 'index.html',
    htmlPath,
    duration,
    width,
    height,
    fps,
    chapters,
    burnCaptions,
    visual: 'creative',
  };
}

/** Legacy SoftIn slide layouts (opt-in via video.visual="slides"). */
function compileSlides(project, timeline, { log }) {
  const frameCtx = createFrameContext(project.video);
  const { width, height, theme, safe, type } = frameCtx;
  const fps = timeline.fps || project.video.fps || 30;
  const duration = timeline.duration;
  const lang = project.video.lang || 'en';

  const outDir = path.join(project.paths.build, 'hyperframes');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const gsapSrc = gsapVendorPath();
  if (!fs.existsSync(gsapSrc)) {
    throw new Error(`gsap.min.js not found at ${gsapSrc} — run npm install`);
  }
  fs.copyFileSync(gsapSrc, path.join(outDir, 'gsap.min.js'));
  const assetsDir = path.join(outDir, 'assets');
  copyProjectAssets(project.paths.root, assetsDir, project.scenes);
  copyTwemojiAssets(assetsDir, project.scenes, log);

  const chapters = resolveChapters({
    video: project.video,
    timeline,
    storyboard: project.storyboard || '',
  });
  const geo = chromeGeometry({ width, height, safe, type });
  const burnCaptions =
    project.video.size === '9:16' ||
    project.video.captions === true ||
    project.video.captions === 'on' ||
    (project.video.captions === 'auto' && project.video.size === '9:16');
  const captionBottom = chapters.enabled
    ? Math.round(geo.inset || safe.margin * 0.85)
    : Math.round(safe.margin * 0.15);

  const sceneHtml = [];
  const animPlan = [];
  const captionCues = [];

  for (const sc of timeline.scenes) {
    const layout = project.scenes[sc.id];
    if (!layout) continue;
    const motion = resolveMotion(project.video?.motion, layout.motion);
    const body = renderLayoutHtml(layout, {
      theme,
      sceneId: sc.id,
      assetsPrefix: 'assets',
    });
    const sceneDomId = `scene-${slugDomId(sc.id)}`;
    sceneHtml.push(
      `<section class="scene" id="${escAttr(sceneDomId)}" data-scene-id="${escAttr(sc.id)}" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="0">
${body}
</section>`,
    );

    for (const t of collectSoftTargets(layout, sc, motion)) {
      animPlan.push({
        sceneId: sc.id,
        sel: `#${sceneDomId} ${t.sel}`,
        at: sc.start + t.at,
        fade: t.fade,
        slide: t.slide,
      });
    }

    if (burnCaptions) {
      const multi = sceneSpeakerIds(sc).length >= 2;
      for (const sentence of sc.sentences || []) {
        const text = formatCaptionText(sentence, {
          multiSpeaker: multi,
          speakers: project.video.speakers,
        });
        if (!text) continue;
        const start = sc.start + sentence.start;
        const end = start + Math.max(sentence.dur || 0.4, 0.4) + 0.35;
        captionCues.push({ start, end, text });
      }
    }
  }

  captionCues.sort((a, b) => a.start - b.start);
  for (let i = 0; i < captionCues.length - 1; i++) {
    captionCues[i].end = Math.min(captionCues[i].end, captionCues[i + 1].start);
  }

  const chromeHtml = chapters.enabled
    ? `<div id="chrome">
  <div class="chrome-labels">
    ${chapters.items
      .map(
        (c, i) =>
          `<div class="chrome-label" data-chapter="${i}">${c.label ? esc(c.label) : ''}</div>`,
      )
      .join('\n')}
  </div>
  <div class="chrome-bar"><div class="chrome-fill" id="chrome-fill"></div></div>
</div>`
    : '';

  const captionsHtml = burnCaptions
    ? `<div id="captions" style="bottom:${captionBottom + (chapters.enabled ? Math.round(safe.margin * 0.7) : 0)}px"><div class="caption-pill" id="caption-pill"></div></div>`
    : '';

  const css = compositionCss(theme, {
    width,
    height,
    safeMargin: safe.margin,
    type: project.video.size || '16:9',
    lang,
  });

  const chapterBands = chapters.enabled
    ? chapters.items.map((c, i) => ({ i, start: c.start, end: c.end }))
    : [];

  const runtime = `
const DURATION = ${JSON.stringify(duration)};
const CHAPTERS = ${JSON.stringify(chapterBands)};
const CAPTIONS = ${JSON.stringify(captionCues)};
const ANIMS = ${JSON.stringify(animPlan)};

const tl = gsap.timeline({ paused: true });

document.querySelectorAll('.scene').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  tl.set(el, { autoAlpha: 0 }, 0);
  tl.set(el, { autoAlpha: 1 }, start);
  if (start + dur < DURATION - 1e-6) {
    tl.set(el, { autoAlpha: 0 }, start + dur);
  }
});

for (const a of ANIMS) {
  const els = document.querySelectorAll(a.sel);
  if (!els.length) continue;
  const fade = Math.max(0.01, Number(a.fade) || 0.4);
  const slide = Number(a.slide) || 0;
  gsap.set(els, { autoAlpha: 0, y: slide });
  tl.to(els, { autoAlpha: 1, y: 0, duration: fade, ease: 'power2.out' }, a.at);
}

document.querySelectorAll('.bar-fill').forEach((el) => {
  const scene = el.closest('.scene');
  if (!scene) return;
  const start = Number(scene.dataset.start) || 0;
  const target = el.style.width || '100%';
  el.style.width = '0%';
  tl.to(el, { width: target, duration: 0.55, ease: 'power2.out' }, start + 0.15);
});

const fill = document.getElementById('chrome-fill');
const labels = document.querySelectorAll('.chrome-label');
if (fill) {
  tl.fromTo(fill, { width: '0%' }, { width: '100%', duration: DURATION, ease: 'none' }, 0);
}
if (CHAPTERS.length && labels.length) {
  for (const ch of CHAPTERS) {
    tl.call(() => {
      labels.forEach((el) => el.classList.remove('active'));
      const el = document.querySelector('.chrome-label[data-chapter="' + ch.i + '"]');
      if (el) el.classList.add('active');
    }, null, ch.start);
  }
}

const pill = document.getElementById('caption-pill');
if (pill && CAPTIONS.length) {
  for (const c of CAPTIONS) {
    tl.call(() => { pill.textContent = c.text; pill.classList.add('show'); }, null, c.start);
    tl.call(() => { pill.classList.remove('show'); }, null, c.end);
  }
}

window.__timelines = window.__timelines || {};
window.__timelines.apexplain = tl;
tl.seek(0);

window.addEventListener('message', (ev) => {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object') return;
  const timeline = window.__timelines && window.__timelines.apexplain;
  if (!timeline) return;
  if (data.type === 'apexplain-seek' && Number.isFinite(Number(data.t))) {
    timeline.seek(Math.max(0, Number(data.t)));
    return;
  }
  if (data.type === 'apexplain-scene' && Number.isFinite(Number(data.start))) {
    const start = Math.max(0, Number(data.start));
    const dur = Number.isFinite(Number(data.dur)) ? Math.max(0.2, Number(data.dur)) : 1;
    const settle = start + Math.max(0.35, dur - 0.45);
    timeline.seek(Math.min(settle, Math.max(0, DURATION - 0.05)));
  }
});
`;

  const html = `<!DOCTYPE html>
<html lang="${escAttr(lang)}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>apexplain</title>
  <style>${css}</style>
</head>
<body>
  <div id="stage"
    data-composition-id="apexplain"
    data-start="0"
    data-duration="${duration}"
    data-width="${width}"
    data-height="${height}">
${sceneHtml.join('\n')}
${chromeHtml}
${captionsHtml}
  </div>
  <script src="./gsap.min.js"><\/script>
  <script>${runtime}<\/script>
</body>
</html>
`;

  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(htmlPath, html);
  log(
    `hyperframes: slides compile ${timeline.scenes.length} scenes → ${htmlPath} (${width}x${height}, ${duration.toFixed(2)}s)`,
  );

  return {
    dir: outDir,
    entryFile: 'index.html',
    htmlPath,
    duration,
    width,
    height,
    fps,
    chapters,
    burnCaptions,
    visual: 'slides',
  };
}
