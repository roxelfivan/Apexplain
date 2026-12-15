/**
 * Kinetic scene HTML for creative HyperFrames compiles (content from scenes.json).
 * HyperFrames has no SoftIn layout enum — composition is driven by `beat`.
 */
import { iconSvg } from './html-layouts.js';
import { emojiImgHtml } from './emoji-html.js';
import { esc, escAttr } from './escape.js';
import { resolveSceneBeat } from '../scenes.js';

function itemText(it) {
  if (it == null) return '';
  if (typeof it === 'string') return it;
  return it.text ?? it.title ?? it.label ?? it.value ?? '';
}

function mediaChip(it) {
  if (!it || typeof it === 'string') return '';
  if (it.icon) return iconSvg(it.icon, { size: 40, color: '#3ec6ff' });
  if (it.image && String(it.image).startsWith('emoji:')) {
    return emojiImgHtml(it.image, { cls: 'emoji' });
  }
  if (it.image && !String(it.image).startsWith('http')) {
    const src = String(it.image).startsWith('assets/')
      ? `./assets/${pathBasename(it.image)}`
      : `./assets/${pathBasename(it.image)}`;
    return `<img class="asset-img" src="${escAttr(src)}" alt="" />`;
  }
  return '';
}

function heroMedia(L) {
  if (!L?.image) return '';
  if (String(L.image).startsWith('emoji:')) {
    return emojiImgHtml(L.image, { cls: 'emoji hero-emoji' });
  }
  if (!String(L.image).startsWith('http')) {
    const src = String(L.image).startsWith('assets/')
      ? `./assets/${pathBasename(L.image)}`
      : `./assets/${pathBasename(L.image)}`;
    return `<img class="asset-img hero-asset" src="${escAttr(src)}" alt="" />`;
  }
  return '';
}

function pathBasename(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

function chipRow(L) {
  const chips = Array.isArray(L.chips) ? L.chips : Array.isArray(L.callouts) ? L.callouts : [];
  if (!chips.length) return '';
  return `<div class="chip-row">${chips
    .map((c, i) => {
      const text = typeof c === 'string' ? c : itemText(c);
      return `<div class="chip" data-anim="chip" data-i="${i}">${esc(text)}</div>`;
    })
    .join('')}</div>`;
}

/**
 * @returns {{ html: string, targets: { sel: string, kind: string }[] }}
 * targets are informational; compile uses planCreativeSceneAnims for timing.
 */
export function renderCreativeScene(layout, { sceneId } = {}) {
  const L = layout || { beat: 'hook', title: sceneId || '' };
  const beat = resolveSceneBeat(L);
  // #region agent log
  fetch('http://127.0.0.1:7828/ingest/496e816c-7e9c-4fe8-83b4-14ac50c2e5f0',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'495139'},body:JSON.stringify({sessionId:'495139',location:'creative-layouts.js:renderCreativeScene',message:'HyperFrames creative beat resolve',data:{sceneId:sceneId||null,beat,layout:L.layout||null,hasItems:Array.isArray(L.items)?L.items.length:0},timestamp:Date.now(),hypothesisId:'HF1',runId:'beat-align'})}).catch(()=>{});
  // #endregion
  let body = '';
  const targets = [];

  switch (beat) {
    case 'hook': {
      const title = L.title || L.headline || sceneId || '';
      const sub = L.subtitle || L.text || '';
      const media = heroMedia(L);
      body = `
        <div class="kicker" data-anim="kicker">${esc(L.cueLabel || L.kicker || 'Explainer')}</div>
        ${media ? `<div class="hero-media" data-anim="hero">${media}</div>` : ''}
        <h1 class="headline" data-anim="${media ? 'sub' : 'hero'}">${esc(title)}</h1>
        ${sub ? `<p class="sub" data-anim="sub">${esc(sub)}</p>` : ''}
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="hero"]', kind: 'hero' },
        { sel: '[data-anim="sub"]', kind: 'fade' },
      );
      break;
    }
    case 'punch': {
      const media = heroMedia(L);
      body = `
        <div class="kicker" data-anim="kicker">${esc(L.label || L.title || 'Stat')}</div>
        ${media ? `<div class="hero-media" data-anim="kicker">${media}</div>` : ''}
        <div class="big-num" data-anim="hero">${esc(String(L.value ?? ''))}${
          L.unit ? `<span class="unit">${esc(L.unit)}</span>` : ''
        }</div>
        ${L.text || L.caption ? `<p class="sub" data-anim="sub">${esc(L.text || L.caption)}</p>` : ''}
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="hero"]', kind: 'pop' },
        { sel: '[data-anim="sub"]', kind: 'fade' },
      );
      break;
    }
    case 'compare': {
      const left = L.left || {};
      const right = L.right || {};
      body = `
        <div class="kicker" data-anim="kicker">${esc(L.title || 'Compare')}</div>
        <div class="gap-row">
          <div class="panel" data-anim="item" data-i="0">
            ${mediaChip(left)}
            <h3>${esc(left.title || '')}</h3>
            <div class="value">${esc(left.text || left.value || '')}</div>
          </div>
          <div class="drift-arrow" data-anim="vs">≠</div>
          <div class="panel warn" data-anim="item" data-i="1">
            ${mediaChip(right)}
            <h3>${esc(right.title || '')}</h3>
            <div class="value">${esc(right.text || right.value || '')}</div>
          </div>
        </div>
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="item"]', kind: 'stagger' },
        { sel: '[data-anim="vs"]', kind: 'pop' },
      );
      break;
    }
    case 'stack':
    case 'funnel': {
      const items = Array.isArray(L.items) ? L.items : [];
      // Legacy SoftIn "cards" → horizontal card-row; otherwise vertical kinetic stack.
      const asCards = String(L.layout || '') === 'cards';
      body = asCards
        ? `
        <div class="kicker" data-anim="kicker">${esc(L.title || 'Cards')}</div>
        <div class="card-row">
          ${items
            .map(
              (it, i) => `
            <div class="card" data-anim="item" data-i="${i}">
              ${mediaChip(it)}
              <div>${esc(itemText(it))}</div>
            </div>`,
            )
            .join('')}
        </div>
        ${chipRow(L)}
      `
        : `
        <div class="kicker" data-anim="kicker">${esc(L.title || beat)}</div>
        <div class="step-col">
          ${items
            .map(
              (it, i) => `
            <div class="step-item" data-anim="item" data-i="${i}">
              <div class="step-num">${i + 1}</div>
              ${mediaChip(it)}
              <div>${esc(itemText(it))}</div>
            </div>`,
            )
            .join('')}
        </div>
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="item"]', kind: 'stagger' },
      );
      break;
    }
    case 'flow': {
      const items = Array.isArray(L.items) ? L.items : [];
      const parts = [];
      items.forEach((it, i) => {
        if (i) parts.push(`<div class="flow-arrow" aria-hidden="true">→</div>`);
        parts.push(
          `<div class="flow-node" data-anim="item" data-i="${i}">${mediaChip(it)}${esc(itemText(it))}</div>`,
        );
      });
      body = `
        <div class="kicker" data-anim="kicker">${esc(L.title || 'Flow')}</div>
        <div class="flow-row">${parts.join('')}</div>
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="item"]', kind: 'stagger' },
      );
      break;
    }
    case 'bars': {
      const series = Array.isArray(L.series) ? L.series : [];
      const max = Math.max(1, ...series.map((s) => Number(s.value) || 0));
      body = `
        <div class="kicker" data-anim="kicker">${esc(L.title || 'Chart')}</div>
        <div class="bar-chart">
          ${series
            .map((s, i) => {
              const pct = Math.round(((Number(s.value) || 0) / max) * 100);
              return `<div class="bar-row" data-anim="item" data-i="${i}">
                <div class="bar-label">${esc(s.label || '')}</div>
                <div class="bar-track"><div class="bar-fill" data-target-width="${pct}%"></div></div>
              </div>`;
            })
            .join('')}
        </div>
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="kicker"]', kind: 'fade' },
        { sel: '[data-anim="item"]', kind: 'stagger' },
        { sel: '.bar-fill', kind: 'bars' },
      );
      break;
    }
    case 'takeaway': {
      body = `
        <p class="quote-text" data-anim="hero">${esc(L.text || L.quote || '')}</p>
        ${L.attribution || L.attrib ? `<p class="quote-attr" data-anim="sub">— ${esc(L.attribution || L.attrib)}</p>` : ''}
        ${chipRow(L)}
      `;
      targets.push(
        { sel: '[data-anim="hero"]', kind: 'hero' },
        { sel: '[data-anim="sub"]', kind: 'fade' },
      );
      break;
    }
    default: {
      body = `<h1 class="headline" data-anim="hero">${esc(L.title || sceneId || beat)}</h1>${chipRow(L)}`;
      targets.push({ sel: '[data-anim="hero"]', kind: 'hero' });
    }
  }

  return { html: body, targets };
}
