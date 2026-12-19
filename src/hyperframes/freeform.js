/**
 * Free-form HyperFrames scene HTML + declarative GSAP tweens.
 * Autogenerate authors markup + from/to tweens; Make never evals LLM JavaScript.
 */
import { parseHTML } from 'linkedom';
import { escAttr } from './escape.js';
import { emojiImgHtml } from './emoji-html.js';
import { parseStyleAttribute } from './layout-edit.js';
import { resolveMotion } from '../motion.js';
import { isEmojiImageRef } from '../twemoji.js';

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
 * Fill sparse from/to with seek-safe entrance defaults from motion.slidePx.
 */
export function applyMotionTweenDefaults(fromIn, toIn, motion) {
  const slidePx = motion?.enabled === false ? 0 : Math.max(0, Number(motion?.slidePx) || 0);
  let from = { ...fromIn };
  let to = { ...toIn };
  const hasFrom = Object.keys(from).length > 0;
  const hasTo = Object.keys(to).length > 0;
  if (!hasFrom && !hasTo) return { from, to };

  if (!hasFrom) {
    from = { autoAlpha: 0 };
    if (slidePx > 0) from.y = slidePx;
  } else if (
    slidePx > 0 &&
    from.y === undefined &&
    (from.autoAlpha === 0 || from.opacity === 0) &&
    (to.y === undefined || to.y === 0)
  ) {
    from = { ...from, y: slidePx };
  }

  if (!hasTo) {
    to = { autoAlpha: 1 };
    if (from.y != null) to.y = 0;
  } else if (from.y != null && to.y === undefined) {
    to = { ...to, y: 0 };
  }
  return { from, to };
}

/**
 * Build absolute-time freeform anim entries for the creative runtime.
 * @param {object} [opts]
 * @param {object} [opts.motion] already-resolved motion, or layers via videoMotion/sceneMotion
 * @param {object} [opts.videoMotion]
 * @param {object} [opts.sceneMotion]
 * @returns {object[]}
 */
export function planFreeformAnims(sc, scene, sceneDomId, opts = {}) {
  const plan = [];
  const tweens = Array.isArray(scene?.tweens) ? scene.tweens : [];
  if (!tweens.length) return plan;

  const motion =
    opts.motion ||
    resolveMotion(opts.videoMotion, opts.sceneMotion ?? scene?.motion);
  const defaultDur = motion.enabled
    ? Math.min(1.2, Math.max(0.15, Number(motion.fade) || 0.4))
    : 0.05;
  const defaultStagger = motion.enabled ? Math.max(0, Number(motion.stagger) || 0) : 0;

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
    } else if (motion.enabled) {
      // Sparse tween with no cue: nudge into the scene window (HF ~0.1–0.3s).
      localAt = lead + 0.12;
    }

    let from = sanitizeTweenProps(raw.from);
    let to = sanitizeTweenProps(raw.to);
    ({ from, to } = applyMotionTweenDefaults(from, to, motion));
    if (!Object.keys(from).length && !Object.keys(to).length) continue;

    const hasDur = raw.dur != null && Number.isFinite(Number(raw.dur));
    const hasEase = typeof raw.ease === 'string' && raw.ease.length < 40;
    // Vary default arrival eases across a scene (never one ease for everything).
    const defaultEases = ['power3.out', 'expo.out', 'power2.out', 'power4.out'];
    const entry = {
      sceneId: sc.id,
      sel,
      at: round3(abs(localAt)),
      kind: 'free',
      dur: Math.min(3, Math.max(0.05, hasDur ? Number(raw.dur) : defaultDur)),
      ease: hasEase ? raw.ease : defaultEases[plan.length % defaultEases.length],
      from,
      to,
    };
    if (raw.stagger != null && Number.isFinite(Number(raw.stagger))) {
      entry.stagger = Math.min(1, Math.max(0, Number(raw.stagger)));
    } else if (defaultStagger > 0) {
      entry.stagger = Math.min(1, defaultStagger);
    }
    if (raw.yoyo === true) entry.yoyo = true;
    if (raw.repeat != null && Number.isFinite(Number(raw.repeat))) {
      entry.repeat = Math.min(8, Math.max(0, Math.trunc(Number(raw.repeat))));
    }
    plan.push(entry);
  }
  return plan;
}

export function freeformHtmlHasImg(html) {
  return /<img\b/i.test(String(html || ''));
}

/** Build a local asset or Twemoji <img> for free-form bodies. */
export function assetImgTag(image, { hero = true } = {}) {
  if (image == null || image === '') return '';
  if (isEmojiImageRef(image)) {
    return emojiImgHtml(image, { cls: hero ? 'emoji hero-emoji' : 'emoji' });
  }
  const raw = String(image).replace(/\\/g, '/').trim();
  if (!raw || raw.startsWith('http') || raw.startsWith('data:')) return '';
  const file = raw
    .replace(/^\.\//, '')
    .replace(/^assets\//, '')
    .split('/')
    .pop();
  if (!file || file === '.' || file === '..') return '';
  const cls = hero ? 'asset-img hero-asset' : 'asset-img';
  return `<img class="${cls}" src="./assets/${escAttr(file)}" alt="" />`;
}

/**
 * If scene.image is set and html has no <img>, inject a hero media chip.
 * Prefer placing after `.kicker`; otherwise prepend.
 */
export function injectSceneImage(html, image) {
  const clean = String(html || '');
  if (!image || freeformHtmlHasImg(clean)) return clean;
  const tag = assetImgTag(image, { hero: true });
  if (!tag) return clean;
  const withKicker = clean.replace(
    /(<div\b[^>]*class="[^"]*\bkicker\b[^"]*"[^>]*>[\s\S]*?<\/div>)/i,
    `$1${tag}`,
  );
  if (withKicker !== clean) return withKicker;
  return `${tag}${clean}`;
}

/**
 * When a project photo is assigned, upgrade plain `.asset-img` tags to hero size
 * (Autogenerate often emits asset-img without hero-asset).
 */
export function upgradeAssetImgToHero(html, image) {
  const clean = String(html || '');
  if (!image || isEmojiImageRef(image)) return clean;
  return clean.replace(/<img\b([^>]*?)\bclass=(["'])([^"']*)\2([^>]*)>/gi, (full, pre, q, cls, post) => {
    const classes = String(cls || '')
      .split(/\s+/)
      .filter(Boolean);
    if (!classes.includes('asset-img')) return full;
    if (classes.includes('hero-asset') || classes.includes('asset-feature')) return full;
    classes.push('hero-asset');
    return `<img${pre}class=${q}${classes.join(' ')}${q}${post}>`;
  });
}

const PX_LEN_RE = /^(-?\d+(?:\.\d+)?)px$/;

function pxOf(value) {
  const m = PX_LEN_RE.exec(String(value ?? '').trim());
  return m ? Number(m[1]) : null;
}

function isPositioned(map) {
  const pos = String(map.position || '').trim().toLowerCase();
  return pos === 'absolute' || pos === 'fixed' || pos === 'relative';
}

/** Set one px property inside an inline style string, keeping the rest intact. */
function setStylePx(style, key, value) {
  const re = new RegExp(`(^|;)\\s*${key}\\s*:\\s*[^;]*`, 'i');
  if (re.test(style)) return style.replace(re, `$1${key}: ${value}`);
  const trimmed = String(style || '').trim();
  return trimmed ? `${trimmed}; ${key}: ${value}` : `${key}: ${value}`;
}

/**
 * Keep absolutely positioned boxes inside their containing block.
 *
 * The New HTML PPT pack and Apply layout write absolute px boxes. A box whose
 * left+width runs past its parent — or past the safe area — is cut by the
 * stage clip, so the right edge of the line disappears in the video (the
 * Review preview looked fine because it never clipped at the stage edge).
 * Shift the box back inside when it still fits; shrink only when it cannot.
 * A stage-level box that starts above the safe area is pulled back to the top
 * edge so its first line is not sliced off.
 *
 * @param {string} html scene html
 * @param {{ safeWidth?: number }} [opts] safe-area width in px (scene-inner)
 * @returns {string} html with clamped boxes (unchanged string when nothing moves)
 */
export function clampFreeformBoxes(html, { safeWidth = 0 } = {}) {
  const raw = String(html || '').trim();
  if (!raw) return raw;
  const { document } = parseHTML(`<div id="apexplain-clamp-root">${raw}</div>`);
  const root = document.getElementById('apexplain-clamp-root');
  if (!root) return raw;

  // Box that positions this element: the nearest positioned ancestor, or the
  // stage (scene-inner) when the scene has none.
  const containingBox = (el) => {
    let node = el.parentElement;
    while (node && node !== root) {
      const map = parseStyleAttribute(node.getAttribute('style') || '');
      if (isPositioned(map)) return { width: pxOf(map.width), stageLevel: false };
      node = node.parentElement;
    }
    return {
      width: Number(safeWidth) > 0 ? Number(safeWidth) : null,
      stageLevel: true,
    };
  };

  let changed = false;
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const style = el.getAttribute('style') || '';
    const map = parseStyleAttribute(style);
    const pos = String(map.position || '').trim().toLowerCase();
    if (pos !== 'absolute' && pos !== 'fixed') continue;
    if (String(map.inset || '').trim()) continue; // anchored on all sides — leave alone
    const right = String(map.right || '').trim();
    const bottom = String(map.bottom || '').trim();
    if ((right && right !== 'auto') || (bottom && bottom !== 'auto')) continue;
    const left = pxOf(map.left);
    const top = pxOf(map.top);
    const width = pxOf(map.width);
    if (left == null || width == null) continue;
    const box = containingBox(el);
    const cbWidth = box.width;
    if (!cbWidth || cbWidth <= 0) continue;

    let nextLeft = Math.max(0, left);
    let nextWidth = width;
    if (nextLeft + nextWidth > cbWidth) {
      // Leave a 1px inset so fractional widths never graze the clip edge.
      const limit = Math.max(1, cbWidth - 1);
      if (nextWidth <= limit) nextLeft = limit - nextWidth;
      else {
        nextLeft = 0;
        nextWidth = limit;
      }
    }
    // A stage-level box that starts above the safe area loses its first line
    // to the stage clip — pull it back to the top edge. Nested boxes may bleed
    // above their card on purpose, so leave those alone.
    const nextTop = box.stageLevel && top != null && top < 0 ? 0 : top;
    if (nextLeft === left && nextWidth === width && nextTop === top) continue;

    let next = setStylePx(style, 'left', `${round3(nextLeft)}px`);
    next = setStylePx(next, 'width', `${round3(nextWidth)}px`);
    if (nextTop !== top) next = setStylePx(next, 'top', `${round3(nextTop)}px`);
    el.setAttribute('style', next);
    changed = true;
  }

  if (!changed) return raw;
  return root.innerHTML.trim();
}

export function wrapFreeformBody(html, { sceneId, image, safeWidth } = {}) {
  const injected = injectSceneImage(html, image);
  const upgraded = upgradeAssetImgToHero(injected, image);
  const clean = sanitizeSceneHtml(upgraded);
  if (!clean) {
    return `<h1 class="headline" data-anim="hero">${escAttr(sceneId || 'Scene')}</h1>`;
  }
  return Number(safeWidth) > 0 ? clampFreeformBoxes(clean, { safeWidth }) : clean;
}
