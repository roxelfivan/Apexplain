/**
 * Map apexplain scenes.json layouts → HTML fragments for HyperFrames.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ICON_ALIASES } from '../icons.js';
import { REPO_ROOT } from './paths.js';
import { emojiImgHtml } from './emoji-html.js';
import { esc, escAttr } from './escape.js';

const require = createRequire(import.meta.url);

let lucidePkg = null;
function lucideDir() {
  if (lucidePkg) return lucidePkg;
  try {
    lucidePkg = path.dirname(require.resolve('lucide-static/package.json', { paths: [REPO_ROOT] }));
  } catch {
    lucidePkg = path.join(REPO_ROOT, 'node_modules', 'lucide-static');
  }
  return lucidePkg;
}

function resolveIconName(name) {
  if (!name) return null;
  const raw = String(name).trim();
  if (!raw) return null;
  return ICON_ALIASES[raw] || ICON_ALIASES[raw.toLowerCase()] || raw;
}

/** Inline Lucide SVG (local package — no CDN). */
export function iconSvg(name, { size = 48, color = 'currentColor' } = {}) {
  const key = resolveIconName(name);
  if (!key) return '';
  const file = path.join(lucideDir(), 'icons', `${key}.svg`);
  if (!fs.existsSync(file)) return '';
  let svg = fs.readFileSync(file, 'utf8');
  svg = svg
    .replace(/width="[^"]*"/, `width="${size}"`)
    .replace(/height="[^"]*"/, `height="${size}"`)
    .replace(/stroke="[^"]*"/g, `stroke="${escAttr(color)}"`);
  return `<span class="icon" aria-hidden="true">${svg}</span>`;
}

function soft(cls = '') {
  return `soft-in${cls ? ` ${cls}` : ''}`;
}

function itemText(it) {
  if (it == null) return '';
  if (typeof it === 'string') return it;
  return it.text ?? it.title ?? it.label ?? it.value ?? '';
}

function cueTimesFor(layout, sceneTimeline) {
  if (sceneTimeline?.itemCues?.length) {
    return sceneTimeline.itemCues.map((c) => c.at);
  }
  const targets = Array.isArray(layout.items)
    ? layout.items
    : layout.layout === 'chart' && Array.isArray(layout.series)
      ? layout.series
      : layout.layout === 'compare'
        ? [layout.left, layout.right].filter(Boolean)
        : [];
  if (!targets.length) return [];
  return targets.map((it, i) => {
    if (it?.marker != null && sceneTimeline?.marks?.[it.marker] != null) {
      return sceneTimeline.marks[it.marker];
    }
    if (it?.at != null && sceneTimeline?.sentences?.[it.at]) {
      return sceneTimeline.sentences[it.at].start;
    }
    if (layout.cue === 'sentence' && sceneTimeline?.sentences?.[i]) {
      return sceneTimeline.sentences[i].start;
    }
    return sceneTimeline?.lead ?? 0;
  });
}

/** Collect soft-in animation targets: { sel, at } in scene-local time. */
export function collectSoftTargets(layout, sceneTimeline, motion) {
  const fade = motion?.enabled === false ? 0 : Number(motion?.fade ?? 0.4);
  const slide = motion?.enabled === false ? 0 : Number(motion?.slidePx ?? 14);
  const stagger = Number(motion?.stagger ?? 0);
  const cues = cueTimesFor(layout, sceneTimeline);
  const targets = [];
  const push = (sel, at) => targets.push({ sel, at: Math.max(0, at), fade, slide });

  const kind = layout.layout;
  if (kind === 'title' || kind === 'bleed') {
    push('.lay-title', sceneTimeline?.lead ?? 0);
    if (layout.subtitle) push('.lay-sub', (sceneTimeline?.lead ?? 0) + 0.15);
  } else if (kind === 'stat') {
    push('.lay-stat-value', sceneTimeline?.lead ?? 0);
    if (layout.label) push('.lay-stat-label', (sceneTimeline?.lead ?? 0) + 0.1);
  } else if (kind === 'quote') {
    push('.lay-quote', sceneTimeline?.lead ?? 0);
  } else if (kind === 'compare') {
    push('.col-left', (cues[0] ?? 0) + stagger * 0);
    push('.col-right', (cues[1] ?? cues[0] ?? 0) + stagger);
  } else if (kind === 'split' || kind === 'figure') {
    push('.lay-title', sceneTimeline?.lead ?? 0);
    push('.lay-body', (sceneTimeline?.lead ?? 0) + 0.12);
  } else if (Array.isArray(layout.items) && layout.items.length) {
    layout.items.forEach((_, i) => {
      push(`.item-${i}`, (cues[i] ?? 0) + stagger * i);
    });
  } else if (Array.isArray(layout.series) && layout.series.length) {
    layout.series.forEach((_, i) => {
      push(`.bar-${i}`, (cues[i] ?? 0) + stagger * i);
    });
  } else {
    push('.lay-root', sceneTimeline?.lead ?? 0);
  }
  return targets;
}

function mediaChip(it, theme) {
  if (!it || typeof it !== 'object') return '';
  if (it.icon) return iconSvg(it.icon, { size: 40, color: theme.accent });
  if (it.image && String(it.image).startsWith('emoji:')) {
    return emojiImgHtml(it.image, { cls: 'emoji' });
  }
  if (it.image) {
    return `<img class="asset-img" src="${escAttr(it.image)}" alt="" />`;
  }
  if (it.clipart) {
    return `<span class="clipart">${esc(it.clipart)}</span>`;
  }
  return '';
}

export function renderLayoutHtml(layout, { theme, sceneId, assetsPrefix = 'assets' } = {}) {
  const kind = layout?.layout || 'title';
  const rewriteAsset = (src) => {
    if (!src || typeof src !== 'string') return src;
    if (src.startsWith('emoji:') || src.startsWith('http') || src.startsWith('data:')) return src;
    // Project assets copied under composition assets/
    const base = path.basename(src.replace(/^assets\//, ''));
    return `${assetsPrefix}/${base}`;
  };
  const L = { ...layout };
  if (L.image && !String(L.image).startsWith('emoji:')) L.image = rewriteAsset(L.image);
  if (Array.isArray(L.items)) {
    L.items = L.items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const copy = { ...it };
      if (copy.image && !String(copy.image).startsWith('emoji:')) copy.image = rewriteAsset(copy.image);
      return copy;
    });
  }

  switch (kind) {
    case 'title':
      return titleHtml(L, theme);
    case 'bleed':
      return bleedHtml(L, theme);
    case 'steps':
      return stepsHtml(L, theme);
    case 'cards':
      return cardsHtml(L, theme);
    case 'compare':
      return compareHtml(L, theme);
    case 'flow':
      return flowHtml(L, theme);
    case 'stat':
      return statHtml(L, theme);
    case 'chart':
      return chartHtml(L, theme);
    case 'timeline':
      return timelineHtml(L, theme);
    case 'quote':
      return quoteHtml(L, theme);
    case 'funnel':
      return funnelHtml(L, theme);
    case 'split':
      return splitHtml(L, theme);
    case 'figure':
      return figureHtml(L, theme);
    default:
      return `<div class="lay-root ${soft()}" data-scene="${escAttr(sceneId)}"><p>${esc(kind)} layout</p></div>`;
  }
}

function titleHtml(layout, theme) {
  return `<div class="lay-root lay-title-wrap">
  <h1 class="lay-title ${soft()}">${esc(layout.title)}</h1>
  ${layout.subtitle ? `<p class="lay-sub ${soft()}">${esc(layout.subtitle)}</p>` : ''}
  ${layout.icon ? `<div class="${soft()}">${iconSvg(layout.icon, { size: 64, color: theme.accent })}</div>` : ''}
</div>`;
}

function bleedHtml(layout, theme) {
  const img = layout.image
    ? String(layout.image).startsWith('emoji:')
      ? emojiImgHtml(layout.image, { cls: 'emoji bleed-emoji' })
      : `<img class="bleed-img" src="${escAttr(layout.image)}" alt="" />`
    : '';
  return `<div class="lay-root lay-bleed">
  ${img}
  <div class="bleed-copy">
    <h1 class="lay-title ${soft()}">${esc(layout.title)}</h1>
    ${layout.subtitle ? `<p class="lay-sub ${soft()}">${esc(layout.subtitle)}</p>` : ''}
  </div>
</div>`;
}

function stepsHtml(layout, theme) {
  const items = layout.items || [];
  const rows = items
    .map((it, i) => {
      const chip = mediaChip(it, theme);
      return `<div class="step item-${i} ${soft()}">
      <div class="step-num">${i + 1}</div>
      ${chip ? `<div class="step-media">${chip}</div>` : ''}
      <div class="step-text">${esc(itemText(it))}</div>
    </div>`;
    })
    .join('\n');
  return `<div class="lay-root lay-steps">${rows}</div>`;
}

function cardsHtml(layout, theme) {
  const items = layout.items || [];
  const cards = items
    .map((it, i) => {
      const chip = mediaChip(it, theme);
      return `<div class="card item-${i} ${soft()}">
      ${chip ? `<div class="card-media">${chip}</div>` : ''}
      <div class="card-text">${esc(itemText(it))}</div>
    </div>`;
    })
    .join('\n');
  return `<div class="lay-root lay-cards">${cards}</div>`;
}

function compareHtml(layout, theme) {
  const side = (sideObj, cls) => {
    if (!sideObj) return `<div class="col ${cls}"></div>`;
    const chip = mediaChip(sideObj, theme);
    return `<div class="col ${cls} ${soft()}">
      ${chip ? `<div class="col-media">${chip}</div>` : ''}
      <h2 class="col-title">${esc(sideObj.title || '')}</h2>
      <p class="col-text">${esc(sideObj.text || '')}</p>
    </div>`;
  };
  return `<div class="lay-root lay-compare">
  ${side(layout.left, 'col-left')}
  <div class="compare-vs">vs</div>
  ${side(layout.right, 'col-right')}
</div>`;
}

function flowHtml(layout, theme) {
  const items = layout.items || [];
  const parts = [];
  items.forEach((it, i) => {
    if (i > 0) parts.push(`<div class="flow-arrow item-${i} ${soft()}">→</div>`);
    const chip = mediaChip(it, theme);
    parts.push(`<div class="flow-node item-${i} ${soft()}">
      ${chip ? `<div class="flow-media">${chip}</div>` : ''}
      <div class="flow-text">${esc(itemText(it))}</div>
    </div>`);
  });
  return `<div class="lay-root lay-flow">${parts.join('\n')}</div>`;
}

function statHtml(layout, theme) {
  return `<div class="lay-root lay-stat">
  <div class="lay-stat-value ${soft()}" data-count-value="${escAttr(layout.value)}">${esc(layout.value)}</div>
  ${layout.label ? `<div class="lay-stat-label ${soft()}">${esc(layout.label)}</div>` : ''}
  ${layout.icon ? `<div class="${soft()}">${iconSvg(layout.icon, { size: 56, color: theme.accent })}</div>` : ''}
</div>`;
}

function chartHtml(layout, theme) {
  const series = layout.series || [];
  const max = Math.max(1, ...series.map((s) => Number(s.value) || 0));
  const bars = series
    .map((s, i) => {
      const v = Number(s.value) || 0;
      const pct = Math.round((v / max) * 100);
      return `<div class="bar-row bar-${i} ${soft()}">
      <div class="bar-label">${esc(s.label || s.text || '')}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${escAttr(theme.accent)}"></div></div>
      <div class="bar-val">${esc(s.value)}</div>
    </div>`;
    })
    .join('\n');
  return `<div class="lay-root lay-chart">
  ${layout.title ? `<h2 class="lay-title ${soft()}">${esc(layout.title)}</h2>` : ''}
  <div class="bars">${bars}</div>
</div>`;
}

function timelineHtml(layout, theme) {
  const items = layout.items || [];
  const rows = items
    .map((it, i) => {
      return `<div class="tl-item item-${i} ${soft()}">
      <div class="tl-dot" style="background:${escAttr(theme.accent)}"></div>
      <div class="tl-when">${esc(it.when || it.label || '')}</div>
      <div class="tl-text">${esc(itemText(it))}</div>
    </div>`;
    })
    .join('\n');
  return `<div class="lay-root lay-timeline">${rows}</div>`;
}

function quoteHtml(layout) {
  const attrib = layout.attrib || layout.attribution || layout.author || '';
  return `<div class="lay-root lay-quote-wrap">
  <blockquote class="lay-quote ${soft()}">${esc(layout.text || layout.quote || '')}</blockquote>
  ${attrib ? `<cite class="${soft()}">${esc(attrib)}</cite>` : ''}
</div>`;
}

function funnelHtml(layout, theme) {
  const items = layout.items || [];
  const n = Math.max(items.length, 1);
  const rows = items
    .map((it, i) => {
      const w = Math.round(100 - (i * 50) / n);
      return `<div class="funnel-row item-${i} ${soft()}" style="width:${w}%">
      ${mediaChip(it, theme)}
      <span>${esc(itemText(it))}</span>
    </div>`;
    })
    .join('\n');
  return `<div class="lay-root lay-funnel">${rows}</div>`;
}

function splitHtml(layout, theme) {
  const media = layout.image
    ? String(layout.image).startsWith('emoji:')
      ? emojiImgHtml(layout.image, { cls: 'emoji big' })
      : `<img class="split-img" src="${escAttr(layout.image)}" alt="" />`
    : layout.icon
      ? iconSvg(layout.icon, { size: 120, color: theme.accent })
      : '';
  return `<div class="lay-root lay-split">
  <div class="split-media ${soft()}">${media}</div>
  <div class="split-copy">
    ${layout.title ? `<h2 class="lay-title ${soft()}">${esc(layout.title)}</h2>` : ''}
    <p class="lay-body ${soft()}">${esc(layout.text || layout.body || '')}</p>
  </div>
</div>`;
}

function figureHtml(layout, theme) {
  const media = layout.image
    ? String(layout.image).startsWith('emoji:')
      ? emojiImgHtml(layout.image, { cls: 'emoji big' })
      : `<img class="figure-img" src="${escAttr(layout.image)}" alt="" />`
    : layout.icon
      ? iconSvg(layout.icon, { size: 160, color: theme.accent })
      : '';
  return `<div class="lay-root lay-figure">
  <div class="figure-media ${soft()}">${media}</div>
  ${layout.title ? `<h2 class="lay-title ${soft()}">${esc(layout.title)}</h2>` : ''}
  ${layout.caption || layout.text ? `<p class="lay-body ${soft()}">${esc(layout.caption || layout.text)}</p>` : ''}
</div>`;
}
