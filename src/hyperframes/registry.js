/**
 * Offline HyperFrames registry pack (templates/registry).
 * Free Apache-2.0 source; adapters emit apexplain timeline-safe HTML/CSS/GSAP.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApexError } from '../errors.js';
import { esc, escAttr } from './escape.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REGISTRY_ROOT = path.resolve(__dirname, '../../templates/registry');

const CAPTION_SKINS = new Set(['pill', 'kinetic', 'editorial', 'karaoke']);
const TRANSITION_ALIASES = {
  dissolve: 'transitions-dissolve',
  blur: 'transitions-blur',
  zoom: 'cinematic-zoom',
  'transitions-dissolve': 'transitions-dissolve',
  'transitions-blur': 'transitions-blur',
  'cinematic-zoom': 'cinematic-zoom',
};

const TRANSITION_ID_TO_ALIAS = {
  'transitions-dissolve': 'dissolve',
  'transitions-blur': 'blur',
  'cinematic-zoom': 'zoom',
};

/** Map resolved registry transition id → short video.json alias. */
export function transitionAlias(id) {
  if (!id) return null;
  return TRANSITION_ID_TO_ALIAS[id] || String(id);
}

/**
 * Default Creative Autogenerate registry when the model omits one.
 * @param {{ size?: string, title?: string|null, dialogue?: boolean }} [opts]
 */
export function defaultCreativeRegistry({ size = '16:9', title = null, dialogue = false } = {}) {
  const vertical = String(size) === '9:16';
  const name = String(title || 'Explainer').trim().slice(0, 48) || 'Explainer';
  return {
    transition: 'dissolve',
    captionSkin: vertical ? 'karaoke' : 'kinetic',
    overlays: [
      {
        id: dialogue ? 'lt-bold-block' : 'lt-clean-bar',
        name,
        role: dialogue ? 'Cast' : 'Explainer',
        start: 0.35,
        dur: 2.8,
      },
    ],
  };
}

let manifestCache = null;

export function registryRoot() {
  return REGISTRY_ROOT;
}

export function loadRegistryManifest() {
  if (manifestCache) return manifestCache;
  const p = path.join(REGISTRY_ROOT, 'manifest.json');
  if (!fs.existsSync(p)) {
    throw new ApexError('registry manifest missing', {
      code: 'registry_missing',
      path: 'templates/registry/manifest.json',
      rule: 'exists',
      hint: 'Restore templates/registry from the apexplain repo.',
    });
  }
  manifestCache = JSON.parse(fs.readFileSync(p, 'utf8'));
  return manifestCache;
}

export function listRegistryIds({ kind } = {}) {
  const items = loadRegistryManifest().items || {};
  return Object.entries(items)
    .filter(([, meta]) => !kind || meta.kind === kind)
    .map(([id]) => id);
}

export function getRegistryItem(id) {
  const items = loadRegistryManifest().items || {};
  const meta = items[id];
  if (!meta) return null;
  const abs = path.join(REGISTRY_ROOT, meta.path);
  return { id, ...meta, absPath: abs, exists: fs.existsSync(abs) };
}

/** Resolve video.json captionSkin → pill|kinetic|editorial|karaoke */
export function resolveCaptionSkin(video = {}) {
  const raw = video.captionSkin ?? video.caption_skin ?? null;
  if (raw == null || raw === false || raw === '') return 'pill';
  const skin = String(raw).trim().toLowerCase();
  if (!CAPTION_SKINS.has(skin)) {
    throw new ApexError(`unknown captionSkin "${raw}"`, {
      code: 'bad_video',
      path: 'video.json/captionSkin',
      rule: 'enum',
      hint: `Use one of: ${[...CAPTION_SKINS].join(', ')}`,
    });
  }
  return skin;
}

/** Resolve video.json transition → registry id or null */
export function resolveTransitionId(video = {}) {
  const raw = video.transition ?? null;
  if (raw == null || raw === false || raw === '' || raw === 'none') return null;
  const key = String(raw).trim().toLowerCase();
  const id = TRANSITION_ALIASES[key];
  if (!id) {
    throw new ApexError(`unknown transition "${raw}"`, {
      code: 'bad_video',
      path: 'video.json/transition',
      rule: 'enum',
      hint: 'Use dissolve, blur, zoom, or none',
    });
  }
  return id;
}

/**
 * Normalize video.json/overlays array.
 * @returns {null | Array<{ id: string, name: string, role: string, start: number, dur: number }>}
 */
export function validateOverlays(raw) {
  if (raw === undefined || raw === null || raw === false) return null;
  if (!Array.isArray(raw)) {
    throw new ApexError('video.json/overlays must be an array', {
      code: 'bad_video',
      path: 'video.json/overlays',
      rule: 'array',
      hint: 'Example: [{"id":"lt-clean-bar","name":"Title","role":"Subtitle","start":0.5,"dur":3}]',
    });
  }
  if (!raw.length) return null;
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const o = raw[i];
    const p = `video.json/overlays/${i}`;
    if (!o || typeof o !== 'object' || Array.isArray(o)) {
      throw new ApexError('overlay entry must be an object', { code: 'bad_video', path: p, rule: 'object' });
    }
    const id = String(o.id || '').trim();
    const item = getRegistryItem(id);
    if (!item || item.kind !== 'overlay') {
      throw new ApexError(`unknown overlay id "${id}"`, {
        code: 'bad_video',
        path: `${p}/id`,
        rule: 'enum',
        hint: `Known overlays: ${listRegistryIds({ kind: 'overlay' }).join(', ')}`,
      });
    }
    const start = Number(o.start);
    const dur = Number(o.dur ?? o.duration);
    if (!Number.isFinite(start) || start < 0) {
      throw new ApexError('overlay.start must be >= 0 seconds', {
        code: 'bad_video',
        path: `${p}/start`,
        rule: 'number',
      });
    }
    if (!Number.isFinite(dur) || dur < 0.4 || dur > 30) {
      throw new ApexError('overlay.dur must be 0.4–30 seconds', {
        code: 'bad_video',
        path: `${p}/dur`,
        rule: 'range',
      });
    }
    out.push({
      id,
      name: String(o.name ?? o.title ?? 'Title').slice(0, 80),
      role: String(o.role ?? o.subtitle ?? '').slice(0, 120),
      start,
      dur,
    });
    if (out.length >= 12) break;
  }
  return out.length ? out : null;
}

/** Validate optional video.json registry fields during loadProject. */
export function validateRegistryVideoFields(video) {
  const captionSkin = resolveCaptionSkin(video);
  const transition = resolveTransitionId(video);
  const overlays = validateOverlays(video.overlays);
  return { captionSkin, transition, overlays };
}

function overlayMarkup(overlay, index) {
  const domId = `overlay-${index}-${overlay.id.replace(/[^a-z0-9_-]+/gi, '-')}`;
  const bold = overlay.id === 'lt-bold-block';
  const roleHtml = overlay.role
    ? `<div class="apex-lt-role" data-lt-role>${esc(overlay.role)}</div>`
    : '';
  return {
    domId,
    html: `<div id="${escAttr(domId)}" class="clip apex-overlay apex-lt ${bold ? 'apex-lt-bold' : 'apex-lt-clean'}" data-track-kind="graphics" data-overlay-id="${escAttr(overlay.id)}" data-start="${overlay.start}" data-duration="${overlay.dur}" data-track-index="2">
  <div class="apex-lt-card" data-lt-card>
    <div class="apex-lt-tab" data-lt-tab></div>
    <div class="apex-lt-body">
      <div class="apex-lt-name" data-lt-name>${esc(overlay.name)}</div>
      ${roleHtml}
    </div>
  </div>
</div>`,
  };
}

/** CSS for lower-third overlays (inspired by registry lt-clean-bar / lt-bold-block). */
export function registryOverlayCss() {
  return `
/* Registry overlays (lt-*) — offline adapters */
.apex-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 40;
  visibility: hidden;
  opacity: 0;
}
.apex-lt-card {
  position: absolute;
  left: 6%;
  bottom: 10%;
  display: flex;
  align-items: stretch;
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 12px 36px rgba(15, 17, 21, 0.2);
  will-change: clip-path, opacity, transform;
}
.apex-lt-clean .apex-lt-tab { width: 10px; background: var(--accent, #ff5a36); flex-shrink: 0; }
.apex-lt-clean .apex-lt-body {
  background: rgba(255, 255, 255, 0.96);
  padding: 14px 28px 16px 22px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.apex-lt-clean .apex-lt-name {
  font-size: clamp(22px, 2.6vw, 42px);
  font-weight: 700;
  color: #0f1115;
  line-height: 1.08;
  letter-spacing: -0.015em;
}
.apex-lt-clean .apex-lt-role {
  font-size: clamp(14px, 1.4vw, 22px);
  font-weight: 500;
  color: #5a6170;
  line-height: 1.2;
}
.apex-lt-bold .apex-lt-card {
  left: 5%;
  bottom: 9%;
  border-radius: 0;
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
}
.apex-lt-bold .apex-lt-tab { width: 14px; background: var(--accent, #f5c518); flex-shrink: 0; }
.apex-lt-bold .apex-lt-body {
  background: #111827;
  padding: 18px 36px 20px 26px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.apex-lt-bold .apex-lt-name {
  font-size: clamp(26px, 3vw, 48px);
  font-weight: 800;
  color: #fff;
  line-height: 1.05;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.apex-lt-bold .apex-lt-role {
  font-size: clamp(14px, 1.5vw, 24px);
  font-weight: 500;
  color: rgba(255, 255, 255, 0.72);
}
`;
}

/** Caption skin CSS variants (sentence-level TTS cues). */
export function registryCaptionSkinCss(skin) {
  if (skin === 'kinetic') {
    return `
/* captionSkin: kinetic (registry caption-kinetic-slam inspired) */
#captions { z-index: 50; }
.caption-pill {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  padding: 0.15em 0.2em !important;
  border-radius: 0 !important;
  font-size: clamp(28px, 4.2vw, 64px) !important;
  font-weight: 800 !important;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  color: #fff !important;
  text-shadow:
    0 0 2px #000,
    0 3px 0 #111,
    0 8px 24px rgba(0, 0, 0, 0.45);
  transform: translateY(12px) scale(0.92);
}
.caption-pill.show {
  transform: translateY(0) scale(1);
  transition: opacity .18s, transform .28s cubic-bezier(.2,1.4,.3,1);
}
`;
  }
  if (skin === 'editorial') {
    return `
/* captionSkin: editorial (registry caption-editorial-emphasis inspired) */
#captions { z-index: 50; }
.caption-pill {
  background: rgba(12, 12, 14, 0.82) !important;
  border: 1px solid rgba(255, 255, 255, 0.12) !important;
  border-left: 4px solid var(--accent, #e8c547) !important;
  border-radius: 4px !important;
  padding: 0.45em 0.9em !important;
  font-size: clamp(18px, 2.4vw, 36px) !important;
  font-weight: 600 !important;
  letter-spacing: 0.01em;
  color: #f5f5f4 !important;
  max-width: min(92%, 920px);
  text-align: left;
}
.caption-pill.show { transform: translateY(0); }
`;
  }
  if (skin === 'karaoke') {
    return `
/* captionSkin: karaoke (registry caption-pill-karaoke inspired; sentence highlight) */
#captions { z-index: 50; }
.caption-pill {
  background: #e7e5e7 !important;
  border: none !important;
  border-radius: 18px !important;
  padding: 0.4em 1.1em 0.45em !important;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.14) !important;
  font-size: clamp(20px, 2.8vw, 42px) !important;
  font-weight: 700 !important;
  color: #6b7280 !important;
}
.caption-pill.show {
  color: #111827 !important;
  transition: opacity .2s, transform .2s, color .15s;
}
`;
  }
  return ''; // pill = default theme CSS
}

/**
 * Build overlay stage HTML + GSAP runtime fragment.
 * @returns {{ html: string, runtime: string, css: string }}
 */
export function buildOverlaysLayer(overlays) {
  if (!overlays?.length) return { html: '', runtime: '', css: '' };
  const parts = overlays.map((o, i) => overlayMarkup(o, i));
  const html = parts.map((p) => p.html).join('\n');
  const runtime = `
// Registry overlays (lower thirds)
document.querySelectorAll('.apex-overlay.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 3;
  const card = el.querySelector('[data-lt-card]');
  const tab = el.querySelector('[data-lt-tab]');
  const nameEl = el.querySelector('[data-lt-name]');
  const roleEl = el.querySelector('[data-lt-role]');
  const end = start + dur;
  gsap.set(el, { visibility: 'hidden', opacity: 0 });
  if (card) gsap.set(card, { clipPath: 'inset(0 100% 0 0)' });
  if (tab) gsap.set(tab, { scaleY: 0, transformOrigin: '50% 0%' });
  if (nameEl) gsap.set(nameEl, { y: 18, opacity: 0 });
  if (roleEl) gsap.set(roleEl, { y: 18, opacity: 0 });
  tl.set(el, { visibility: 'visible', opacity: 1 }, start);
  if (card) tl.to(card, { clipPath: 'inset(0 0% 0 0)', duration: 0.5, ease: 'power3.out' }, start + 0.05);
  if (tab) tl.to(tab, { scaleY: 1, duration: 0.4, ease: 'power2.out' }, start + 0.2);
  if (nameEl) tl.to(nameEl, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out' }, start + 0.26);
  if (roleEl) tl.to(roleEl, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out' }, start + 0.34);
  const exitAt = Math.max(start + 0.6, end - 0.35);
  if (card) tl.to(card, { y: 14, opacity: 0, duration: 0.32, ease: 'power2.in' }, exitAt);
  tl.set(el, { visibility: 'hidden', opacity: 0 }, end);
});
`;
  return { html, runtime, css: registryOverlayCss() };
}

/**
 * Scene enter/exit GSAP fragment keyed by transition id.
 * Replaces the default y-slide when transition is set.
 */
export function sceneTransitionRuntime(transitionId) {
  if (!transitionId) return null;
  if (transitionId === 'transitions-dissolve') {
    return `
document.querySelectorAll('.scene.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  const inner = el.querySelector('.scene-inner');
  if (!inner) return;
  tl.fromTo(inner, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.42, ease: 'power1.out' }, start);
  if (start + dur < DURATION - 1e-6) {
    tl.fromTo(inner, { autoAlpha: 1 }, { autoAlpha: 0, duration: 0.42, ease: 'power1.in' }, start + dur - 0.42);
  }
});
`;
  }
  if (transitionId === 'transitions-blur') {
    // Seek-safe stand-in for blur dissolve: soft scale + fade (no CSS filter).
    return `
document.querySelectorAll('.scene.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  const inner = el.querySelector('.scene-inner');
  if (!inner) return;
  tl.fromTo(
    inner,
    { autoAlpha: 0, scale: 1.06 },
    { autoAlpha: 1, scale: 1, duration: 0.48, ease: 'power2.out' },
    start,
  );
  if (start + dur < DURATION - 1e-6) {
    tl.fromTo(
      inner,
      { autoAlpha: 1, scale: 1 },
      { autoAlpha: 0, scale: 0.97, duration: 0.4, ease: 'power2.in' },
      start + dur - 0.4,
    );
  }
});
`;
  }
  if (transitionId === 'cinematic-zoom') {
    return `
document.querySelectorAll('.scene.clip').forEach((el) => {
  const start = Number(el.dataset.start) || 0;
  const dur = Number(el.dataset.duration) || 0;
  const inner = el.querySelector('.scene-inner');
  if (!inner) return;
  tl.fromTo(
    inner,
    { autoAlpha: 0, scale: 1.12 },
    { autoAlpha: 1, scale: 1, duration: 0.55, ease: 'power3.out' },
    start,
  );
  if (start + dur < DURATION - 1e-6) {
    tl.fromTo(
      inner,
      { autoAlpha: 1, scale: 1 },
      { autoAlpha: 0, scale: 1.08, duration: 0.4, ease: 'power2.in' },
      start + dur - 0.4,
    );
  }
});
`;
  }
  return null;
}

/** Snippet HTML for charts (paste into scene html or inject via registryChart). */
export function loadChartSnippet(id) {
  const item = getRegistryItem(id);
  if (!item || item.kind !== 'chart' || !item.exists) return null;
  return fs.readFileSync(item.absPath, 'utf8');
}
