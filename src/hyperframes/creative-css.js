/**
 * Kinetic / science-explainer CSS for creative HyperFrames compositions.
 * Class contract: see FREEFORM_CLASSES / FREEFORM_PATTERNS in creative-classes.js
 * (hero, stat, compare, cards, steps, flow, timeline, quote, bars, chips + badge/callout/split).
 *
 * Palette follows video.theme (studio | dark) from src/theme.js — not a fixed sci-fi look.
 */
import { FREEFORM_CLASSES } from './creative-classes.js';
import { getTheme } from '../theme.js';

export { FREEFORM_CLASSES };

/**
 * Map Apexplain theme tokens → creative CSS variables + icon accent.
 * @param {object|string} [theme] from getTheme / createFrameContext, or theme id
 */
export function resolveCreativePalette(theme) {
  const t = theme && typeof theme === 'object' && theme.id ? theme : getTheme(theme);
  const dark = t.id === 'dark';
  return {
    id: t.id,
    void: t.bg,
    voidMid: t.bgBottom || t.bg,
    ink: t.ink,
    muted: t.muted,
    sun: t.accent,
    // Secondary accents not in theme.js — tuned per ground so components stay readable.
    earth: dark ? '#5eb8e0' : '#1f6f8b',
    accent: dark ? '#7cffb2' : '#1f8a62',
    warn: dark ? '#ff6b6b' : '#c23b3b',
    card: t.card,
    border: t.border,
    shadow: t.shadow || (dark ? 'rgba(0,0,0,0.35)' : 'rgba(40,24,8,0.08)'),
    wash: t.wash || 'transparent',
    star: dark ? 'rgba(246, 237, 217, 0.45)' : 'rgba(26, 22, 17, 0.28)',
    chromeTrack: dark ? 'rgba(246, 237, 217, 0.12)' : 'rgba(26, 22, 17, 0.12)',
    captionBg: dark ? 'rgba(20, 17, 12, 0.78)' : 'rgba(255, 253, 248, 0.88)',
    glowSun: dark ? 'rgba(240, 180, 41, 0.12)' : 'rgba(216, 150, 18, 0.14)',
    glowEarth: dark ? 'rgba(94, 184, 224, 0.1)' : 'rgba(31, 111, 139, 0.1)',
  };
}

/**
 * Frame-relative type + component scale (short-side unit, same idea as slides theme-css).
 * Hero ≈ 5–8% of short side; body ≈ 2.8–3.5%; labels ≥ ~2.2% (soft floor ~2.6% for load-bearing).
 */
export function resolveCreativeScale(width = 1920, height = 1080) {
  const w = Math.max(1, Number(width) || 1920);
  const h = Math.max(1, Number(height) || 1080);
  const short = Math.min(w, h);
  const u = short / 100;
  const px = (n) => Math.round(u * n);
  const floor = Math.max(28, px(3.2));
  const atLeast = (n, min = floor) => Math.max(min, px(n));
  return {
    u,
    short,
    width: w,
    height: h,
    floor,
    kicker: atLeast(3.0, Math.max(24, px(2.8))),
    headline: atLeast(8.0),
    headlineMin: atLeast(6.5),
    headlineMax: atLeast(10.5),
    sub: atLeast(4.0),
    body: atLeast(3.8),
    label: atLeast(3.0, Math.max(24, px(2.8))),
    bigNum: atLeast(13),
    bigNumMin: atLeast(9),
    bigNumMax: atLeast(16),
    bigUnit: atLeast(4.0),
    stat: atLeast(7.0),
    vs: atLeast(6.0),
    chip: atLeast(3.2),
    badge: atLeast(2.8, Math.max(22, px(2.6))),
    callout: atLeast(3.4),
    quote: atLeast(6.2),
    quoteMin: atLeast(4.8),
    quoteMax: atLeast(7.5),
    quoteAttr: atLeast(3.2),
    tlTime: atLeast(2.8, Math.max(22, px(2.6))),
    tlTitle: atLeast(4.0),
    caption: atLeast(3.4),
    chromeLabel: atLeast(2.8, Math.max(22, px(2.6))),
    gap: px(3.2),
    gapLg: px(4.4),
    // Card/panel inset — keep type clear of edges (was too tight vs large body type).
    padY: px(3.4),
    padX: px(3.8),
    radius: px(2.2),
    radiusSm: px(1.6),
    // Spread: columns share the safe width (no tight mid-frame caps).
    panelMax: Math.round(w * 0.46),
    cardW: Math.round(w * 0.3),
    splitMin: Math.round(w * 0.28),
    splitMax: Math.round(w * 0.48),
    stepColMax: Math.round(w * 0.92),
    quoteMaxW: Math.round(w * 0.92),
    subMax: Math.round(w * 0.92),
    innerMax: Math.round(w * 0.86),
    tlMax: Math.round(w * 0.92),
    barMax: Math.round(w * 0.92),
    barLabelW: px(11),
    barH: px(2.6),
    stepNum: px(5.2),
    tlDot: px(2.6),
    tlLineLeft: px(2.5),
    emoji: px(4.4),
    emojiHero: px(11),
    emojiBig: px(14.5),
    asset: px(14),
    assetHero: px(42),
    // Cap heroes so dense split/flow scenes stay inside the safe stage.
    assetHeroMaxH: Math.round(short * 0.28),
    assetHeroMaxW: Math.round(w * 0.34),
    stripHeroMaxH: Math.round(short * 0.2),
    claim: atLeast(3.6),
    chromePadX: px(4.4),
    chromePadY: px(2.6),
    chromeBar: Math.max(4, px(0.55)),
  };
}

export function creativeCompositionCss({ width, height, lang = 'en', theme, safeMargin } = {}) {
  const cjk = lang === 'zh-HK' || lang === 'zh-CN';
  const font = cjk
    ? '"Inter","PingFang HK","Noto Sans HK","Avenir Next",system-ui,sans-serif'
    : '"Inter","Avenir Next",system-ui,sans-serif';
  const p = resolveCreativePalette(theme);
  const s = resolveCreativeScale(width, height);
  const margin =
    Number.isFinite(safeMargin) && safeMargin >= 0
      ? Math.round(safeMargin)
      : Math.round(Math.min(s.width, s.height) * 0.07);

  return `
:root {
  --void: ${p.void};
  --void-mid: ${p.voidMid};
  --ink: ${p.ink};
  --muted: ${p.muted};
  --sun: ${p.sun};
  --earth: ${p.earth};
  --accent: ${p.accent};
  --warn: ${p.warn};
  --card: ${p.card};
  --border: ${p.border};
  --shadow: ${p.shadow};
  --wash: ${p.wash};
  --star: ${p.star};
  --chrome-track: ${p.chromeTrack};
  --caption-bg: ${p.captionBg};
  --glow-sun: ${p.glowSun};
  --glow-earth: ${p.glowEarth};
  --font: ${font};
  --u: ${s.u}px;
  --type-floor: ${s.floor}px;
  --type-headline: ${s.headline}px;
  --type-body: ${s.body}px;
  --type-label: ${s.label}px;
}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body {
  width: ${s.width}px; height: ${s.height}px; overflow: hidden;
  background: var(--void); font-family: var(--font); color: var(--ink);
}
#stage {
  position: relative; width: ${s.width}px; height: ${s.height}px;
  background-color: var(--void);
  background-image:
    linear-gradient(180deg, var(--void) 0%, var(--void-mid) 100%),
    radial-gradient(ellipse at 72% 22%, var(--wash) 0%, transparent 55%),
    radial-gradient(circle at 18% 72%, var(--glow-earth), transparent 40%),
    radial-gradient(circle at 82% 22%, var(--glow-sun), transparent 35%);
}
.stars { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.star {
  position: absolute; width: 2px; height: 2px; border-radius: 50%;
  background: var(--star); opacity: 0.55;
}
.scene {
  position: absolute; inset: 0;
  display: flex; align-items: stretch; justify-content: stretch;
  padding: ${margin}px; box-sizing: border-box;
  overflow: hidden;
  visibility: hidden;
}
.scene-inner {
  width: 100%; height: 100%; max-width: 100%; max-height: 100%;
  min-height: 0; min-width: 0;
  text-align: center; position: relative;
  /* flex-start: match New HTML viewer — avoid vertically centering short stacks. */
  display: flex; flex-direction: column; justify-content: flex-start; align-items: stretch;
  gap: ${s.gap}px;
  overflow: hidden;
  box-sizing: border-box;
  transform-origin: center center;
}
/* Children size to content — do not flex-grow into empty stage height (caused tall hollow cards). */
.scene-inner > * {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
}
/* Review layout editor may pin nodes absolute (left/top); keep them inside the stage. */
.scene-inner > [style*="position: absolute"],
.scene-inner > [style*="position:absolute"] {
  flex: none;
  max-width: none;
  margin: 0;
}
.kicker {
  font-size: ${s.kicker}px; letter-spacing: 0.22em; text-transform: uppercase;
  color: var(--muted); font-weight: 600;
  flex-shrink: 0;
}
.headline {
  font-size: clamp(${s.headlineMin}px, ${s.headline}px, ${s.headlineMax}px);
  line-height: 1.12; font-weight: 800; letter-spacing: -0.03em;
  max-width: 100%;
  overflow-wrap: anywhere;
  flex-shrink: 0;
}
.headline em, .headline .em { font-style: normal; color: var(--sun); }
.sub {
  font-size: ${s.sub}px; color: var(--muted); line-height: 1.35;
  max-width: ${s.subMax}px; width: 100%; margin-left: auto; margin-right: auto;
  overflow-wrap: anywhere;
}
.big-num {
  font-size: clamp(${s.bigNumMin}px, ${s.bigNum}px, ${s.bigNumMax}px);
  font-weight: 900; letter-spacing: -0.04em; color: var(--earth); line-height: 1;
}
.big-num .unit {
  font-size: ${s.bigUnit}px; color: var(--muted); font-weight: 600; margin-left: ${Math.round(s.u * 1.3)}px;
}
.gap-row, .year-pair, .card-row, .flow-row {
  display: flex; gap: ${s.gapLg}px; justify-content: space-between; align-items: stretch;
  flex-wrap: nowrap; width: 100%; max-width: 100%;
  min-height: 0; min-width: 0;
}
.chip-row {
  display: flex; gap: ${s.gap}px; justify-content: space-evenly; align-items: center;
  flex-wrap: wrap; width: 100%; max-width: 100%;
}
.panel, .card, .year-card, .rule-card, .step-item {
  background: var(--card); border: 1px solid var(--border);
  border-radius: ${s.radius}px; padding: ${s.padY}px ${s.padX}px;
  box-shadow: 0 10px 28px var(--shadow);
  box-sizing: border-box;
  /* Prefer wrapping over clipping glyphs — overflow:hidden was cutting CJK mid-character. */
  overflow: visible;
  min-width: 0;
  height: auto;
  max-width: 100%;
}
.panel { flex: 1 1 0; min-width: 0; max-width: ${s.panelMax}px; text-align: left; }
/* Autogenerate often uses <h2> inside panels; without this, browser default h2 overflows. */
.panel h2, .card h2, .flow-node h2, .step-item h2, .split-col h2 {
  font-size: ${s.body}px; font-weight: 800; line-height: 1.25; letter-spacing: -0.02em;
  color: var(--ink); margin: 0; max-width: 100%;
  overflow-wrap: anywhere; word-break: break-word;
}
.panel h3, .card h3 {
  font-size: ${s.label}px; color: var(--muted); margin-bottom: ${Math.round(s.u * 1.1)}px; font-weight: 600;
  overflow-wrap: anywhere; max-width: 100%;
}
.panel p, .card p, .flow-node p, .step-item p, .split-col p, .claim {
  overflow-wrap: anywhere; word-break: break-word; max-width: 100%;
}
.claim {
  font-size: ${s.claim}px; font-weight: 800; line-height: 1.3; color: var(--ink); margin: 0;
}
.title-lock {
  flex: 0 0 auto; width: 100%; max-width: 100%;
  display: flex; flex-direction: column; align-items: center; gap: ${Math.round(s.u * 1.2)}px;
}
.photo-row, .photo-strip {
  display: flex; gap: ${s.gap}px; justify-content: center; align-items: center;
  flex-wrap: nowrap; width: 100%; max-width: 100%; min-width: 0;
}
.photo-row > .hero-asset, .photo-strip > .hero-asset, .card-row > .hero-asset,
.card-row > .card > .hero-asset, .card-row > .panel > .hero-asset {
  flex: 1 1 0; min-width: 0;
  width: auto; height: auto;
  max-width: 100%;
  max-height: ${s.stripHeroMaxH}px;
  aspect-ratio: auto;
  object-fit: contain;
  margin: 0;
}
.panel .value, .card .value, .stat-value {
  font-size: ${s.stat}px; font-weight: 800; letter-spacing: -0.03em; color: var(--earth);
}
.panel.warn .value { color: var(--warn); }
.vs, .drift-arrow { font-size: ${s.vs}px; align-self: center; color: var(--warn); font-weight: 800; }
.chip, .badge {
  font-size: ${s.chip}px; font-weight: 700; padding: ${Math.round(s.u * 1.3)}px ${Math.round(s.u * 2.2)}px;
  border-radius: ${s.radiusSm}px;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  color: var(--accent);
  display: inline-flex; align-items: center; justify-content: center;
}
.badge {
  font-size: ${s.badge}px; padding: ${Math.round(s.u * 0.9)}px ${Math.round(s.u * 1.7)}px;
  border-radius: 999px; letter-spacing: 0.04em;
  background: color-mix(in srgb, var(--earth) 14%, transparent);
  border-color: color-mix(in srgb, var(--earth) 40%, transparent); color: var(--earth);
}
.callout, .alert {
  margin: ${s.gap}px auto 0; max-width: ${s.subMax}px; width: 100%; text-align: left;
  padding: ${Math.round(s.u * 2)}px ${s.padX}px; border-radius: ${s.radiusSm}px;
  font-size: ${s.callout}px; font-weight: 600; line-height: 1.35;
  background: color-mix(in srgb, var(--sun) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--sun) 38%, transparent); color: var(--ink);
}
.alert {
  background: color-mix(in srgb, var(--warn) 12%, transparent);
  border-color: color-mix(in srgb, var(--warn) 40%, transparent);
}
.split {
  display: flex; gap: ${s.gapLg}px; justify-content: space-between; align-items: flex-start;
  flex-wrap: nowrap; width: 100%; max-width: 100%; text-align: left;
  min-height: 0; min-width: 0; overflow: visible;
}
/* Anonymous split columns from Autogenerate (<div class="split"><div>…</div><div>…</div>). */
.split > * {
  flex: 1 1 0;
  min-width: 0;
  max-width: 100%;
  display: flex;
  flex-direction: column;
  gap: ${s.gap}px;
  align-items: stretch;
  overflow: visible;
}
.split-col {
  flex: 1 1 0; min-width: ${s.splitMin}px; max-width: ${s.splitMax}px;
  background: var(--card); border: 1px solid var(--border);
  border-radius: ${s.radius}px; padding: ${s.padY}px ${s.padX}px;
  box-shadow: 0 10px 28px var(--shadow);
  overflow: hidden; box-sizing: border-box;
}
.split-col h3 {
  font-size: ${s.label}px; color: var(--muted); margin-bottom: ${Math.round(s.u * 1.1)}px; font-weight: 600;
  overflow-wrap: anywhere;
}
.split-col p { font-size: ${s.body}px; font-weight: 600; line-height: 1.35; }
/* Scene content boxes must never hide their own content.
   The New HTML PPT pack and Apply layout write absolute px boxes with
   overflow:hidden; when a child (headline, step, badge) is taller or wider
   than that stale box the text is sliced away — Make showed a half-cut
   headline while the Review preview looked fine (edit mode forces
   overflow:visible). Only the stage (.scene / .scene-inner) clips.
   !important so the inline overflow:hidden of a packed box cannot win. */
.scene-inner .split,
.scene-inner .split > *,
.scene-inner .card-row,
.scene-inner .card-row > *,
.scene-inner .flow-row,
.scene-inner .flow-row > *,
.scene-inner .gap-row,
.scene-inner .gap-row > *,
.scene-inner .chip-row,
.scene-inner .step-col,
.scene-inner .step-col > *,
.scene-inner .panel,
.scene-inner .panel > *,
.scene-inner .card,
.scene-inner .card > *,
.scene-inner .quote-text,
.scene-inner .quote-text > *,
.scene-inner .quote-attr { overflow: visible !important; }
.step-col {
  display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start;
  gap: ${s.gap}px; max-width: ${s.stepColMax}px;
  width: 100%; margin-left: auto; margin-right: auto;
  min-height: 0; overflow: hidden; flex: 1 1 auto;
}
.step-item {
  display: flex; align-items: center; gap: ${Math.round(s.u * 1.85)}px; text-align: left;
  font-size: ${s.sub}px; font-weight: 700;
  flex: 0 1 auto; min-height: 0; min-width: 0; max-width: 100%;
  padding: ${Math.round(s.u * 1.2)}px ${Math.round(s.u * 1.6)}px;
}
.step-item .panel {
  flex: 1 1 auto; max-width: none; width: 100%;
  padding: ${Math.round(s.u * 1.6)}px ${Math.round(s.u * 2)}px;
}
.step-num {
  flex-shrink: 0; width: ${s.stepNum}px; height: ${s.stepNum}px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: color-mix(in srgb, var(--earth) 22%, transparent); color: var(--earth); font-weight: 800;
  font-size: ${s.label}px;
}
.card {
  flex: 1 1 0; min-width: 0; width: auto; max-width: ${s.cardW}px;
  text-align: left; font-size: ${s.body}px; font-weight: 700;
  display: flex; flex-direction: column; align-items: stretch; gap: ${Math.round(s.u * 1.2)}px;
  height: auto; align-self: stretch;
}
.card .asset-img, .panel .asset-img, .card .hero-asset, .panel .hero-asset {
  flex-shrink: 0;
  width: auto;
  max-width: 100%;
  height: auto;
  max-height: ${s.stripHeroMaxH}px;
  aspect-ratio: auto;
  object-fit: contain;
  margin-left: auto; margin-right: auto;
  display: block;
}
.flow-row { align-items: stretch; }
.flow-node {
  flex: 1 1 0; min-width: 0; text-align: center;
  padding: ${s.padY}px ${s.padX}px; border-radius: ${s.radiusSm}px; background: var(--card);
  border: 1px solid var(--border); font-size: ${s.body}px; font-weight: 700; line-height: 1.3;
  box-shadow: 0 8px 24px var(--shadow);
  box-sizing: border-box; overflow: visible; height: auto;
  display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
  gap: ${Math.round(s.u * 1.4)}px;
}
.flow-node .badge, .flow-node .chip {
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.2;
}
.flow-arrow { flex: 0 0 auto; color: var(--sun); font-size: ${s.vs}px; font-weight: 800; align-self: center; }
.quote-text {
  font-size: clamp(${s.quoteMin}px, ${s.quote}px, ${s.quoteMax}px);
  font-weight: 700; line-height: 1.25; max-width: ${s.quoteMaxW}px; width: 100%; margin: 0 auto;
  overflow: visible;
}
.quote-attr { margin-top: ${s.gap}px; font-size: ${s.quoteAttr}px; color: var(--muted); }
.tl {
  max-width: ${s.tlMax}px; width: 100%; margin: ${s.gap}px auto 0; text-align: left;
  position: relative; padding-left: ${Math.round(s.u * 0.75)}px;
}
.tl::before {
  content: ""; position: absolute; left: ${s.tlLineLeft}px; top: ${Math.round(s.u * 1.1)}px;
  bottom: ${Math.round(s.u * 1.1)}px; width: 3px;
  background: color-mix(in srgb, var(--earth) 40%, transparent); border-radius: 999px;
}
.tl-item {
  display: flex; align-items: flex-start; gap: ${Math.round(s.u * 2)}px;
  margin: 0 0 ${s.gapLg}px; position: relative;
}
.tl-item:last-child { margin-bottom: 0; }
.tl-dot {
  flex-shrink: 0; width: ${s.tlDot}px; height: ${s.tlDot}px;
  margin-left: ${Math.round(s.u * 0.55)}px; margin-top: ${Math.round(s.u * 0.75)}px;
  border-radius: 50%; background: var(--earth);
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--earth) 20%, transparent);
}
.tl-body { flex: 1; padding-top: 2px; }
.tl-time {
  font-size: ${s.tlTime}px; letter-spacing: 0.12em; text-transform: uppercase;
  color: var(--muted); font-weight: 600; margin-bottom: ${Math.round(s.u * 0.55)}px;
}
.tl-title { font-size: ${s.tlTitle}px; font-weight: 700; line-height: 1.25; }
.bar-chart { max-width: ${s.barMax}px; width: 100%; margin: ${s.gap}px auto 0; text-align: left; }
.bar-row { display: flex; align-items: center; gap: ${Math.round(s.u * 1.5)}px; margin: ${Math.round(s.u * 2)}px 0; }
.bar-label { width: ${s.barLabelW}px; font-size: ${s.label}px; color: var(--muted); font-weight: 600; }
.bar-track {
  flex: 1; height: ${s.barH}px; border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 10%, transparent);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  width: 0;
  background: var(--accent);
  border-radius: 999px;
  transform-origin: left center;
  will-change: transform;
}
.icon { display: inline-flex; vertical-align: middle; }
.icon svg { display: block; }
.emoji {
  width: ${s.emoji}px; height: ${s.emoji}px; object-fit: contain;
  margin-right: ${Math.round(s.u * 1.1)}px;
  display: inline-block; vertical-align: middle;
}
.emoji.hero-emoji, .hero-media .emoji {
  width: ${s.emojiHero}px; height: ${s.emojiHero}px; margin: 0 0 ${Math.round(s.u * 1.7)}px;
  display: block;
}
.emoji.big, .bleed-emoji { width: ${s.emojiBig}px; height: ${s.emojiBig}px; }
.asset-img {
  width: ${s.asset}px; height: ${s.asset}px; object-fit: cover; border-radius: ${Math.round(s.u * 1.1)}px;
  margin-right: ${Math.round(s.u * 1.1)}px; vertical-align: middle; display: inline-block;
}
.hero-asset, .asset-feature {
  /* Keep the photo's native aspect ratio; shrink to fit — never crop via cover/4:3 box. */
  width: auto;
  height: auto;
  max-width: min(${s.assetHero}px, ${s.assetHeroMaxW}px, 100%);
  max-height: ${s.assetHeroMaxH}px;
  aspect-ratio: auto;
  object-fit: contain;
  object-position: center;
  margin: 0 auto ${Math.round(s.u * 1.7)}px; display: block;
  border-radius: ${Math.round(s.u * 1.4)}px;
}
.panel .emoji, .card .emoji, .step-item .emoji { margin-right: ${Math.round(s.u * 1.3)}px; }
#chrome {
  position: absolute; left: 0; right: 0; bottom: 0;
  padding: ${s.chromePadY}px ${s.chromePadX}px ${Math.round(s.u * 2.6)}px; pointer-events: none;
}
.chrome-bar {
  height: ${s.chromeBar}px; border-radius: 999px; background: var(--chrome-track); overflow: hidden;
}
.chrome-fill { height: 100%; width: 0; background: var(--earth); }
.chrome-labels {
  display: flex; justify-content: space-between; margin-bottom: ${Math.round(s.u * 0.9)}px;
  font-size: ${s.chromeLabel}px; color: var(--muted); font-weight: 600;
}
.chrome-label.active { color: var(--ink); }
#captions {
  position: absolute; left: 0; right: 0; display: flex; justify-content: center;
  pointer-events: none;
}
.caption-pill {
  max-width: 86%; padding: ${Math.round(s.u * 1.3)}px ${s.padX}px; border-radius: ${s.radiusSm}px;
  background: var(--caption-bg); border: 1px solid var(--border);
  font-size: ${s.caption}px; font-weight: 600; opacity: 0; transform: translateY(8px);
  color: var(--ink);
}
.caption-pill.show { opacity: 1; transform: translateY(0); transition: opacity .2s, transform .2s; }

/* Density: shrink type / heroes / gaps when compile marks the scene compact or packed. */
.scene[data-density="compact"] .scene-inner { gap: ${Math.round(s.gap * 0.7)}px; }
.scene[data-density="compact"] .headline {
  font-size: clamp(${Math.round(s.headlineMin * 0.85)}px, ${Math.round(s.headline * 0.82)}px, ${Math.round(s.headlineMax * 0.85)}px);
}
.scene[data-density="compact"] .kicker { font-size: ${Math.round(s.kicker * 0.9)}px; }
.scene[data-density="compact"] .sub, .scene[data-density="compact"] .claim {
  font-size: ${Math.round(s.sub * 0.88)}px;
}
.scene[data-density="compact"] .panel h2, .scene[data-density="compact"] .card h2,
.scene[data-density="compact"] .flow-node, .scene[data-density="compact"] .flow-node h2,
.scene[data-density="compact"] .step-item h2 {
  font-size: ${Math.round(s.body * 0.82)}px;
}
.scene[data-density="compact"] .hero-asset, .scene[data-density="compact"] .asset-feature {
  max-height: ${Math.round(s.assetHeroMaxH * 0.75)}px;
}
.scene[data-density="compact"] .photo-row > .hero-asset,
.scene[data-density="compact"] .photo-strip > .hero-asset,
.scene[data-density="compact"] .card-row > .hero-asset {
  max-height: ${Math.round(s.stripHeroMaxH * 0.85)}px;
}
.scene[data-density="compact"] .gap-row, .scene[data-density="compact"] .card-row,
.scene[data-density="compact"] .flow-row, .scene[data-density="compact"] .split,
.scene[data-density="compact"] .photo-row, .scene[data-density="compact"] .photo-strip {
  gap: ${Math.round(s.gapLg * 0.7)}px;
}
.scene[data-density="compact"] .step-col { gap: ${Math.round(s.gap * 0.65)}px; }
.scene[data-density="compact"] .panel, .scene[data-density="compact"] .card,
.scene[data-density="compact"] .flow-node, .scene[data-density="compact"] .step-item {
  padding: ${Math.round(s.padY * 0.75)}px ${Math.round(s.padX * 0.8)}px;
}
.scene[data-density="compact"] .tl-item { margin-bottom: ${Math.round(s.gapLg * 0.55)}px; }
.scene[data-density="compact"] .tl-time { font-size: ${Math.round(s.tlTime * 0.9)}px; }
.scene[data-density="compact"] .tl-title { font-size: ${Math.round(s.tlTitle * 0.88)}px; }
.scene[data-density="compact"] .tl-detail, .scene[data-density="compact"] .tl-body p {
  font-size: ${Math.round(s.body * 0.85)}px; margin: 0;
}

.scene[data-density="packed"] .scene-inner { gap: ${Math.round(s.gap * 0.32)}px; justify-content: flex-start; }
.scene[data-density="packed"] .headline {
  font-size: clamp(${Math.round(s.headlineMin * 0.65)}px, ${Math.round(s.headline * 0.6)}px, ${Math.round(s.headlineMax * 0.65)}px);
  line-height: 1.06;
}
.scene[data-density="packed"] .kicker { font-size: ${Math.round(s.kicker * 0.72)}px; letter-spacing: 0.12em; }
.scene[data-density="packed"] .sub, .scene[data-density="packed"] .claim,
.scene[data-density="packed"] .quote-text {
  font-size: ${Math.round(s.sub * 0.72)}px;
}
.scene[data-density="packed"] .panel h2, .scene[data-density="packed"] .card h2,
.scene[data-density="packed"] .flow-node, .scene[data-density="packed"] .flow-node h2,
.scene[data-density="packed"] .step-item h2 {
  font-size: ${Math.max(22, Math.round(s.body * 0.68))}px;
  line-height: 1.2;
}
.scene[data-density="packed"] .step-num {
  width: ${Math.round(s.stepNum * 0.72)}px; height: ${Math.round(s.stepNum * 0.72)}px;
  font-size: ${Math.round(s.label * 0.75)}px;
}
.scene[data-density="packed"] .hero-asset, .scene[data-density="packed"] .asset-feature {
  max-height: ${Math.round(s.assetHeroMaxH * 0.55)}px;
}
.scene[data-density="packed"] .photo-row > .hero-asset,
.scene[data-density="packed"] .photo-strip > .hero-asset,
.scene[data-density="packed"] .card-row > .hero-asset {
  max-height: ${Math.round(s.stripHeroMaxH * 0.7)}px;
}
.scene[data-density="packed"] .gap-row, .scene[data-density="packed"] .card-row,
.scene[data-density="packed"] .flow-row, .scene[data-density="packed"] .split,
.scene[data-density="packed"] .photo-row, .scene[data-density="packed"] .photo-strip {
  gap: ${Math.round(s.gap * 0.55)}px;
}
/* Split columns are flex stacks — their gap was still full size and blew the right panel past 1080. */
.scene[data-density="packed"] .split > * { gap: ${Math.round(s.gap * 0.35)}px; }
.scene[data-density="packed"] .step-col { gap: ${Math.round(s.u * 1.1)}px; }
.scene[data-density="packed"] .panel, .scene[data-density="packed"] .card,
.scene[data-density="packed"] .flow-node, .scene[data-density="packed"] .step-item {
  padding: ${Math.round(s.u * 1.1)}px ${Math.round(s.u * 1.5)}px;
  box-shadow: 0 4px 14px var(--shadow);
}
.scene[data-density="packed"] .badge, .scene[data-density="packed"] .chip {
  font-size: ${Math.max(15, Math.round(s.badge * 0.8))}px;
  padding: ${Math.round(s.u * 0.45)}px ${Math.round(s.u * 0.95)}px;
}
.scene[data-density="packed"] .panel > .chip,
.scene[data-density="packed"] .panel > .badge {
  width: 100%;
  box-sizing: border-box;
  justify-content: flex-start;
}
.scene[data-density="packed"] .tl { margin-top: 0; }
.scene[data-density="packed"] .tl-item { margin-bottom: ${Math.round(s.gap * 0.4)}px; gap: ${Math.round(s.u * 1.0)}px; }
.scene[data-density="packed"] .tl-time { font-size: ${Math.max(15, Math.round(s.tlTime * 0.72))}px; margin-bottom: 0; }
.scene[data-density="packed"] .tl-title { font-size: ${Math.max(17, Math.round(s.tlTitle * 0.68))}px; line-height: 1.15; }
.scene[data-density="packed"] .tl-detail, .scene[data-density="packed"] .tl-body p {
  font-size: ${Math.max(14, Math.round(s.body * 0.68))}px; line-height: 1.2; margin: 0;
}
.scene[data-density="packed"] .tl-dot {
  width: ${Math.round(s.tlDot * 0.7)}px; height: ${Math.round(s.tlDot * 0.7)}px;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--earth) 18%, transparent);
  margin-top: ${Math.round(s.u * 0.35)}px;
}
.scene[data-density="packed"] .stat { gap: ${Math.round(s.u * 0.4)}px; }
.scene[data-density="packed"] .big-num {
  font-size: clamp(${Math.round(s.bigNumMin * 0.55)}px, ${Math.round(s.bigNum * 0.5)}px, ${Math.round(s.bigNumMax * 0.55)}px);
  line-height: 0.95;
}
.scene[data-density="packed"] .big-num .unit {
  font-size: ${Math.max(16, Math.round(s.bigUnit * 0.7))}px;
  margin-left: ${Math.round(s.u * 0.7)}px;
}
.scene[data-density="packed"] .stat-note { font-size: ${Math.round(s.sub * 0.7)}px; margin: 0; }
.scene[data-density="packed"] .callout, .scene[data-density="packed"] .alert {
  font-size: ${Math.max(15, Math.round(s.callout * 0.7))}px;
  padding: ${Math.round(s.u * 0.85)}px ${Math.round(s.padX * 0.6)}px;
  margin: ${Math.round(s.gap * 0.25)}px 0 0;
}
`;
}
