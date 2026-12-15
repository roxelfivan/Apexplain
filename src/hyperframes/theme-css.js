/**
 * CSS for HyperFrames compositions — mirrors src/theme.js tokens.
 */
export function compositionCss(theme, { width, height, safeMargin, type, lang = 'en' }) {
  // HyperFrames may promote a deterministic primary (Inter) for system stacks.
  // Prefer Inter first so the producer can use its local font cache after setup.
  const fontStack =
    lang === 'zh-HK' || lang === 'zh-CN'
      ? `"PingFang HK", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Inter", system-ui, sans-serif`
      : `"Inter", "Avenir Next", "Segoe UI", system-ui, -apple-system, sans-serif`;

  const u = Math.min(width, height) / 100;
  const title = Math.round(u * 7.2);
  const subtitle = Math.round(u * 3.6);
  const body = Math.round(u * 3.2);
  const label = Math.round(u * 2.6);

  return `
html, body {
  margin: 0; padding: 0; width: ${width}px; height: ${height}px;
  overflow: hidden; background: ${theme.bg}; color: ${theme.ink};
  font-family: ${fontStack};
}
#stage {
  position: relative; width: ${width}px; height: ${height}px;
  background: linear-gradient(180deg, ${theme.bg} 0%, ${theme.bgBottom || theme.bg} 100%);
}
#stage::before {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse at 72% 22%, ${theme.wash || 'transparent'} 0%, transparent 60%);
}
.scene {
  position: absolute; inset: 0;
  box-sizing: border-box;
  padding: ${safeMargin}px;
  display: flex; align-items: center; justify-content: center;
  opacity: 0; visibility: hidden;
}
.scene.is-active { opacity: 1; visibility: visible; }
.lay-root { width: 100%; height: 100%; box-sizing: border-box; }
.soft-in { opacity: 0; transform: translateY(${14}px); will-change: opacity, transform; }

.lay-title-wrap, .lay-stat, .lay-quote-wrap, .lay-figure {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center; gap: ${Math.round(u * 2)}px;
}
.lay-title { font-size: ${title}px; font-weight: 700; line-height: 1.15; margin: 0; max-width: 92%; }
.lay-sub, .lay-body { font-size: ${subtitle}px; color: ${theme.muted}; margin: 0; max-width: 88%; line-height: 1.35; }
.lay-stat-value { font-size: ${Math.round(u * 14)}px; font-weight: 800; color: ${theme.accent}; line-height: 1; }
.lay-stat-label { font-size: ${subtitle}px; color: ${theme.muted}; }

.lay-steps { display: flex; flex-direction: column; gap: ${Math.round(u * 2.2)}px; justify-content: center; }
.step { display: flex; align-items: center; gap: ${Math.round(u * 2)}px;
  background: ${theme.card}; border: 1px solid ${theme.border}; border-radius: ${Math.round(u * 1.2)}px;
  padding: ${Math.round(u * 2)}px ${Math.round(u * 2.4)}px; box-shadow: 0 8px 24px ${theme.shadow}; }
.step-num { width: ${Math.round(u * 4.5)}px; height: ${Math.round(u * 4.5)}px; border-radius: 999px;
  background: ${theme.accent}; color: ${theme.bg}; display:flex; align-items:center; justify-content:center;
  font-weight: 700; font-size: ${label}px; flex-shrink: 0; }
.step-text, .card-text, .flow-text, .col-text, .tl-text { font-size: ${body}px; line-height: 1.35; }

.lay-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(${Math.round(width * 0.28)}px, 1fr));
  gap: ${Math.round(u * 2.2)}px; align-content: center; height: 100%; }
.card { background: ${theme.card}; border: 1px solid ${theme.border}; border-radius: ${Math.round(u * 1.4)}px;
  padding: ${Math.round(u * 2.4)}px; box-shadow: 0 10px 28px ${theme.shadow};
  display: flex; flex-direction: column; gap: ${Math.round(u * 1.4)}px; align-items: flex-start; }

.lay-compare { display: grid; grid-template-columns: 1fr auto 1fr; gap: ${Math.round(u * 2)}px;
  align-items: stretch; height: 100%; }
.col { background: ${theme.card}; border: 1px solid ${theme.border}; border-radius: ${Math.round(u * 1.4)}px;
  padding: ${Math.round(u * 2.4)}px; box-shadow: 0 10px 28px ${theme.shadow}; }
.col-title { font-size: ${Math.round(u * 4.2)}px; margin: 0 0 ${Math.round(u)}px; }
.compare-vs { align-self: center; font-weight: 700; color: ${theme.accent}; font-size: ${subtitle}px; }

.lay-flow { display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: ${Math.round(u * 1.6)}px; height: 100%; }
.flow-node { background: ${theme.card}; border: 1px solid ${theme.border}; border-radius: ${Math.round(u * 1.2)}px;
  padding: ${Math.round(u * 2)}px ${Math.round(u * 2.2)}px; box-shadow: 0 8px 24px ${theme.shadow};
  max-width: ${Math.round(width * 0.28)}px; }
.flow-arrow { font-size: ${Math.round(u * 4)}px; color: ${theme.accent}; font-weight: 700; }

.lay-chart { display: flex; flex-direction: column; justify-content: center; gap: ${Math.round(u * 2)}px; height: 100%; }
.bar-row { display: grid; grid-template-columns: 22% 1fr 12%; gap: ${Math.round(u * 1.2)}px; align-items: center; }
.bar-label, .bar-val { font-size: ${label}px; color: ${theme.muted}; }
.bar-track { height: ${Math.round(u * 2.8)}px; background: ${theme.border}; border-radius: 999px; overflow: hidden; }
.bar-fill { height: 100%; width: 0; border-radius: 999px; }

.lay-timeline { display: flex; flex-direction: column; gap: ${Math.round(u * 2)}px; justify-content: center; height: 100%;
  border-left: 3px solid ${theme.border}; margin-left: ${Math.round(u * 2)}px; padding-left: ${Math.round(u * 3)}px; }
.tl-item { position: relative; }
.tl-dot { position: absolute; left: -${Math.round(u * 3.55)}px; top: 0.35em; width: ${Math.round(u * 1.4)}px;
  height: ${Math.round(u * 1.4)}px; border-radius: 999px; }
.tl-when { font-size: ${label}px; color: ${theme.accent}; font-weight: 700; margin-bottom: 0.2em; }

.lay-quote { font-size: ${Math.round(u * 5)}px; font-weight: 600; line-height: 1.3; margin: 0; max-width: 90%;
  quotes: "“" "”"; }
.lay-quote::before { content: open-quote; color: ${theme.accent}; }
.lay-quote::after { content: close-quote; color: ${theme.accent}; }
cite { font-size: ${body}px; color: ${theme.muted}; font-style: normal; }

.lay-funnel { display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: ${Math.round(u * 1.4)}px; height: 100%; }
.funnel-row { background: ${theme.card}; border: 1px solid ${theme.border}; border-radius: ${Math.round(u)}px;
  padding: ${Math.round(u * 1.6)}px ${Math.round(u * 2)}px; display: flex; align-items: center; gap: ${Math.round(u)}px;
  justify-content: center; font-size: ${body}px; box-shadow: 0 6px 18px ${theme.shadow}; }

.lay-split { display: grid; grid-template-columns: 1fr 1fr; gap: ${Math.round(u * 3)}px;
  align-items: center; height: 100%; }
.split-copy { text-align: left; }
.split-img, .figure-img, .bleed-img, .asset-img { max-width: 100%; max-height: 70%; object-fit: contain; border-radius: ${Math.round(u)}px; }
.emoji { width: ${Math.round(u * 6)}px; height: ${Math.round(u * 6)}px; object-fit: contain; display: inline-block; vertical-align: middle; }
.emoji.big, .bleed-emoji { width: ${Math.round(u * 14)}px; height: ${Math.round(u * 14)}px; }
.icon svg { display: block; }
.lay-bleed { position: relative; width: 100%; height: 100%; display:flex; align-items:flex-end; }
.bleed-img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:0.35; }
.bleed-copy { position: relative; z-index: 1; padding: ${Math.round(u * 2)}px; text-align: left; width: 100%; }

#chrome {
  position: absolute; left: 0; right: 0; bottom: 0; height: ${Math.round(safeMargin * 0.85)}px;
  display: flex; flex-direction: column; justify-content: flex-end; padding: 0 ${safeMargin}px ${Math.round(safeMargin * 0.25)}px;
  box-sizing: border-box; pointer-events: none; z-index: 20;
}
.chrome-labels { display: flex; justify-content: space-between; font-size: ${Math.round(label * 0.85)}px;
  color: ${theme.muted}; margin-bottom: 6px; gap: 8px; }
.chrome-label { flex: 1; text-align: center; opacity: 0.55; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chrome-label.active { opacity: 1; color: ${theme.ink}; font-weight: 600; }
.chrome-bar { height: 4px; background: ${theme.border}; border-radius: 999px; overflow: hidden; }
.chrome-fill { height: 100%; width: 0%; background: ${theme.accent}; border-radius: 999px; }

#captions {
  position: absolute; left: 0; right: 0; bottom: ${Math.round(safeMargin * 1.1)}px;
  display: flex; justify-content: center; pointer-events: none; z-index: 30;
  padding: 0 ${Math.round(width * 0.09)}px; box-sizing: border-box;
}
.caption-pill {
  max-width: 100%; background: rgba(0,0,0,0.72); color: #fff;
  border-radius: ${Math.round(u * 1.2)}px; padding: ${Math.round(u * 1.2)}px ${Math.round(u * 2)}px;
  font-size: ${Math.round(u * 3.8)}px; font-weight: 700; line-height: 1.28; text-align: center;
  box-shadow: 0 2px 0 rgba(0,0,0,0.35); opacity: 0;
}
.caption-pill.show { opacity: 1; }

/* Portrait tweaks */
${
  type === '9:16'
    ? `.lay-cards { grid-template-columns: 1fr; }
.lay-split { grid-template-columns: 1fr; }
.lay-compare { grid-template-columns: 1fr; }
.compare-vs { display: none; }`
    : ''
}
`;
}
