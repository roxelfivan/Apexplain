/**
 * Compile apexplain project + measured timeline → self-contained HyperFrames HTML.
 * Default visual: creative kinetic (leap-creative style). Opt into slides via video.visual="slides".
 */
import fs from 'node:fs';
import path from 'node:path';
import { captionStyleOverrideCss, shouldBurnCaptions } from '../caption-style.js';
import { formatCaptionText, sceneSpeakerIds } from '../captions.js';
import { chromeGeometry, resolveChapters } from '../chrome.js';
import { resolveMotion } from '../motion.js';
import { createFrameContext } from '../engine.js';
import { isEmojiImageRef, resolveTwemojiRef } from '../twemoji.js';
import { gsapVendorPath, REPO_ROOT } from './paths.js';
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
import { layoutEditRuntimeScript } from './layout-edit.js';
import { writeNativeHyperframesProject } from './native-project.js';
import {
  buildOverlaysLayer,
  registryCaptionSkinCss,
  sceneTransitionRuntime,
} from './registry.js';

function prepareComposition(project, timeline, { log = () => {} } = {}) {
  const { width, height, theme, safe, type } = createFrameContext(project.video);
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
  const captionSkin = project.video.captionSkin || 'pill';
  const captionStyle = project.video.captionStyle || null;
  const burnCaptions = shouldBurnCaptions(project.video, captionSkin);
  const captionBottom = chapters.enabled
    ? Math.round(geo.inset || safe.margin * 0.85)
    : Math.round(safe.margin * 0.15);
  const transitionId = project.video.transition || null;
  const overlays = project.video.overlays || null;
  const overlayLayer = buildOverlaysLayer(overlays);
  return {
    width,
    height,
    theme,
    safe,
    type,
    fps,
    duration,
    lang,
    outDir,
    chapters,
    geo,
    burnCaptions,
    captionBottom,
    captionSkin,
    captionStyle,
    transitionId,
    overlayLayer,
  };
}

/** Default scene enter/exit (y-slide). Overridden when transitionId is set. */
const DEFAULT_SCENE_TRANSITION_RUNTIME = `
document.querySelectorAll('.scene.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  const inner = el.querySelector('.scene-inner');
  if (!inner) return;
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
`;

/** True when scene HTML is mostly absolute-placed (Review / New HTML PPT bake). */
function isAbsolutePlacedHtml(html) {
  const h = String(html || '');
  const abs = (h.match(/position\s*:\s*absolute/gi) || []).length;
  if (abs < 2) return false;
  // Absolute PPT slides already fit the safe box — stacking estimators over-count.
  return abs >= 3 || /position\s*:\s*absolute[^"]*left\s*:/i.test(h);
}

/** Estimate free-form content height vs safe area for density + fitZoom. */
function estimateFreeformFit(sceneId, html, { width, height, safe }) {
  const s = resolveCreativeScale(width, height);
  const h = String(html || '');
  // Absolute-baked slides: do not pack/zoom — that fights Apply layout & Review drag.
  if (isAbsolutePlacedHtml(h)) {
    return {
      estimated: safe?.h ?? height,
      overflowPx: 0,
      counts: {},
      density: 'normal',
      fitZoom: 1,
      textMayOverflowBox: false,
      absolutePlaced: true,
    };
  }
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
    // Timeline rows were invisible to the estimator → dense .tl scenes stayed
    // "compact" and overflowed the 1080p stage (Japan_Trip open: scrollH 1330).
    tlItems: (h.match(/tl-item/g) || []).length,
    chips: (h.match(/class=["'][^"']*\bchip\b/g) || []).length,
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
  const boxLineH = s.body * 1.35;
  const boxH = s.padY * 2 + boxLineH * 2 + s.badge * 1.4 + s.u * 1.4;
  const rowsH = Math.max(counts.flowRows, 1) * (boxH + s.gapLg) + (counts.cards || counts.panels ? boxH + s.gap : 0);
  // Prefer measured row count from flow-rows; if card-row of imgs above flow, add that.
  const imgRowH = counts.imgs >= 2 && counts.flowRows ? s.assetHeroMaxH * 0.55 + s.gap : 0;
  // Each tl-item ≈ time + title + optional detail + gap (was missing → under-estimate).
  const tlItemH = s.tlTime * 1.2 + s.tlTitle * 1.35 + s.body * 1.2 + s.gapLg;
  const tlH = counts.tlItems > 0 ? counts.tlItems * tlItemH + s.padY * 2 : 0;
  // Chips/callouts/big-num usually sit in the OTHER split column — take max, not sum.
  const chipH = counts.chips > 0 ? counts.chips * (s.chip * 2.4 + s.gap) : 0;
  const calloutH = counts.callouts * (s.callout * 1.5 + s.padY + s.gap);
  const bigNumH = (h.match(/big-num/g) || []).length * (s.bigNum * 0.85 + s.gap);
  const sideColH = chipH + calloutH + bigNumH + s.padY * 2;
  const estimated = Math.round(headerH + heroH + imgRowH + Math.max(rowsH, tlH, sideColH));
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
    overflowPx > safeH * 0.35 ||
    panelLike >= 6 ||
    counts.heroes >= 3 ||
    counts.tlItems >= 5
      ? 'packed'
      : overflowPx > 0 || panelLike >= 4 || counts.heroes >= 2 || counts.tlItems >= 3
        ? 'compact'
        : 'normal';
  // Prefer density packing for the editor (nested CSS zoom fights documentElement.zoom).
  // For severe leftovers still apply a mild scene-inner zoom so Make/capture does not clip.
  const fitZoom =
    overflowPx > safeH * 0.12
      ? Math.max(0.72, Math.min(1, Number(((safeH * 0.96) / Math.max(1, estimated)).toFixed(3))))
      : 1;
  return {
    estimated,
    overflowPx,
    counts,
    density,
    fitZoom,
    textMayOverflowBox: longestNodeText > charsFitAtBody,
  };
}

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
  // gatherImageFields returns arrays (not Sets).
  const emojiRefs = new Set(gatherImageFields(scenes).emojis || []);
  // Layout Apply may bake preview-injected ./assets/<hex>.svg into free-form html.
  for (const layout of Object.values(scenes || {})) {
    if (!layout || typeof layout.html !== 'string') continue;
    for (const rel of harvestAssetSrcsFromHtml(layout.html)) {
      const stem = path.basename(rel, path.extname(rel));
      if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(stem)) emojiRefs.add(`emoji:${stem.toLowerCase()}`);
    }
  }
  const copied = [];
  const failed = [];
  const npmSvg = (key) => path.join(REPO_ROOT, 'node_modules', '@twemoji', 'svg', `${key}.svg`);
  for (const ref of emojiRefs) {
    try {
      const r = resolveTwemojiRef(ref);
      const dest = path.join(outAssets, `${r.key}.svg`);
      if (copyIfExists(r.abs, dest) || copyIfExists(npmSvg(r.key), dest)) copied.push({ ref, key: r.key });
      else failed.push({ ref, reason: 'missing_src' });
    } catch (e) {
      const hex = String(ref || '').replace(/^emoji:/i, '').toLowerCase();
      const dest = path.join(outAssets, `${hex}.svg`);
      if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/.test(hex) && copyIfExists(npmSvg(hex), dest)) {
        copied.push({ ref, key: hex });
        continue;
      }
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
export function compileHyperframesComposition(
  project,
  timeline,
  { log = () => {}, layoutEdit = false } = {},
) {
  const visual = resolveVisualMode(project.video);
  log(`hyperframes: visual=${visual}${visual === 'slides' ? ' (SoftIn slides opted in)' : ' (HyperFrames free-form / beats — default)'}`);
  if (visual === 'slides') {
    return compileSlides(project, timeline, { log, layoutEdit });
  }
  return compileCreative(project, timeline, { log, layoutEdit });
}

function compileCreative(project, timeline, { log, layoutEdit = false }) {
  const {
    width,
    height,
    theme,
    safe,
    type,
    fps,
    duration,
    lang,
    outDir,
    chapters,
    geo,
    burnCaptions,
    captionBottom,
    captionSkin,
    captionStyle,
    transitionId,
    overlayLayer,
  } = prepareComposition(project, timeline, { log });

  const sceneHtml = [];
  const animPlan = [];
  const captionCues = [];
  const nativeScenes = [];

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
      body = wrapFreeformBody(layout.html, {
        sceneId: sc.id,
        image: layout.image,
        safeWidth: safe.w,
      });
      const fit = estimateFreeformFit(sc.id, body, { width, height, safe });
      density = fit.density || 'normal';
      fitZoom = Number.isFinite(fit.fitZoom) ? fit.fitZoom : 1;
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
    nativeScenes.push({ sc, sceneDomId, compositionId: sceneDomId, body, layout });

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
    ? `<div id="captions" class="clip" data-track-kind="captions" data-caption-skin="${escAttr(captionSkin)}" data-start="0" data-duration="${duration}" data-track-index="1" style="bottom:${captionBottom + (chapters.enabled ? Math.round(safe.margin * 0.7) : 0)}px"><div class="caption-pill" id="caption-pill"></div></div>`
    : '';

  const hyperuiCss = loadHyperuiUtilitiesCss();
  const creativeCss = creativeCompositionCss({
    width,
    height,
    lang,
    theme,
    safeMargin: safe.margin,
  });
  const skinCss = burnCaptions ? registryCaptionSkinCss(captionSkin) : '';
  const styleCss = burnCaptions ? captionStyleOverrideCss(captionStyle) : '';
  const css =
    creativeCss +
    (overlayLayer.css || '') +
    skinCss +
    styleCss +
    (hyperuiCss
      ? `\n/* HyperUI Tailwind utilities (offline ~/.cache/apexplain/hyperui) */\n${hyperuiCss}\n`
      : '');
  const chapterBands = chapters.enabled
    ? chapters.items.map((c, i) => ({ i, start: c.start, end: c.end }))
    : [];
  const sceneXformRuntime =
    sceneTransitionRuntime(transitionId) || DEFAULT_SCENE_TRANSITION_RUNTIME;
  if (transitionId) log(`hyperframes: transition=${transitionId}`);
  if (overlayLayer.html) log(`hyperframes: overlays=${project.video.overlays.length}`);
  if (burnCaptions && captionSkin !== 'pill') log(`hyperframes: captionSkin=${captionSkin}`);
  if (burnCaptions && captionStyle) log('hyperframes: captionStyle overrides');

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

function showClipsAt(t) {
  // HyperFrames: never tween autoAlpha/visibility on .clip — engine + this seek
  // helper toggle CSS visibility so the UI iframe (no HF player) can still show screens.
  document.querySelectorAll('.scene.clip').forEach((el) => {
    const start = Number(el.dataset.start) || 0;
    const dur = Number(el.dataset.duration) || 0;
    const on = t >= start - 1e-6 && t < start + dur - 1e-6;
    el.style.visibility = on ? 'visible' : 'hidden';
    el.style.opacity = on ? '1' : '0';
  });
}
${sceneXformRuntime}
tl.eventCallback('onUpdate', function () { showClipsAt(this.time()); });

// First scene: keep hero visible at t=0 for social thumbnail
(function firstFrame() {
  const first = document.querySelector('.scene.clip');
  if (!first) return;
  const start = Number(first.dataset.start) || 0;
  if (start > 0.05) return;
  const hero = first.querySelector('[data-anim="hero"]');
  const inner = first.querySelector('.scene-inner');
  first.style.visibility = 'visible';
  first.style.opacity = '1';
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

${overlayLayer.runtime || ''}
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
showClipsAt(0);

// UI html-preview: parent can seek via postMessage.
// { type:'apexplain-seek', t } | { type:'apexplain-scene', start, dur } (settled = near scene end)
window.addEventListener('message', (ev) => {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object') return;
  const timeline = window.__timelines && window.__timelines.apexplain;
  if (!timeline) return;
  if (data.type === 'apexplain-seek' && Number.isFinite(Number(data.t))) {
    timeline.seek(Math.max(0, Number(data.t)));
    showClipsAt(timeline.time());
    return;
  }
  if (data.type === 'apexplain-scene' && Number.isFinite(Number(data.start))) {
    const start = Math.max(0, Number(data.start));
    const dur = Number.isFinite(Number(data.dur)) ? Math.max(0.2, Number(data.dur)) : 1;
    // Land just before the exit fade so every entrance tween has completed (all elements visible).
    const settle = start + Math.max(0.35, dur - 0.45);
    timeline.seek(Math.min(settle, Math.max(0, DURATION - 0.05)));
    showClipsAt(timeline.time());
  }
});
${layoutEdit ? layoutEditRuntimeScript() : ''}
`

  const overlaysHtml = overlayLayer.html || '';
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
${overlaysHtml}
  </div>
  <script src="./gsap.min.js"><\/script>
  <script>${runtime}<\/script>
</body>
</html>
`;

  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(htmlPath, html);
  const native = writeNativeHyperframesProject(outDir, {
    lang,
    width,
    height,
    duration,
    scenes: nativeScenes,
    animPlan,
    chromeHtml,
    captionsHtml,
    log,
  });
  log(
    `hyperframes: creative compile ${timeline.scenes.length} scenes → ${htmlPath} (${width}x${height}, ${duration.toFixed(2)}s)`,
  );

  return {
    dir: outDir,
    entryFile: 'index.html',
    htmlPath,
    nativeRoot: native.nativeRoot,
    compositionFiles: native.compositionFiles,
    duration,
    width,
    height,
    fps,
    chapters,
    burnCaptions,
    captionSkin,
    captionStyle,
    transitionId,
    visual: 'creative',
  };
}

/** Legacy SoftIn slide layouts (opt-in via video.visual="slides"). */
function compileSlides(project, timeline, { log, layoutEdit = false }) {
  const {
    width,
    height,
    theme,
    safe,
    type,
    fps,
    duration,
    lang,
    outDir,
    chapters,
    geo,
    burnCaptions,
    captionBottom,
    captionSkin,
    captionStyle,
    transitionId,
    overlayLayer,
  } = prepareComposition(project, timeline, { log });

  const sceneHtml = [];
  const animPlan = [];
  const captionCues = [];
  const nativeScenes = [];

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
      `<section class="clip scene" id="${escAttr(sceneDomId)}" data-scene-id="${escAttr(sc.id)}" data-start="${sc.start}" data-duration="${sc.dur}" data-track-index="0" data-track-kind="graphics">
${body}
</section>`,
    );
    nativeScenes.push({ sc, sceneDomId, compositionId: sceneDomId, body, layout });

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
    ? `<div id="captions" class="clip" data-track-kind="captions" data-caption-skin="${escAttr(captionSkin)}" data-start="0" data-duration="${duration}" data-track-index="1" style="bottom:${captionBottom + (chapters.enabled ? Math.round(safe.margin * 0.7) : 0)}px"><div class="caption-pill" id="caption-pill"></div></div>`
    : '';

  const baseCss = compositionCss(theme, {
    width,
    height,
    safeMargin: safe.margin,
    type: project.video.size || '16:9',
    lang,
  });
  const skinCss = burnCaptions ? registryCaptionSkinCss(captionSkin) : '';
  const styleCss = burnCaptions ? captionStyleOverrideCss(captionStyle) : '';
  const css = baseCss + (overlayLayer.css || '') + skinCss + styleCss;

  const chapterBands = chapters.enabled
    ? chapters.items.map((c, i) => ({ i, start: c.start, end: c.end }))
    : [];

  const runtime = `
const DURATION = ${JSON.stringify(duration)};
const CHAPTERS = ${JSON.stringify(chapterBands)};
const CAPTIONS = ${JSON.stringify(captionCues)};
const ANIMS = ${JSON.stringify(animPlan)};

const tl = gsap.timeline({ paused: true });

function showClipsAt(t) {
  document.querySelectorAll('.scene.clip').forEach((el) => {
    const start = Number(el.dataset.start) || 0;
    const dur = Number(el.dataset.duration) || 0;
    const on = t >= start - 1e-6 && t < start + dur - 1e-6;
    el.style.visibility = on ? 'visible' : 'hidden';
    el.style.opacity = on ? '1' : '0';
  });
}
tl.eventCallback('onUpdate', function () { showClipsAt(this.time()); });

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

${overlayLayer.runtime || ''}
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
showClipsAt(0);

window.addEventListener('message', (ev) => {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object') return;
  const timeline = window.__timelines && window.__timelines.apexplain;
  if (!timeline) return;
  if (data.type === 'apexplain-seek' && Number.isFinite(Number(data.t))) {
    timeline.seek(Math.max(0, Number(data.t)));
    showClipsAt(timeline.time());
    return;
  }
  if (data.type === 'apexplain-scene' && Number.isFinite(Number(data.start))) {
    const start = Math.max(0, Number(data.start));
    const dur = Number.isFinite(Number(data.dur)) ? Math.max(0.2, Number(data.dur)) : 1;
    const settle = start + Math.max(0.35, dur - 0.45);
    timeline.seek(Math.min(settle, Math.max(0, DURATION - 0.05)));
    showClipsAt(timeline.time());
  }
});
${layoutEdit ? layoutEditRuntimeScript() : ''}
`;

  const overlaysHtml = overlayLayer.html || '';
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
${overlaysHtml}
  </div>
  <script src="./gsap.min.js"><\/script>
  <script>${runtime}<\/script>
</body>
</html>
`;

  const htmlPath = path.join(outDir, 'index.html');
  fs.writeFileSync(htmlPath, html);
  const native = writeNativeHyperframesProject(outDir, {
    lang,
    width,
    height,
    duration,
    scenes: nativeScenes,
    animPlan,
    chromeHtml,
    captionsHtml,
    log,
  });
  log(
    `hyperframes: slides compile ${timeline.scenes.length} scenes → ${htmlPath} (${width}x${height}, ${duration.toFixed(2)}s)`,
  );

  return {
    dir: outDir,
    entryFile: 'index.html',
    htmlPath,
    nativeRoot: native.nativeRoot,
    compositionFiles: native.compositionFiles,
    duration,
    width,
    height,
    fps,
    chapters,
    burnCaptions,
    visual: 'slides',
  };
}
