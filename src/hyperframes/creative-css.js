/**
 * Kinetic / science-explainer CSS for creative HyperFrames compositions.
 * Class contract: see FREEFORM_CLASSES / FREEFORM_PATTERNS in creative-classes.js
 * (hero, stat, compare, cards, steps, flow, timeline, quote, bars, chips + badge/callout/split).
 */
import { FREEFORM_CLASSES } from './creative-classes.js';

export { FREEFORM_CLASSES };

export function creativeCompositionCss({ width, height, lang = 'en' } = {}) {
  const cjk = lang === 'zh-HK' || lang === 'zh-CN';
  const font = cjk
    ? '"Inter","PingFang HK","Noto Sans HK","Avenir Next",system-ui,sans-serif'
    : '"Inter","Avenir Next",system-ui,sans-serif';
  return `
:root {
  --void: #070b14;
  --ink: #f4f7ff;
  --muted: #9aa8c7;
  --sun: #ffb020;
  --earth: #3ec6ff;
  --accent: #7cffb2;
  --warn: #ff6b6b;
  --card: rgba(255,255,255,0.06);
  --font: ${font};
}
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body {
  width: ${width}px; height: ${height}px; overflow: hidden;
  background: var(--void); font-family: var(--font); color: var(--ink);
}
#stage {
  position: relative; width: ${width}px; height: ${height}px;
  background:
    radial-gradient(ellipse at 50% 40%, #15203a 0%, var(--void) 62%),
    radial-gradient(circle at 18% 72%, rgba(62,198,255,0.08), transparent 40%),
    radial-gradient(circle at 82% 22%, rgba(255,176,32,0.1), transparent 35%);
}
.stars { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.star {
  position: absolute; width: 2px; height: 2px; border-radius: 50%;
  background: #fff; opacity: 0.35;
}
.scene {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  visibility: hidden;
}
.scene-inner {
  width: min(1600px, 90%); text-align: center; position: relative;
}
.kicker {
  font-size: 28px; letter-spacing: 0.22em; text-transform: uppercase;
  color: var(--muted); font-weight: 600; margin-bottom: 22px;
}
.headline {
  font-size: clamp(48px, 5.2vw, 92px); line-height: 1.08; font-weight: 800;
  letter-spacing: -0.03em;
}
.headline em, .headline .em { font-style: normal; color: var(--sun); }
.sub {
  margin-top: 24px; font-size: 34px; color: var(--muted); line-height: 1.35;
  max-width: 1100px; margin-left: auto; margin-right: auto;
}
.big-num {
  font-size: clamp(72px, 9vw, 150px); font-weight: 900; letter-spacing: -0.04em;
  color: var(--earth); line-height: 1;
}
.big-num .unit { font-size: 36px; color: var(--muted); font-weight: 600; margin-left: 14px; }
.gap-row, .chip-row, .year-pair, .card-row, .step-col, .flow-row {
  display: flex; gap: 28px; justify-content: center; flex-wrap: wrap; margin-top: 28px;
}
.panel, .card, .year-card, .rule-card, .step-item {
  background: var(--card); border: 1px solid rgba(255,255,255,0.1);
  border-radius: 24px; padding: 28px 32px;
}
.panel { flex: 1; max-width: 480px; text-align: left; }
.panel h3, .card h3 { font-size: 26px; color: var(--muted); margin-bottom: 12px; font-weight: 600; }
.panel .value, .card .value, .stat-value {
  font-size: 64px; font-weight: 800; letter-spacing: -0.03em; color: var(--earth);
}
.panel.warn .value { color: var(--warn); }
.vs, .drift-arrow { font-size: 56px; align-self: center; color: var(--warn); font-weight: 800; }
.chip, .badge {
  font-size: 28px; font-weight: 700; padding: 14px 24px; border-radius: 16px;
  background: rgba(124,255,178,0.12); border: 1px solid rgba(124,255,178,0.35);
  color: var(--accent);
  display: inline-flex; align-items: center; justify-content: center;
}
.badge {
  font-size: 22px; padding: 10px 18px; border-radius: 999px; letter-spacing: 0.04em;
  background: rgba(62,198,255,0.14); border-color: rgba(62,198,255,0.4); color: var(--earth);
}
.callout, .alert {
  margin: 28px auto 0; max-width: 1100px; text-align: left;
  padding: 22px 28px; border-radius: 18px; font-size: 30px; font-weight: 600; line-height: 1.35;
  background: rgba(255,176,32,0.1); border: 1px solid rgba(255,176,32,0.35); color: var(--ink);
}
.alert {
  background: rgba(255,107,107,0.12); border-color: rgba(255,107,107,0.4);
}
.split {
  display: flex; gap: 40px; justify-content: center; align-items: stretch;
  flex-wrap: wrap; margin-top: 28px; text-align: left;
}
.split-col {
  flex: 1; min-width: 320px; max-width: 560px;
  background: var(--card); border: 1px solid rgba(255,255,255,0.1);
  border-radius: 24px; padding: 28px 32px;
}
.split-col h3 { font-size: 26px; color: var(--muted); margin-bottom: 12px; font-weight: 600; }
.split-col p { font-size: 30px; font-weight: 600; line-height: 1.35; }
.step-col { flex-direction: column; align-items: stretch; max-width: 920px; margin-left: auto; margin-right: auto; }
.step-item {
  display: flex; align-items: center; gap: 20px; text-align: left;
  font-size: 34px; font-weight: 700;
}
.step-num {
  flex-shrink: 0; width: 56px; height: 56px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: rgba(62,198,255,0.2); color: var(--earth); font-weight: 800;
}
.card { width: 360px; text-align: left; font-size: 30px; font-weight: 700; }
.flow-row { align-items: center; }
.flow-node {
  padding: 22px 28px; border-radius: 18px; background: var(--card);
  border: 1px solid rgba(255,255,255,0.12); font-size: 30px; font-weight: 700;
}
.flow-arrow { color: var(--sun); font-size: 40px; font-weight: 800; }
.quote-text {
  font-size: clamp(40px, 4vw, 64px); font-weight: 700; line-height: 1.25;
  max-width: 1200px; margin: 0 auto;
}
.quote-attr { margin-top: 24px; font-size: 28px; color: var(--muted); }
.tl {
  max-width: 920px; margin: 28px auto 0; text-align: left;
  position: relative; padding-left: 8px;
}
.tl::before {
  content: ""; position: absolute; left: 27px; top: 12px; bottom: 12px; width: 3px;
  background: rgba(62,198,255,0.35); border-radius: 999px;
}
.tl-item {
  display: flex; align-items: flex-start; gap: 22px; margin: 0 0 28px; position: relative;
}
.tl-item:last-child { margin-bottom: 0; }
.tl-dot {
  flex-shrink: 0; width: 28px; height: 28px; margin-left: 6px; margin-top: 8px;
  border-radius: 50%; background: var(--earth);
  box-shadow: 0 0 0 6px rgba(62,198,255,0.18);
}
.tl-body { flex: 1; padding-top: 2px; }
.tl-time {
  font-size: 22px; letter-spacing: 0.12em; text-transform: uppercase;
  color: var(--muted); font-weight: 600; margin-bottom: 6px;
}
.tl-title { font-size: 34px; font-weight: 700; line-height: 1.25; }
.bar-chart { max-width: 900px; margin: 28px auto 0; text-align: left; }
.bar-row { display: flex; align-items: center; gap: 16px; margin: 14px 0; }
.bar-label { width: 120px; font-size: 26px; color: var(--muted); font-weight: 600; }
.bar-track {
  flex: 1; height: 28px; border-radius: 999px; background: rgba(255,255,255,0.08);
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
  width: 48px; height: 48px; object-fit: contain;
  margin-right: 12px;
  display: inline-block; vertical-align: middle;
}
.emoji.hero-emoji, .hero-media .emoji {
  width: 120px; height: 120px; margin: 0 0 18px;
  display: block;
}
.emoji.big, .bleed-emoji { width: 160px; height: 160px; }
.asset-img {
  width: 52px; height: 52px; object-fit: cover; border-radius: 12px;
  margin-right: 12px; vertical-align: middle; display: inline-block;
}
.hero-asset { width: 160px; height: 160px; margin: 0 0 18px; display: block; }
.panel .emoji, .card .emoji, .step-item .emoji { margin-right: 14px; }
#chrome {
  position: absolute; left: 0; right: 0; bottom: 0;
  padding: 18px 48px 28px; pointer-events: none;
}
.chrome-bar {
  height: 6px; border-radius: 999px; background: rgba(255,255,255,0.1); overflow: hidden;
}
.chrome-fill { height: 100%; width: 0; background: var(--earth); }
.chrome-labels {
  display: flex; justify-content: space-between; margin-bottom: 10px;
  font-size: 22px; color: var(--muted); font-weight: 600;
}
.chrome-label.active { color: var(--ink); }
#captions {
  position: absolute; left: 0; right: 0; display: flex; justify-content: center;
  pointer-events: none;
}
.caption-pill {
  max-width: 86%; padding: 14px 28px; border-radius: 16px;
  background: rgba(7,11,20,0.72); border: 1px solid rgba(255,255,255,0.12);
  font-size: 30px; font-weight: 600; opacity: 0; transform: translateY(8px);
}
.caption-pill.show { opacity: 1; transform: translateY(0); transition: opacity .2s, transform .2s; }
`;
}
