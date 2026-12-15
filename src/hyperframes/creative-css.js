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
  const floor = Math.max(22, px(2.6));
  const atLeast = (n, min = floor) => Math.max(min, px(n));
  return {
    u,
    short,
    width: w,
    height: h,
    floor,
    kicker: atLeast(2.4, Math.max(20, px(2.2))),
    headline: atLeast(6.5),
    headlineMin: atLeast(5.0),
    headlineMax: atLeast(8.5),
    sub: atLeast(3.2),
    body: atLeast(3.0),
    label: atLeast(2.4, Math.max(20, px(2.2))),
    bigNum: atLeast(11),
    bigNumMin: atLeast(7),
    bigNumMax: atLeast(14),
    bigUnit: atLeast(3.2),
    stat: atLeast(5.8),
    vs: atLeast(5.0),
    chip: atLeast(2.6),
    badge: atLeast(2.2, Math.max(18, px(2.0))),
    callout: atLeast(2.8),
    quote: atLeast(5.2),
    quoteMin: atLeast(3.8),
    quoteMax: atLeast(6.0),
    quoteAttr: atLeast(2.6),
    tlTime: atLeast(2.2, Math.max(18, px(2.0))),
    tlTitle: atLeast(3.2),
    caption: atLeast(2.8),
    chromeLabel: atLeast(2.2, Math.max(18, px(2.0))),
    gap: px(2.6),
    gapLg: px(3.6),
    padY: px(2.6),
    padX: px(3.0),
    radius: px(2.2),
    radiusSm: px(1.6),
    panelMax: Math.round(w * 0.25),
    cardW: Math.round(w * 0.19),
    splitMin: Math.round(w * 0.17),
    splitMax: Math.round(w * 0.29),
    stepColMax: Math.round(w * 0.48),
    quoteMaxW: Math.round(w * 0.62),
    subMax: Math.round(w * 0.57),
    innerMax: Math.round(w * 0.83),
    tlMax: Math.round(w * 0.48),
    barMax: Math.round(w * 0.47),
    barLabelW: px(11),
    barH: px(2.6),
    stepNum: px(5.2),
    tlDot: px(2.6),
    tlLineLeft: px(2.5),
    emoji: px(4.4),
    emojiHero: px(11),
    emojiBig: px(14.5),
    asset: px(4.8),
    assetHero: px(14.5),
    chromePadX: px(4.4),
    chromePadY: px(2.6),
    chromeBar: Math.max(4, px(0.55)),
  };
}

export function creativeCompositionCss({ width, height, lang = 'en', theme } = {}) {
  const cjk = lang === 'zh-HK' || lang === 'zh-CN';
  const font = cjk
    ? '"Inter","PingFang HK","Noto Sans HK","Avenir Next",system-ui,sans-serif'
    : '"Inter","Avenir Next",system-ui,sans-serif';
  const p = resolveCreativePalette(theme);
  const s = resolveCreativeScale(width, height);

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
  display: flex; align-items: center; justify-content: center;
  visibility: hidden;
}
.scene-inner {
  width: min(${s.innerMax}px, 90%); text-align: center; position: relative;
}
.kicker {
  font-size: ${s.kicker}px; letter-spacing: 0.22em; text-transform: uppercase;
  color: var(--muted); font-weight: 600; margin-bottom: ${s.gap}px;
}
.headline {
  font-size: clamp(${s.headlineMin}px, ${s.headline}px, ${s.headlineMax}px);
  line-height: 1.08; font-weight: 800; letter-spacing: -0.03em;
}
.headline em, .headline .em { font-style: normal; color: var(--sun); }
.sub {
  margin-top: ${s.gap}px; font-size: ${s.sub}px; color: var(--muted); line-height: 1.35;
  max-width: ${s.subMax}px; margin-left: auto; margin-right: auto;
}
.big-num {
  font-size: clamp(${s.bigNumMin}px, ${s.bigNum}px, ${s.bigNumMax}px);
  font-weight: 900; letter-spacing: -0.04em; color: var(--earth); line-height: 1;
}
.big-num .unit {
  font-size: ${s.bigUnit}px; color: var(--muted); font-weight: 600; margin-left: ${Math.round(s.u * 1.3)}px;
}
.gap-row, .chip-row, .year-pair, .card-row, .step-col, .flow-row {
  display: flex; gap: ${s.gap}px; justify-content: center; flex-wrap: wrap; margin-top: ${s.gap}px;
}
.panel, .card, .year-card, .rule-card, .step-item {
  background: var(--card); border: 1px solid var(--border);
  border-radius: ${s.radius}px; padding: ${s.padY}px ${s.padX}px;
  box-shadow: 0 10px 28px var(--shadow);
}
.panel { flex: 1; max-width: ${s.panelMax}px; text-align: left; }
.panel h3, .card h3 {
  font-size: ${s.label}px; color: var(--muted); margin-bottom: ${Math.round(s.u * 1.1)}px; font-weight: 600;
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
  margin: ${s.gap}px auto 0; max-width: ${s.subMax}px; text-align: left;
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
  display: flex; gap: ${s.gapLg}px; justify-content: center; align-items: stretch;
  flex-wrap: wrap; margin-top: ${s.gap}px; text-align: left;
}
.split-col {
  flex: 1; min-width: ${s.splitMin}px; max-width: ${s.splitMax}px;
  background: var(--card); border: 1px solid var(--border);
  border-radius: ${s.radius}px; padding: ${s.padY}px ${s.padX}px;
  box-shadow: 0 10px 28px var(--shadow);
}
.split-col h3 {
  font-size: ${s.label}px; color: var(--muted); margin-bottom: ${Math.round(s.u * 1.1)}px; font-weight: 600;
}
.split-col p { font-size: ${s.body}px; font-weight: 600; line-height: 1.35; }
.step-col {
  flex-direction: column; align-items: stretch; max-width: ${s.stepColMax}px;
  margin-left: auto; margin-right: auto;
}
.step-item {
  display: flex; align-items: center; gap: ${Math.round(s.u * 1.85)}px; text-align: left;
  font-size: ${s.sub}px; font-weight: 700;
}
.step-num {
  flex-shrink: 0; width: ${s.stepNum}px; height: ${s.stepNum}px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: color-mix(in srgb, var(--earth) 22%, transparent); color: var(--earth); font-weight: 800;
  font-size: ${s.label}px;
}
.card { width: ${s.cardW}px; text-align: left; font-size: ${s.body}px; font-weight: 700; }
.flow-row { align-items: center; }
.flow-node {
  padding: ${Math.round(s.u * 2)}px ${s.padX}px; border-radius: ${s.radiusSm}px; background: var(--card);
  border: 1px solid var(--border); font-size: ${s.body}px; font-weight: 700;
  box-shadow: 0 8px 24px var(--shadow);
}
.flow-arrow { color: var(--sun); font-size: ${s.vs}px; font-weight: 800; }
.quote-text {
  font-size: clamp(${s.quoteMin}px, ${s.quote}px, ${s.quoteMax}px);
  font-weight: 700; line-height: 1.25; max-width: ${s.quoteMaxW}px; margin: 0 auto;
}
.quote-attr { margin-top: ${s.gap}px; font-size: ${s.quoteAttr}px; color: var(--muted); }
.tl {
  max-width: ${s.tlMax}px; margin: ${s.gap}px auto 0; text-align: left;
  position: relative; padding-left: ${Math.round(s.u * 0.75)}px;
}
.tl::before {
  content: ""; position: absolute; left: ${s.tlLineLeft}px; top: ${Math.round(s.u * 1.1)}px;
  bottom: ${Math.round(s.u * 1.1)}px; width: 3px;
  background: color-mix(in srgb, var(--earth) 40%, transparent); border-radius: 999px;
}
.tl-item {
  display: flex; align-items: flex-start; gap: ${Math.round(s.u * 2)}px;
  margin: 0 0 ${s.gap}px; position: relative;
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
.bar-chart { max-width: ${s.barMax}px; margin: ${s.gap}px auto 0; text-align: left; }
.bar-row { display: flex; align-items: center; gap: ${Math.round(s.u * 1.5)}px; margin: ${Math.round(s.u * 1.3)}px 0; }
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
.hero-asset {
  width: ${s.assetHero}px; height: ${s.assetHero}px; margin: 0 0 ${Math.round(s.u * 1.7)}px; display: block;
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
`;
}
