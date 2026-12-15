/**
 * Free-form HyperFrames scene HTML + declarative GSAP tweens.
 * Autogenerate authors markup + from/to tweens; Make never evals LLM JavaScript.
 */
import { escAttr } from './escape.js';

const FORBIDDEN_TAG_RE =
  /<\s*(script|iframe|object|embed|link|meta|base|form|input|textarea|button|select)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const FORBIDDEN_OPEN_RE =
  /<\s*(script|iframe|object|embed|link|meta|base|form|input|textarea|button|select)\b[^>]*\/?\s*>/gi;
const ON_ATTR_RE = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const JS_URL_RE = /\s(href|src)\s*=\s*(['"])\s*javascript:[^'"]*\2/gi;

/** True when scene is authored as free-form HTML (not SoftIn/beat template). */
export function isFreeformScene(scene) {
  return Boolean(scene && String(scene.html || '').trim());
}

/**
 * Strip executable / network-exfiltrating markup from LLM HTML.
 * Keeps class/id/data-* attrs, style, and local asset img src.
 */
export function sanitizeSceneHtml(html) {
  let s = String(html || '');
  s = s.replace(FORBIDDEN_TAG_RE, '');
  s = s.replace(FORBIDDEN_OPEN_RE, '');
  s = s.replace(ON_ATTR_RE, '');
  s = s.replace(JS_URL_RE, '');
  // Block remote URLs in src/href — assets must be local ./assets/…
  s = s.replace(
    /\s(src|href)\s*=\s*(['"])\s*https?:\/\/[^'"]*\2/gi,
    ' $1=$2$2',
  );
  return s.trim();
}

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

function sentenceLocals(sc) {
  const lead = Number(sc?.lead) || 0.12;
  const list = Array.isArray(sc?.sentences) ? sc.sentences : [];
  return list.map((s) => {
    const abs = Number(s.start);
    const local = Number.isFinite(abs) ? Math.max(0, abs) : lead;
    return { start: local, dur: Number(s.dur) || 0.5 };
  });
}

/**
 * Allowed GSAP props for seek-safe HyperFrames motion (transforms + opacity).
 * Layout props (top/left/width/height) are dropped per HyperFrames guidance.
 */
const SAFE_PROPS = new Set([
  'autoAlpha',
  'opacity',
  'x',
  'y',
  'z',
  'xPercent',
  'yPercent',
  'scale',
  'scaleX',
  'scaleY',
  'rotation',
  'rotationX',
  'rotationY',
  'skewX',
  'skewY',
  'transformOrigin',
  'filter',
]);

export function sanitizeTweenProps(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!SAFE_PROPS.has(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'string' && v.length < 80) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/**
 * Build absolute-time freeform anim entries for the creative runtime.
 * @returns {object[]}
 */
export function planFreeformAnims(sc, scene, sceneDomId) {
  const plan = [];
  const tweens = Array.isArray(scene?.tweens) ? scene.tweens : [];
  if (!tweens.length) return plan;

  const lead = Number(sc?.lead) || 0.12;
  const start = Number(sc?.start) || 0;
  const dur = Math.max(0.5, Number(sc?.dur) || 4);
  const sents = sentenceLocals(sc);
  const root = `#${sceneDomId}`;
  const abs = (local) => start + Math.max(0, Math.min(Number(local) || 0, Math.max(0.05, dur - 0.28)));

  for (const raw of tweens) {
    if (!raw || typeof raw !== 'object') continue;
    const selBody = String(raw.sel || raw.selector || '').trim();
    if (!selBody || selBody.length > 200) continue;
    // Keep selectors scoped under the scene root.
    const sel = selBody.startsWith('#') ? selBody : `${root} ${selBody}`;

    let localAt = lead;
    if (raw.sentence != null && Number.isFinite(Number(raw.sentence))) {
      const i = Math.max(0, Math.trunc(Number(raw.sentence)));
      localAt = sents[i]?.start ?? lead + i * 0.55;
      if (raw.offset != null && Number.isFinite(Number(raw.offset))) {
        localAt += Number(raw.offset);
      }
    } else if (raw.at != null && Number.isFinite(Number(raw.at))) {
      localAt = Number(raw.at);
    }

    const from = sanitizeTweenProps(raw.from);
    const to = sanitizeTweenProps(raw.to);
    if (!Object.keys(from).length && !Object.keys(to).length) continue;

    const entry = {
      sceneId: sc.id,
      sel,
      at: round3(abs(localAt)),
      kind: 'free',
      dur: Math.min(3, Math.max(0.05, Number(raw.dur) || 0.5)),
      ease: typeof raw.ease === 'string' && raw.ease.length < 40 ? raw.ease : 'power3.out',
      from,
      to: Object.keys(to).length ? to : { autoAlpha: 1 },
    };
    if (raw.stagger != null && Number.isFinite(Number(raw.stagger))) {
      entry.stagger = Math.min(1, Math.max(0, Number(raw.stagger)));
    }
    if (raw.yoyo === true) entry.yoyo = true;
    if (raw.repeat != null && Number.isFinite(Number(raw.repeat))) {
      entry.repeat = Math.min(8, Math.max(0, Math.trunc(Number(raw.repeat))));
    }
    plan.push(entry);
  }
  return plan;
}

/** Optional title/kicker for chrome when freeform has no SoftIn fields. */
export function freeformSceneLabel(scene, sceneId) {
  if (scene?.title) return String(scene.title);
  if (scene?.kicker) return String(scene.kicker);
  return sceneId || 'scene';
}

export function wrapFreeformBody(html, { sceneId } = {}) {
  const clean = sanitizeSceneHtml(html);
  if (!clean) {
    return `<h1 class="headline" data-anim="hero">${escAttr(sceneId || 'Scene')}</h1>`;
  }
  return clean;
}
