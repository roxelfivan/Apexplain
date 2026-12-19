/**
 * Interactive free-form layout edit helpers + iframe runtime script.
 * Apply layout writes size/position (and color) CSS onto existing nodes only —
 * never rewrites free-form structure. Export bakes moved boxes to absolute px
 * so flex/GSAP cannot jump the layout on reload.
 */

import { parseHTML } from 'linkedom';

export const LAYOUT_SIZE_STEP = 0.1;
export const LAYOUT_FONT_MIN = 12;
export const LAYOUT_FONT_MAX = 120;
export const LAYOUT_WIDTH_MIN = 24;
export const LAYOUT_WIDTH_MAX = 1600;

/** Inline style keys Apply layout may write onto existing free-form nodes. */
export const APPLY_LAYOUT_STYLE_KEYS = new Set([
  'position',
  'left',
  'top',
  'right',
  'bottom',
  'width',
  'height',
  'max-width',
  'min-width',
  'max-height',
  'min-height',
  'font-size',
  'color',
  'background-color',
  'z-index',
  'text-align',
  'object-fit',
  'aspect-ratio',
  'box-sizing',
  'overflow',
  // Unlock flex so width/height/left/top stick under theme flex rules.
  'flex',
  'flex-grow',
  'flex-shrink',
  'flex-basis',
  'align-self',
  'justify-self',
]);

const PERSIST_STYLE_KEYS = new Set(APPLY_LAYOUT_STYLE_KEYS);

/** Clamp font-size px. */
export function clampFontSizePx(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return LAYOUT_FONT_MIN;
  return Math.min(LAYOUT_FONT_MAX, Math.max(LAYOUT_FONT_MIN, Math.round(v * 10) / 10));
}

/** Clamp width px. */
export function clampWidthPx(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return LAYOUT_WIDTH_MIN;
  return Math.min(LAYOUT_WIDTH_MAX, Math.max(LAYOUT_WIDTH_MIN, Math.round(v)));
}

/**
 * Normalize a CSS color to #rrggbb, or null if invalid.
 * Accepts #rgb, #rrggbb, rgb(), rgba() (alpha ignored when >= 0.5).
 */
export function normalizeHexColor(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) {
      return (
        '#' +
        h
          .split('')
          .map((c) => c + c)
          .join('')
          .toLowerCase()
      );
    }
    return `#${h.toLowerCase()}`;
  }
  const rgb = raw.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (!rgb) return null;
  if (rgb[4] != null && Number(rgb[4]) < 0.5) return null;
  const parts = [rgb[1], rgb[2], rgb[3]].map((n) => {
    const v = Math.max(0, Math.min(255, Number(n)));
    return v.toString(16).padStart(2, '0');
  });
  return `#${parts.join('')}`;
}

/**
 * Step a size value by ±10%, clamped.
 * @param {'font'|'width'} kind
 * @param {number} current
 * @param {1|-1} direction
 */
export function stepSizePx(kind, current, direction) {
  const dir = direction < 0 ? -1 : 1;
  const next = Number(current) * (1 + LAYOUT_SIZE_STEP * dir);
  return kind === 'width' ? clampWidthPx(next) : clampFontSizePx(next);
}

/**
 * Expand CSS `inset` into top/right/bottom/left.
 * Chromium often serializes dragged absolute boxes as
 * `inset: 647px auto auto 64px` in innerHTML — Apply merge only reads left/top,
 * so without this the offset never lands in scenes.json and hard-refresh jumps.
 * @param {Record<string, string>} map
 * @returns {Record<string, string>}
 */
export function expandInsetInStyleMap(map) {
  const out = { ...(map || {}) };
  const raw = out.inset;
  delete out.inset;
  if (raw == null || !String(raw).trim()) return out;
  const parts = String(raw).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return out;
  let top;
  let right;
  let bottom;
  let left;
  if (parts.length === 1) {
    top = right = bottom = left = parts[0];
  } else if (parts.length === 2) {
    top = bottom = parts[0];
    right = left = parts[1];
  } else if (parts.length === 3) {
    top = parts[0];
    right = left = parts[1];
    bottom = parts[2];
  } else {
    top = parts[0];
    right = parts[1];
    bottom = parts[2];
    left = parts[3];
  }
  // Explicit longhands win; fill gaps from inset.
  if (out.top == null || out.top === '') out.top = top;
  if (out.right == null || out.right === '') out.right = right;
  if (out.bottom == null || out.bottom === '') out.bottom = bottom;
  if (out.left == null || out.left === '') out.left = left;
  return out;
}

/**
 * Parse inline style into a map; keep only persistable layout keys.
 * @param {string} style
 * @returns {Record<string, string>}
 */
export function filterPersistableStyle(style) {
  const expanded = expandInsetInStyleMap(parseStyleAttribute(style));
  const out = {};
  for (const [key, val] of Object.entries(expanded)) {
    if (!PERSIST_STYLE_KEYS.has(key)) continue;
    if (val == null || !String(val).trim()) continue;
    out[key] = String(val).trim();
  }
  // Real edit signals — ignore bare position:relative from select-only.
  const layoutTouched =
    out.left ||
    out.top ||
    out.width ||
    out.height ||
    out['font-size'] ||
    out.color ||
    out['background-color'];
  if (!layoutTouched) return {};
  // left/top under flex/grid jump on reload unless the box is absolute.
  if (out.left || out.top) {
    const pos = String(out.position || '').toLowerCase();
    if (pos !== 'fixed' && pos !== 'sticky') out.position = 'absolute';
  }
  // Move/resize/font need flex unlocked or theme flex:1 1 0 ignores the box.
  if (!out.flex && out['flex-grow'] == null) {
    out.flex = '0 0 auto';
  }
  if (!out['align-self']) out['align-self'] = 'flex-start';
  if (!out['max-width']) out['max-width'] = 'none';
  if (!out['max-height']) out['max-height'] = 'none';
  return out;
}

/**
 * Parse a style attribute into a loose key/value map (all declarations).
 * @param {string} style
 * @returns {Record<string, string>}
 */
export function parseStyleAttribute(style) {
  const out = {};
  for (const part of String(style || '').split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!key || !val) continue;
    out[key] = val;
  }
  return out;
}

/**
 * Apply layout: copy only size/position(/color) inline styles from edited HTML
 * onto the existing free-form tree. Structure, classes, text, and images stay
 * from `baseHtml`. Node pairing is document-order children with matching tags.
 *
 * @param {string} baseHtml existing scene html (after wrap/inject as previewed)
 * @param {string} editedHtml exported preview html
 * @returns {string}
 */
export function mergeLayoutStylesIntoHtml(baseHtml, editedHtml) {
  const base = String(baseHtml || '').trim();
  const edited = String(editedHtml || '').trim();
  if (!base) return sanitizeMergedHtml(edited);
  if (!edited) return base;

  const baseDoc = parseHTML(`<div id="apexplain-merge-root">${base}</div>`);
  const editDoc = parseHTML(`<div id="apexplain-merge-root">${edited}</div>`);
  const baseRoot = baseDoc.document.getElementById('apexplain-merge-root');
  const editRoot = editDoc.document.getElementById('apexplain-merge-root');
  if (!baseRoot || !editRoot) return base;

  const mergeNode = (baseEl, editEl) => {
    if (!baseEl || !editEl) return;
    if (String(baseEl.tagName || '').toLowerCase() !== String(editEl.tagName || '').toLowerCase()) {
      return;
    }
    const editLayout = filterPersistableStyle(editEl.getAttribute('style') || '');
    if (Object.keys(editLayout).length) {
      const map = parseStyleAttribute(baseEl.getAttribute('style') || '');
      for (const [k, v] of Object.entries(editLayout)) {
        if (!APPLY_LAYOUT_STYLE_KEYS.has(k)) continue;
        map[k] = v;
      }
      const next = serializeStyleMap(map);
      if (next) baseEl.setAttribute('style', next);
      else baseEl.removeAttribute('style');
    }
    const baseKids = Array.from(baseEl.children || []);
    const editKids = Array.from(editEl.children || []);
    const n = Math.min(baseKids.length, editKids.length);
    for (let i = 0; i < n; i++) mergeNode(baseKids[i], editKids[i]);
  };

  const baseKids = Array.from(baseRoot.children || []);
  const editKids = Array.from(editRoot.children || []);
  const n = Math.min(baseKids.length, editKids.length);
  for (let i = 0; i < n; i++) mergeNode(baseKids[i], editKids[i]);

  return sanitizeMergedHtml(baseRoot.innerHTML.trim());
}

/** Transient keys from the editor / GSAP that must not land in scenes.json. */
const EDITOR_TRANSIENT_STYLE_KEYS = new Set([
  'transform',
  'translate',
  'rotate',
  'scale',
  'opacity',
  'visibility',
  'filter',
  'will-change',
  'pointer-events',
  'cursor',
]);

function sanitizeMergedHtml(html) {
  // Keep authored layout (grid/flex/gap/margin/…) — only strip editor chrome.
  // Filtering to APPLY_LAYOUT_STYLE_KEYS here used to wipe New HTML / free-form
  // structure styles and made Apply jump back after a drag fix.
  return stripEditorChromeFromHtml(html);
}

/** Serialize a style map back to an attribute value. */
export function serializeStyleMap(map) {
  return Object.entries(map || {})
    .filter(([, v]) => v != null && String(v).trim())
    .map(([k, v]) => `${k}: ${String(v).trim()}`)
    .join('; ');
}

/**
 * Strip editor chrome attrs/classes and transient GSAP/editor style noise.
 * Does NOT drop authored layout styles (display/grid/flex/gap/margin/…).
 * Apply merges size/position onto the existing tree — those base styles must stay.
 */
export function stripEditorChromeFromHtml(html) {
  let s = String(html || '');
  s = s.replace(/\sdata-apexplain-edit(?:-[a-z0-9-]*)?(?:="[^"]*")?/gi, '');
  s = s.replace(/\sclass="([^"]*)"/gi, (full, cls) => {
    const cleaned = String(cls || '')
      .split(/\s+/)
      .filter((c) => c && !c.startsWith('apexplain-edit'))
      .join(' ');
    return cleaned ? ` class="${cleaned}"` : '';
  });
  s = s.replace(/\sstyle="([^"]*)"/gi, (full, style) => {
    const map = expandInsetInStyleMap(parseStyleAttribute(style));
    for (const k of EDITOR_TRANSIENT_STYLE_KEYS) delete map[k];
    const kept = serializeStyleMap(map);
    return kept ? ` style="${kept}"` : '';
  });
  return s.trim();
}

/**
 * Compute left/top for pinning an element absolute inside an inner box.
 * All values are CSS px in the same coordinate space (pre-zoom layout px).
 */
export function pinOffsetFromRects(elRect, innerRect) {
  return {
    left: Math.round(elRect.left - innerRect.left),
    top: Math.round(elRect.top - innerRect.top),
  };
}

/**
 * Convert a viewport rect pair into local CSS px inside a containing block,
 * accounting for CSS zoom / fitZoom (getBoundingClientRect is zoomed; offsetWidth is not).
 */
export function localOffsetFromRects(elRect, parentRect, parentOffsetWidth, parentOffsetHeight) {
  const zx = parentOffsetWidth ? Number(parentRect.width) / Number(parentOffsetWidth) : 1;
  const zy = parentOffsetHeight ? Number(parentRect.height) / Number(parentOffsetHeight) : 1;
  const sx = Number.isFinite(zx) && zx > 0 ? zx : 1;
  const sy = Number.isFinite(zy) && zy > 0 ? zy : 1;
  return {
    left: Math.round((elRect.left - parentRect.left) / sx),
    top: Math.round((elRect.top - parentRect.top) / sy),
    width: Math.round(Number(elRect.width) / sx),
    scaleX: sx,
    scaleY: sy,
  };
}

/**
 * Iframe runtime: selection, drag-to-absolute, size/color, export HTML.
 * Appended to HyperFrames creative/slides compile runtime.
 */
export function layoutEditRuntimeScript() {
  return `
(function () {
  var EDIT = {
    on: false,
    sceneId: null,
    sel: [],
    dirty: false,
    drag: null,
    resize: null,
    undo: [],
    redo: [],
    buf: [],
    opOpen: false,
    mo: null,
    cycled: null,
    marq: null,
    press: null,
    clip: null,
    lastUp: 0,
  };

  function post(type, payload) {
    try {
      parent.postMessage(Object.assign({ type: type }, payload || {}), '*');
    } catch (e) {}
  }

  /** Openditor history — MutationObserver undo/redo for style edits. */
  function ensureMo() {
    if (EDIT.mo) return;
    EDIT.mo = new MutationObserver(function (list) {
      if (!EDIT.opOpen) return;
      for (var i = 0; i < list.length; i++) EDIT.buf.push(list[i]);
    });
    EDIT.mo.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      characterDataOldValue: true,
      attributes: true,
      attributeOldValue: true,
    });
  }

  function begin() {
    ensureMo();
    if (EDIT.mo) EDIT.mo.takeRecords();
    EDIT.buf = [];
    EDIT.opOpen = true;
  }

  function end(label, scope) {
    EDIT.opOpen = false;
    ensureMo();
    var recs = EDIT.buf.concat(EDIT.mo ? EDIT.mo.takeRecords() : []);
    EDIT.buf = [];
    recs = recs.filter(function (r) {
      if (r.type === 'attributes') {
        var name = r.attributeName;
        if (name !== 'style' && name !== 'data-apexplain-edit-pinned') return false;
      }
      if (scope && scope.length) {
        return scope.some(function (s) {
          return s === r.target || s.contains(r.target) || (r.target.contains && r.target.contains(s));
        });
      }
      return true;
    });
    if (!recs.length) return;
    EDIT.undo.push({ type: 'dom', recs: recs, label: label || '' });
    EDIT.redo = [];
    markDirty();
    postHistory();
  }

  function op(label, fn, scope) {
    begin();
    var r = fn();
    end(label, scope);
    return r;
  }

  function plainRecs(recs) {
    return recs.map(function (r) {
      return {
        type: r.type,
        target: r.target,
        attributeName: r.attributeName,
        oldValue: r.oldValue,
        addedNodes: r.addedNodes ? Array.prototype.slice.call(r.addedNodes) : [],
        removedNodes: r.removedNodes ? Array.prototype.slice.call(r.removedNodes) : [],
        nextSibling: r.nextSibling,
        _new: null,
      };
    });
  }

  function applyRecs(recs, reverse) {
    if (EDIT.mo) EDIT.mo.takeRecords();
    var list = reverse ? recs.slice().reverse() : recs;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.type === 'attributes') {
        var cur = r.target.getAttribute(r.attributeName);
        var val = reverse ? r.oldValue : r._new;
        if (val == null) r.target.removeAttribute(r.attributeName);
        else r.target.setAttribute(r.attributeName, val);
        if (reverse) r._new = cur;
      } else if (r.type === 'characterData') {
        var curData = r.target.data;
        if (reverse) {
          r._new = curData;
          r.target.data = r.oldValue;
        } else {
          r.target.data = r._new;
        }
      } else {
        var add = reverse ? r.removedNodes : r.addedNodes;
        var rem = reverse ? r.addedNodes : r.removedNodes;
        rem.forEach(function (n) { n.remove(); });
        add.forEach(function (n) {
          r.target.insertBefore(
            n,
            r.nextSibling && r.nextSibling.parentNode === r.target ? r.nextSibling : null
          );
        });
      }
    }
    if (EDIT.mo) EDIT.mo.takeRecords();
  }

  function postHistory() {
    post('apexplain-history', {
      canUndo: EDIT.undo.length > 0,
      canRedo: EDIT.redo.length > 0,
    });
  }

  function clearHistory() {
    EDIT.undo = [];
    EDIT.redo = [];
    EDIT.buf = [];
    EDIT.opOpen = false;
    if (EDIT.mo) EDIT.mo.takeRecords();
    postHistory();
  }

  function undo() {
    var e = EDIT.undo.pop();
    if (!e) return;
    var p = e.plain || (e.plain = plainRecs(e.recs));
    applyRecs(p, true);
    EDIT.redo.push(e);
    if (!EDIT.undo.length) {
      EDIT.dirty = false;
      post('apexplain-layout-dirty', { sceneId: EDIT.sceneId, dirty: false });
    } else {
      markDirty();
    }
    emitSelection();
    postHistory();
  }

  function redo() {
    var e = EDIT.redo.pop();
    if (!e) return;
    applyRecs(e.plain || (e.plain = plainRecs(e.recs)), false);
    EDIT.undo.push(e);
    markDirty();
    emitSelection();
    postHistory();
  }

  function cssEscape(s) {
    if (window.CSS && typeof CSS.escape === 'function') return CSS.escape(String(s));
    return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
  }

  function sceneById(id) {
    if (!id) return null;
    return document.querySelector('.scene[data-scene-id="' + cssEscape(id) + '"]');
  }

  function activeScene() {
    var byId = sceneById(EDIT.sceneId);
    if (byId) return byId;
    var scenes = document.querySelectorAll('.scene.clip');
    for (var i = 0; i < scenes.length; i++) {
      var cs = window.getComputedStyle(scenes[i]);
      if (cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05) return scenes[i];
    }
    return scenes[0] || null;
  }

  function activeInner() {
    var scene = activeScene();
    return scene ? scene.querySelector('.scene-inner') : null;
  }

  function innerFromTarget(target) {
    var el = target && target.nodeType === 3 ? target.parentElement : target;
    if (!el || !el.closest) return null;
    return el.closest('.scene-inner');
  }

  /** Openditor select.js isSlideRoot — stop at scene chrome. */
  function isSceneRoot(e) {
    if (!e) return true;
    if (e === document.body || e === document.documentElement) return true;
    if (e.classList && (e.classList.contains('scene-inner') || e.classList.contains('scene'))) return true;
    if (e.id === 'stage' || e.id === 'chrome' || e.id === 'captions' || e.id === 'stars') return true;
    return false;
  }

  /** Openditor input.js visibleBox — paint/text/image counts as hittable. */
  function visibleBox(e) {
    if (!e || e.nodeType !== 1) return false;
    var tag = (e.tagName || '').toLowerCase();
    if (tag === 'img' || tag === 'svg' || (e.closest && e.closest('svg'))) return true;
    var nodes = e.childNodes || [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeType === 3 && String(nodes[i].data || '').trim()) return true;
    }
    var cs = window.getComputedStyle(e);
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
    var bg = cs.backgroundColor;
    if (bg && bg !== 'transparent' && !/rgba\\([^)]*,\\s*0\\)$/.test(bg)) return true;
    return parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none';
  }

  /**
   * Openditor select.js pick — first non-inline box with size > 1px inside inner.
   * (Not class-name heuristics — matches open-html-editor.)
   */
  function pick(t, inner) {
    if (!t || !inner) return null;
    var el = t.nodeType === 3 ? t.parentElement : t;
    if (!el || !inner.contains(el) || el === inner) return null;
    if (el.closest && el.closest('#chrome, #captions, .stars, .caption-pill')) return null;
    if (el.closest && el.closest('svg')) {
      var s = el.closest('svg');
      while (s.parentElement && s.parentElement.closest && s.parentElement.closest('svg')) {
        s = s.parentElement.closest('svg');
      }
      el = s;
    }
    var cur = el;
    while (cur && cur !== inner && !isSceneRoot(cur)) {
      var tag = (cur.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style') return null;
      var cs = window.getComputedStyle(cur);
      if (
        tag === 'img' ||
        tag === 'svg' ||
        (cs.display !== 'inline' && cs.display !== 'contents')
      ) {
        var r = cur.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  /** Openditor input.js under — top visible hit at point. */
  function under(clientX, clientY, inner) {
    if (!inner) return null;
    var stack = document.elementsFromPoint(clientX, clientY) || [];
    var first = null;
    for (var i = 0; i < stack.length; i++) {
      var x = stack[i];
      if (!inner.contains(x) || isSceneRoot(x)) break;
      if (!visibleBox(x)) continue;
      var empty =
        !String(x.textContent || '').trim() &&
        !x.querySelector('img,svg') &&
        (x.tagName || '').toLowerCase() !== 'img' &&
        (x.tagName || '').toLowerCase() !== 'svg';
      var holds =
        (x.tagName || '').toLowerCase() === 'img' ||
        (x.tagName || '').toLowerCase() === 'svg' ||
        Array.prototype.some.call(x.childNodes || [], function (n) {
          return n.nodeType === 3 && String(n.data || '').trim();
        });
      if (!first) {
        first = x;
        if (!empty) return pick(x, inner) || x;
      } else if (holds) {
        return pick(x, inner) || x;
      }
    }
    return first ? pick(first, inner) || first : null;
  }

  function emptyAt(clientX, clientY, inner) {
    if (!inner) return true;
    var stack = document.elementsFromPoint(clientX, clientY) || [];
    for (var i = 0; i < stack.length; i++) {
      var n = stack[i];
      if (!inner.contains(n) || isSceneRoot(n)) return true;
      if (visibleBox(n)) return false;
    }
    return true;
  }

  /** Openditor layersAt — stacked pick targets under a point (cycle on re-click). */
  function layersAt(clientX, clientY, inner) {
    var out = [];
    if (!inner) return out;
    var stack = document.elementsFromPoint(clientX, clientY) || [];
    for (var i = 0; i < stack.length; i++) {
      var n = stack[i];
      if (!inner.contains(n) || isSceneRoot(n)) break;
      if (!visibleBox(n)) continue;
      var p = pick(n, inner);
      if (p && out.indexOf(p) < 0) out.push(p);
    }
    return out;
  }

  /** Openditor inBox — marquee: fully-contained picks, drop nested duplicates. */
  function inBox(r, inner) {
    var hit = [];
    if (!inner || !r) return hit;
    var nodes = inner.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var e = nodes[i];
      var tag = (e.tagName || '').toUpperCase();
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BR)$/.test(tag)) continue;
      if (e.closest && e.closest('svg') && tag !== 'SVG') continue;
      var b = e.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) continue;
      if (b.left < r.left || b.top < r.top || b.right > r.right || b.bottom > r.bottom) continue;
      if (pick(e, inner) !== e) continue;
      if (visibleBox(e) || String(e.textContent || '').trim() || e.querySelector('img,svg')) {
        hit.push(e);
      }
    }
    return hit.filter(function (e) {
      return !hit.some(function (a) { return a !== e && a.contains(e); });
    });
  }

  function boxOf(x1, y1, x2, y2) {
    var left = Math.min(x1, x2);
    var top = Math.min(y1, y2);
    var right = Math.max(x1, x2);
    var bottom = Math.max(y1, y2);
    return { left: left, top: top, right: right, bottom: bottom, width: right - left, height: bottom - top };
  }

  function pickEditable(target, inner) {
    return pick(target, inner);
  }

  function postMarquee(rect) {
    if (!rect) {
      post('apexplain-marquee', { rect: null });
      return;
    }
    var z = stageFactor();
    post('apexplain-marquee', {
      rect: {
        left: rect.left * z,
        top: rect.top * z,
        width: rect.width * z,
        height: rect.height * z,
      },
    });
  }

  function selectionKind(el) {
    if (!el) return null;
    var tag = el.tagName.toLowerCase();
    if (tag === 'img' || el.classList.contains('asset-img') || el.classList.contains('emoji')) {
      return 'image';
    }
    return 'text';
  }

  function colorToHex(c) {
    var raw = String(c || '').trim();
    if (!raw) return null;
    var hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
      var h = hex[1];
      if (h.length === 3) {
        return '#' + h.split('').map(function (ch) { return ch + ch; }).join('').toLowerCase();
      }
      return '#' + h.toLowerCase();
    }
    var rgb = raw.match(/^rgba?\\(\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})\\s*,\\s*(\\d{1,3})(?:\\s*,\\s*([\\d.]+))?\\s*\\)$/i);
    if (!rgb) return null;
    if (rgb[4] != null && Number(rgb[4]) < 0.5) return null;
    return '#' + [rgb[1], rgb[2], rgb[3]].map(function (n) {
      var v = Math.max(0, Math.min(255, Number(n)));
      return v.toString(16).padStart(2, '0');
    }).join('');
  }

  function readSelectionColor(el) {
    if (!el) return null;
    var inline = el.style && el.style.color;
    return colorToHex(inline) || colorToHex(window.getComputedStyle(el).color);
  }

  /**
   * Parent preview applies documentElement.style.zoom to fit the stage
   * (Openditor doc-mode: zoom on html, deck/stage zoom stays 1).
   */
  function pageZoom() {
    var z = Number(document.documentElement && document.documentElement.style
      ? document.documentElement.style.zoom
      : 1);
    return Number.isFinite(z) && z > 0 ? z : 1;
  }

  /** Openditor visRect — visible border box (getBoundingClientRect). */
  function visRect(el) {
    return el.getBoundingClientRect();
  }

  /**
   * CSS-px scale of the scene stage (Openditor scaleOf / rectK base).
   * visualRect / offsetWidth — 1 when GBR stays in layout px under html zoom.
   */
  function scaleOf(el) {
    var sec = activeInner() || document.body;
    var r = sec.getBoundingClientRect();
    var ow = sec.offsetWidth || r.width || 1;
    var s = r.width / ow;
    return Number.isFinite(s) && s > 0 ? s : 1;
  }

  /**
   * Openditor overlay.js stageFactor + toCanvas (without stage origin offset —
   * our overlay is already sized to the iframe).
   * html zoom + GBR already in screen units → factor 1.
   * GBR still in layout CSS px (common here: scaleOf≈1, pageZoom<1) → × pageZoom.
   */
  function stageFactor() {
    var pz = pageZoom();
    var inner = scaleOf(activeInner() || document.body);
    // Openditor: stageFactor = outerZoom / innerRectScale. With zoom on html,
    // measured GBR may already include zoom (inner≈pz) → factor 1; else × pz.
    if (inner < 0.98 && Math.abs(inner - pz) < 0.08) return 1;
    return pz > 0 ? pz : 1;
  }

  /** Iframe-viewport px for the parent selection overlay (Openditor toCanvas). */
  function overlayRect(el) {
    var r = visRect(el);
    var z = stageFactor();
    return {
      left: r.left * z,
      top: r.top * z,
      width: r.width * z,
      height: r.height * z,
      right: r.right * z,
      bottom: r.bottom * z,
    };
  }

  function selectionRectPayload(el) {
    if (!el) return null;
    return overlayRect(el);
  }

  function primaryEl() {
    return EDIT.sel.length ? EDIT.sel[0] : null;
  }

  function emitSelection() {
    var el = primaryEl();
    var kind = EDIT.sel.length > 1 ? 'multi' : selectionKind(el);
    var rects = EDIT.sel.map(selectionRectPayload).filter(Boolean);
    post('apexplain-selection', {
      sceneId: EDIT.sceneId,
      selected: EDIT.sel.length > 0,
      count: EDIT.sel.length,
      kind: kind,
      color: kind === 'text' ? readSelectionColor(el) : null,
      rect: rects[0] || null,
      rects: rects,
    });
  }

  function clearSelection() {
    EDIT.sel.forEach(function (el) {
      el.removeAttribute('data-apexplain-edit-selected');
    });
    EDIT.sel = [];
    EDIT.cycled = null;
    if (EDIT.marq) {
      EDIT.marq = null;
      postMarquee(null);
    }
    emitSelection();
  }

  function setSel(list) {
    var next = (list || []).filter(Boolean);
    EDIT.sel.forEach(function (el) {
      if (next.indexOf(el) < 0) el.removeAttribute('data-apexplain-edit-selected');
    });
    EDIT.sel = next;
    EDIT.sel.forEach(function (el) {
      el.setAttribute('data-apexplain-edit-selected', '1');
    });
    emitSelection();
  }

  function setSelection(el) {
    setSel(el ? [el] : []);
  }

  /** Openditor text-align (left/center/right) on selected text blocks. */
  function textAlign(how) {
    if (!EDIT.sel.length) return;
    var v = how === 'center' || how === 'right' ? how : 'left';
    var targets = EDIT.sel.filter(function (el) { return selectionKind(el) !== 'image'; });
    if (!targets.length) return;
    op('textAlign', function () {
      targets.forEach(function (el) {
        el.style.textAlign = v;
      });
    }, targets);
    emitSelection();
  }

  /** Openditor dupEl — clone primary selection, offset +24px (relative, not absolute). */
  function dupEl() {
    var el = primaryEl();
    if (!el || !el.parentElement) return;
    ensureMovable(el);
    var c = el.cloneNode(true);
    c.removeAttribute('data-apexplain-edit-selected');
    c.querySelectorAll('[data-apexplain-edit-selected]').forEach(function (n) {
      n.removeAttribute('data-apexplain-edit-selected');
    });
    var cs = window.getComputedStyle(el);
    op('dup', function () {
      el.after(c);
      if (cs.position === 'static') c.style.position = 'relative';
      var left = parseFloat(el.style.left);
      if (!Number.isFinite(left)) left = parseFloat(cs.left) || 0;
      var top = parseFloat(el.style.top);
      if (!Number.isFinite(top)) top = parseFloat(cs.top) || 0;
      c.style.left = left + 24 + 'px';
      c.style.top = top + 24 + 'px';
    }, [el.parentElement]);
    setSel([c]);
  }

  /** Openditor removeSel — delete selected nodes (undoable). */
  function removeSel() {
    if (!EDIT.sel.length) return;
    var list = EDIT.sel.slice();
    begin();
    list.forEach(function (e) { e.remove(); });
    end('delete');
    clearSelection();
  }

  /** Openditor alignMany — align 2+ selected objects to a shared edge/center. */
  function alignMany(how) {
    if (EDIT.sel.length < 2) return;
    op('align', function () {
      EDIT.sel.forEach(function (el) { ensureMovable(el); });
      var rs = EDIT.sel.map(function (e) { return visRect(e); });
      var s = scaleOf(EDIT.sel[0]);
      var L = Math.min.apply(null, rs.map(function (r) { return r.left; }));
      var TOP = Math.min.apply(null, rs.map(function (r) { return r.top; }));
      var R = Math.max.apply(null, rs.map(function (r) { return r.right; }));
      var B = Math.max.apply(null, rs.map(function (r) { return r.bottom; }));
      var to = {
        left: function (r) { return [L - r.left, 0]; },
        center: function (r) { return [(L + R) / 2 - (r.left + r.right) / 2, 0]; },
        right: function (r) { return [R - r.right, 0]; },
        top: function (r) { return [0, TOP - r.top]; },
        middle: function (r) { return [0, (TOP + B) / 2 - (r.top + r.bottom) / 2]; },
        bottom: function (r) { return [0, B - r.bottom]; },
      }[how];
      if (!to) return;
      EDIT.sel.forEach(function (el, i) {
        var dxy = to(rs[i]);
        var dx = dxy[0] / s;
        var dy = dxy[1] / s;
        if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) moveBy([el], dx, dy);
      });
    }, EDIT.sel.slice());
    emitSelection();
  }

  /** Openditor zOrder — bring to front / send to back within the scene. */
  function zOrder(front) {
    if (!EDIT.sel.length) return;
    var inner = activeInner();
    if (!inner) return;
    op(front ? 'front' : 'back', function () {
      var zs = [];
      inner.querySelectorAll('*').forEach(function (e) {
        var z = parseInt(window.getComputedStyle(e).zIndex, 10);
        if (!Number.isNaN(z)) zs.push(z);
      });
      var v = front ? Math.max(0, 0, ...zs) + 1 : Math.min(0, 0, ...zs) - 1;
      EDIT.sel.forEach(function (el) {
        ensureMovable(el);
        el.style.zIndex = String(v);
      });
    }, EDIT.sel.slice());
    emitSelection();
  }

  /**
   * Openditor moveBy — keep elements in flow with position:relative + left/top.
   * Do NOT convert to absolute on select (that caused flex peer reflow jumps).
   * Do NOT clear GSAP here — clearing transforms on click jumps the box; clear on first drag/resize.
   */
  function ensureMovable(el) {
    if (!el) return;
    var cs = window.getComputedStyle(el);
    if (cs.position === 'static') el.style.position = 'relative';
  }

  /** Clear GSAP transform then compensate with relative left/top so the visual box stays put. */
  function prepareForTransformEdit(el) {
    if (!el) return;
    // Freeze every sibling BEFORE this node moves/resizes — otherwise the row
    // reflows and cards "below" vanish or jump the moment we go absolute.
    var inner = activeInner();
    if (inner) freezeFlexGridPeers(el, inner);
    var before = visRect(el);
    clearGsapTransform(el);
    ensureMovable(el);
    var after = visRect(el);
    var s = scaleOf(el);
    var dx = (before.left - after.left) / s;
    var dy = (before.top - after.top) / s;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moveBy([el], dx, dy);
  }

  /** Openditor objects.js moveBy — relative left/top from computed style. */
  function moveBy(list, dx, dy) {
    list.forEach(function (el) {
      var cs = window.getComputedStyle(el);
      if (cs.position === 'static') el.style.position = 'relative';
      var pos = window.getComputedStyle(el).position;
      var left = parseFloat(cs.left) || 0;
      var top = parseFloat(cs.top) || 0;
      el.style.left = (left + dx).toFixed(1) + 'px';
      el.style.top = (top + dy).toFixed(1) + 'px';
      if (pos !== 'relative') {
        if (cs.right !== 'auto') el.style.right = 'auto';
        if (cs.bottom !== 'auto') el.style.bottom = 'auto';
      }
    });
  }

  function isImageEl(el) {
    if (!el) return false;
    var tag = (el.tagName || '').toLowerCase();
    return (
      tag === 'img' ||
      (el.classList && (el.classList.contains('asset-img') || el.classList.contains('emoji')))
    );
  }

  /** Soften theme clamps so width/height writes can stick (OHE has no unlock; we keep light). */
  function unlockBoxSize(el) {
    el.style.maxWidth = 'none';
    el.style.maxHeight = 'none';
    el.style.aspectRatio = 'auto';
  }

  /** Openditor objects.js resizeTo — width/height in CSS px; null skips that axis. */
  function resizeTo(el, w, h, dx, dy) {
    var parent = el.parentElement;
    // Panels/cards sit in .split/.card-row with flex:1 1 0 — width/height writes
    // are ignored until flex is unlocked (OHE only did this for IMG; we need it
    // for boxes too or the right-edge 'e' handle appears dead).
    if (parent) {
      var pd = window.getComputedStyle(parent).display || '';
      if (pd.indexOf('flex') >= 0 || pd.indexOf('grid') >= 0) {
        el.style.flex = '0 0 auto';
        el.style.flexGrow = '0';
        el.style.flexShrink = '0';
        el.style.flexBasis = 'auto';
        el.style.alignSelf = 'flex-start';
        el.style.justifySelf = 'start';
        el.style.minWidth = '0';
        el.style.minHeight = '0';
        el.style.maxWidth = 'none';
        el.style.maxHeight = 'none';
      }
    }
    if (w != null) el.style.width = Math.max(8, w).toFixed(1) + 'px';
    if (h != null) el.style.height = Math.max(8, h).toFixed(1) + 'px';
    if (dx || dy) moveBy([el], dx || 0, dy || 0);
  }

  /** Openditor dupEl / copy — clone HTML for Cmd+C / paste. */
  function cleanCloneHtml(el) {
    if (!el) return '';
    var c = el.cloneNode(true);
    c.removeAttribute('data-apexplain-edit-selected');
    c.removeAttribute('data-apexplain-edit-pinned');
    c.removeAttribute('data-apexplain-edit-frozen');
    c.querySelectorAll('[data-apexplain-edit-selected],[data-apexplain-edit-pinned],[data-apexplain-edit-frozen]')
      .forEach(function (n) {
        n.removeAttribute('data-apexplain-edit-selected');
        n.removeAttribute('data-apexplain-edit-pinned');
        n.removeAttribute('data-apexplain-edit-frozen');
      });
    return c.outerHTML;
  }

  function copyEl() {
    var el = primaryEl();
    if (!el) return;
    EDIT.clip = cleanCloneHtml(el);
  }

  function pasteEl() {
    if (!EDIT.clip) return;
    var inner = activeInner();
    if (!inner) return;
    var box = document.createElement('div');
    box.innerHTML = EDIT.clip;
    var c = box.firstElementChild;
    if (!c) return;
    c.style.left = (parseFloat(c.style.left) || 0) + 24 + 'px';
    c.style.top = (parseFloat(c.style.top) || 0) + 24 + 'px';
    if (!c.style.position) c.style.position = 'absolute';
    op('paste', function () {
      if (window.getComputedStyle(inner).position === 'static') inner.style.position = 'relative';
      inner.appendChild(c);
    }, [inner]);
    setSel([c]);
  }

  function nudgeSel(dx, dy) {
    if (!EDIT.sel.length) return;
    op('move', function () {
      EDIT.sel.forEach(ensureMovable);
      EDIT.sel.forEach(prepareForTransformEdit);
      moveBy(EDIT.sel.slice(), dx, dy);
    }, EDIT.sel.slice());
    emitSelection();
  }

  function markDirty() {
    if (EDIT.dirty) return;
    EDIT.dirty = true;
    post('apexplain-layout-dirty', { sceneId: EDIT.sceneId, dirty: true });
  }

  function clearGsapTransform(el) {
    if (!el) return;
    try {
      if (window.gsap) {
        // Keep opacity — clearing autoAlpha made nodes vanish when the
        // timeline / CSS entrance state no longer forced them visible.
        // Do NOT bake visibility:visible on children: a hidden .scene.clip parent
        // still shows descendants with visibility:visible (CSS punch-through),
        // so Close components leaked into middle-* screens after a switch.
        window.gsap.killTweensOf(el);
        window.gsap.set(el, { clearProps: 'transform,x,y,z,scale,scaleX,scaleY,rotation' });
      }
    } catch (e) {}
    el.style.transform = '';
    el.style.opacity = '1';
    el.style.removeProperty('visibility');
  }

  /**
   * Hide a non-active scene for edit mode. Must clear descendant visibility:
   * CSS lets visibility:visible children paint through a visibility:hidden parent.
   */
  function hideInactiveSceneClip(el) {
    if (!el) return;
    el.style.pointerEvents = 'none';
    el.style.visibility = 'hidden';
    el.style.opacity = '0';
    try {
      if (window.gsap) window.gsap.set(el, { autoAlpha: 0 });
    } catch (e) {}
    el.querySelectorAll('*').forEach(function (n) {
      if (n.style && n.style.visibility) n.style.removeProperty('visibility');
      n.style.pointerEvents = 'none';
    });
  }

  function containingBlockScale(cb) {
    if (!cb) return { zx: 1, zy: 1, rect: null };
    var rect = cb.getBoundingClientRect();
    var zx = cb.offsetWidth ? rect.width / cb.offsetWidth : 1;
    var zy = cb.offsetHeight ? rect.height / cb.offsetHeight : 1;
    if (!Number.isFinite(zx) || zx <= 0) zx = 1;
    if (!Number.isFinite(zy) || zy <= 0) zy = 1;
    return { zx: zx, zy: zy, rect: rect };
  }

  /** Make the active scene fully visible + clickable for layout editing. */
  function revealSceneForEdit(sceneId) {
    if (sceneId) EDIT.sceneId = sceneId;
    var scene = activeScene();
    if (!scene) return null;
    EDIT.sceneId = scene.getAttribute('data-scene-id') || EDIT.sceneId;
    var inner = scene.querySelector('.scene-inner');
    // Hide every other scene first (and scrub punch-through visibility on kids).
    document.querySelectorAll('.scene.clip').forEach(function (el) {
      if (el !== scene) hideInactiveSceneClip(el);
    });
    try {
      if (window.gsap) {
        window.gsap.set(scene, { autoAlpha: 1 });
        if (inner) window.gsap.set(inner, { autoAlpha: 1, y: 0, x: 0 });
        // Opacity only on descendants — never visibility:visible (see hideInactiveSceneClip).
        if (inner) {
          window.gsap.set(inner.querySelectorAll('*'), { opacity: 1 });
        }
      }
    } catch (e) {}
    scene.style.pointerEvents = 'auto';
    scene.style.visibility = 'visible';
    scene.style.opacity = '1';
    if (inner) {
      // Keep compile-time fitZoom when set — dense free-form (e.g. long .tl)
      // overflows the stage if we force zoom:1. Overlay math uses GBR/offsetWidth
      // which already accounts for nested zoom.
      inner.style.pointerEvents = 'auto';
      inner.style.visibility = 'visible';
      inner.style.opacity = '1';
      inner.querySelectorAll('*').forEach(function (n) {
        n.style.pointerEvents = 'auto';
        // Unhide entrance-hidden nodes via opacity only (not visibility).
        if (n.style.visibility === 'hidden') n.style.removeProperty('visibility');
        if (Number(window.getComputedStyle(n).opacity) < 0.05) n.style.opacity = '1';
        // Persisted box layout was authored with GSAP cleared; strip transforms on
        // pinned/moved nodes so reload matches Apply without killing entrances.
        if (hasBoxLayoutStyles(n)) clearGsapTransform(n);
      });
    }
    return inner;
  }

  /**
   * Before one node moves/resizes, freeze every sibling at its current visual box —
   * otherwise the container reflows and objects the user did not touch jump in
   * size/position. Applies to flex, grid AND block containers: any sibling reflow
   * would shift other objects. Also lock the parent size: absolute children no
   * longer contribute to flow height, so an unlocked parent collapses to 0 and
   * clips/hides the selection.
   */
  function freezeFlexGridPeers(el, inner) {
    var parent = el && el.parentElement;
    if (!parent || !inner || !inner.contains(parent)) return;
    if (parent.getAttribute('data-apexplain-edit-frozen') === '1') return;
    parent.setAttribute('data-apexplain-edit-frozen', '1');
    var pcs = window.getComputedStyle(parent);
    if (pcs.position === 'static') parent.style.position = 'relative';
    // Snapshot parent + kids while everyone is still in flow.
    var pw = parent.offsetWidth;
    var ph = parent.offsetHeight;
    var kids = Array.prototype.slice.call(parent.children);
    var parentRect = parent.getBoundingClientRect();
    var snaps = kids.map(function (k) {
      return { el: k, er: k.getBoundingClientRect() };
    });
    if (pw > 0) {
      parent.style.width = pw + 'px';
      parent.style.maxWidth = 'none';
      parent.style.flexShrink = '0';
    }
    if (ph > 0) {
      parent.style.height = ph + 'px';
      parent.style.minHeight = ph + 'px';
      parent.style.maxHeight = 'none';
    }
    // Absolute kids can sit on the padding edge; don't clip if coords are 1px off.
    if (pcs.overflow === 'hidden' || pcs.overflow === 'auto' || pcs.overflow === 'scroll') {
      parent.style.overflow = 'visible';
    }
    // Use the pre-freeze parent rect for every sibling so earlier pins don't shift later ones.
    snaps.forEach(function (s) {
      applyPinAbsolute(s.el, inner, s.er, { cb: parent, cbRect: parentRect });
    });
  }

  function applyPinAbsolute(el, inner, er, opts) {
    if (!el || !inner) return;
    opts = opts || {};
    if (
      !opts.force &&
      el.getAttribute('data-apexplain-edit-pinned') === '1' &&
      el.style.position === 'absolute'
    ) {
      el.style.opacity = '1';
      el.style.visibility = 'visible';
      return;
    }
    if (!er) er = el.getBoundingClientRect();
    // Capture CB before position:absolute changes offsetParent.
    var parent = el.parentElement;
    var cbHint = opts.cb || null;
    if (!cbHint) {
      if (parent && parent.getAttribute('data-apexplain-edit-frozen') === '1') {
        cbHint = parent;
      } else if (parent && parent !== inner && window.getComputedStyle(parent).position !== 'static') {
        cbHint = parent;
      }
    }
    clearGsapTransform(el);
    el.style.position = 'absolute';
    var cb = cbHint || el.offsetParent || inner;
    var scale = containingBlockScale(cb);
    if (opts.cbRect) {
      scale = {
        zx: scale.zx,
        zy: scale.zy,
        rect: opts.cbRect,
      };
    }
    if (!scale.rect) return;
    // Absolute CB is the padding edge; getBoundingClientRect is the border box.
    var csCb = window.getComputedStyle(cb);
    var borderL = parseFloat(csCb.borderLeftWidth) || 0;
    var borderT = parseFloat(csCb.borderTopWidth) || 0;
    var left = Math.round((er.left - scale.rect.left - borderL) / scale.zx);
    var top = Math.round((er.top - scale.rect.top - borderT) / scale.zy);
    var w = Math.round(er.width / scale.zx);
    var h = Math.round(er.height / scale.zy);
    // scrollWidth/Height are layout CSS px (not zoomed). Prefer them so typed
    // lines are not baked into a tiny clipped box (84px font → height 63px).
    var scrollW = el.scrollWidth || 0;
    var scrollH = el.scrollHeight || 0;
    if (scrollW > w) w = scrollW;
    if (scrollH > h) h = scrollH;
    if (w < 1) w = Math.max(8, el.offsetWidth || 0);
    if (h < 1) h = Math.max(8, el.offsetHeight || 0);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    // Lock measured box for everyone (flex stretch / % sizes collapse once absolute).
    if (isImageEl(el)) unlockBoxSize(el);
    if (w > 0) el.style.width = w + 'px';
    if (h > 0) el.style.height = h + 'px';
    el.style.maxWidth = 'none';
    el.style.maxHeight = 'none';
    el.style.flex = '0 0 auto';
    el.style.alignSelf = 'flex-start';
    el.style.boxSizing = 'border-box';
    el.style.overflow = 'visible';
    el.style.opacity = '1';
    el.style.visibility = 'visible';
    el.setAttribute('data-apexplain-edit-pinned', '1');
  }

  /**
   * Convert relative/static boxes that were actually moved/resized into absolute
   * using the live visual rect. Do NOT remasure elements that are already
   * position:absolute — remapping under documentElement.zoom rewrites left/top
   * and causes a visible jump the moment Apply export runs.
   * Do NOT bake every authored width:100% / left:auto child — that detached
   * in-flow text from parent cards and left empty boxes with overflow ghosts.
   */
  function bakeEditedNodesAbsolute() {
    var inner = activeInner();
    if (!inner) return;
    var snaps = [];
    inner.querySelectorAll('*').forEach(function (el) {
      if (el === inner) return;
      if (!needsAbsoluteBake(el)) return;
      clearGsapTransform(el);
      var pos = String(el.style.position || window.getComputedStyle(el).position || '').toLowerCase();
      // Already absolute with an authored box — keep left/top/width/height as dragged.
      if (pos === 'absolute' || pos === 'fixed') {
        el.style.flex = '0 0 auto';
        el.style.alignSelf = el.style.alignSelf || 'flex-start';
        el.style.maxWidth = 'none';
        el.style.maxHeight = 'none';
        el.style.boxSizing = 'border-box';
        return;
      }
      // About to leave flex/grid flow — freeze peers so the rest of the row stays put.
      freezeFlexGridPeers(el, inner);
      var cb = el.parentElement;
      while (cb && cb !== inner && window.getComputedStyle(cb).position === 'static') {
        cb = cb.parentElement;
      }
      if (!cb || !inner.contains(cb)) cb = inner;
      if (cb !== inner && window.getComputedStyle(cb).position === 'static') {
        cb.style.position = 'relative';
      }
      snaps.push({
        el: el,
        er: el.getBoundingClientRect(),
        cb: cb,
        cbRect: cb.getBoundingClientRect(),
      });
    });
    snaps.forEach(function (s) {
      s.el.removeAttribute('data-apexplain-edit-pinned');
      applyPinAbsolute(s.el, inner, s.er, { cb: s.cb, cbRect: s.cbRect, force: true });
    });
  }

  function pinAbsolute(el, inner) {
    if (!el || !inner) return;
    if (el.getAttribute('data-apexplain-edit-pinned') === '1' && el.style.position === 'absolute') {
      el.style.opacity = '1';
      el.style.visibility = 'visible';
      return;
    }
    freezeFlexGridPeers(el, inner);
    // freezeFlexGridPeers may have already pinned el with a pre-measured rect.
    if (el.getAttribute('data-apexplain-edit-pinned') === '1') {
      el.style.opacity = '1';
      el.style.visibility = 'visible';
      return;
    }
    applyPinAbsolute(el, inner, el.getBoundingClientRect());
  }

  function stepSelected(direction) {
    var el = primaryEl();
    if (!el || EDIT.sel.length !== 1) {
      return;
    }
    // Temporarily fix every object (peers AND this node at its current box) so a
    // +/- step changes only this one — nothing else jumps. The font branch drops
    // the fixed height afterwards so the box can still reflow with its type size.
    var inner = activeInner();
    if (inner) freezeFlexGridPeers(el, inner);
    op('size', function () {
      var tag = (el.tagName || '').toLowerCase();
      var isImg = tag === 'img' || el.classList.contains('asset-img') || el.classList.contains('emoji');
      var cs = window.getComputedStyle(el);
      if (isImg) {
        var w = parseFloat(el.style.width);
        if (!Number.isFinite(w) || w <= 0) {
          var inner0 = activeInner();
          var cb0 = el.offsetParent || inner0;
          var scale0 = containingBlockScale(cb0 || el);
          w = el.getBoundingClientRect().width / scale0.zx;
        }
        var nextW = Math.min(1600, Math.max(24, Math.round(w * (1 + 0.1 * direction))));
        ensureMovable(el);
        unlockBoxSize(el);
        // Keep aspect from current visual box; persist height in px (not auto)
        // so theme .emoji/.asset-img fixed height cannot fight Apply layout.
        var rImg = el.getBoundingClientRect();
        var sImg = scaleOf(el);
        var ratio = rImg.width > 0 ? rImg.height / rImg.width : 1;
        var nextH = Math.max(8, Math.round(nextW * ratio));
        resizeTo(el, nextW, nextH, 0, 0);
        el.style.maxWidth = 'none';
        el.style.maxHeight = 'none';
      } else {
        var fs = parseFloat(el.style.fontSize) || parseFloat(cs.fontSize) || 24;
        var nextFs = Math.min(120, Math.max(12, Math.round(fs * (1 + 0.1 * direction) * 10) / 10));
        el.style.fontSize = nextFs + 'px';
        // Height follows the new type size (width stays) so the box grows down
        // instead of clipping — peers above/below stay pinned.
        el.style.removeProperty('height');
      }
    }, [el]);
    emitSelection();
  }

  function setSelectedColor(color, clear) {
    var el = primaryEl();
    if (!el || EDIT.sel.length !== 1) return;
    if (selectionKind(el) === 'image') return;
    op('color', function () {
      if (clear) {
        el.style.removeProperty('color');
      } else {
        var hex = colorToHex(color);
        if (!hex) return;
        el.style.color = hex;
      }
    }, [el]);
    emitSelection();
  }

  function expandInset(map) {
    var raw = map.inset;
    delete map.inset;
    if (!raw) return map;
    var parts = String(raw).trim().split(/\\s+/).filter(Boolean);
    if (!parts.length) return map;
    var t, r, b, l;
    if (parts.length === 1) t = r = b = l = parts[0];
    else if (parts.length === 2) { t = b = parts[0]; r = l = parts[1]; }
    else if (parts.length === 3) { t = parts[0]; r = l = parts[1]; b = parts[2]; }
    else { t = parts[0]; r = parts[1]; b = parts[2]; l = parts[3]; }
    if (!map.top) map.top = t;
    if (!map.right) map.right = r;
    if (!map.bottom) map.bottom = b;
    if (!map.left) map.left = l;
    return map;
  }

  function persistableStyle(styleText) {
    var keep = {
      position: 1, left: 1, top: 1, right: 1, bottom: 1,
      width: 1, height: 1, 'max-width': 1, 'min-width': 1,
      'font-size': 1, color: 1, 'background-color': 1, 'z-index': 1,
      'text-align': 1, 'object-fit': 1, 'aspect-ratio': 1, 'box-sizing': 1,
      'max-height': 1, 'min-height': 1, overflow: 1,
      margin: 1, 'margin-top': 1, 'margin-right': 1, 'margin-bottom': 1, 'margin-left': 1,
      flex: 1, 'flex-grow': 1, 'flex-shrink': 1, 'flex-basis': 1,
      'align-self': 1, 'justify-self': 1,
    };
    var map = {};
    String(styleText || '').split(';').forEach(function (part) {
      var i = part.indexOf(':');
      if (i < 0) return;
      var k = part.slice(0, i).trim().toLowerCase();
      var v = part.slice(i + 1).trim();
      if ((keep[k] || k === 'inset') && v) map[k] = v;
    });
    expandInset(map);
    // Real edit only — drop bare position:relative from select-without-move.
    var layoutTouched =
      map.left || map.top || map.width || map.height || map['font-size'] ||
      map.color || map['background-color'];
    if (!layoutTouched) return '';
    if (map.left || map.top) {
      var pos = String(map.position || '').toLowerCase();
      if (pos !== 'fixed' && pos !== 'sticky') map.position = 'absolute';
    }
    if (!map.flex && map['flex-grow'] == null) map.flex = '0 0 auto';
    map['align-self'] = map['align-self'] || 'flex-start';
    if (!map['max-width']) map['max-width'] = 'none';
    if (!map['max-height']) map['max-height'] = 'none';
    var out = [];
    Object.keys(map).forEach(function (k) {
      if (!keep[k]) return;
      out.push(k + ': ' + map[k]);
    });
    return out.join('; ');
  }

  /** True for non-auto inset values written by a drag (not authored left:auto). */
  function meaningfulInset(v) {
    v = String(v || '').trim().toLowerCase();
    return !!v && v !== 'auto' && v !== 'initial' && v !== 'inherit' && v !== 'unset';
  }

  /** True for explicit px sizes from resize (ignores width:100% / height:auto). */
  function isPixelLength(v) {
    return /^\\d+(\\.\\d+)?px$/i.test(String(v || '').trim());
  }

  /**
   * Box layout that was actually moved/resized — used to clear GSAP on reload.
   * Authored left:auto / width:100% / height:auto must NOT match (those are
   * structural free-form defaults, not editor offsets).
   */
  function hasBoxLayoutStyles(el) {
    if (!el || !el.style) return false;
    var st = el.style;
    return (
      meaningfulInset(st.left) ||
      meaningfulInset(st.top) ||
      isPixelLength(st.width) ||
      isPixelLength(st.height)
    );
  }

  /** Pin/moved/resized nodes that should bake to absolute on Apply / drag-end. */
  function needsAbsoluteBake(el) {
    if (!el) return false;
    if (el.getAttribute('data-apexplain-edit-pinned') === '1') return true;
    return hasBoxLayoutStyles(el);
  }

  /**
   * Export size/position(/color) inline styles on the existing tree.
   * Bake moved/resized boxes to absolute px first so Apply → reload keeps the
   * on-screen layout (flex/GSAP relative offsets jump). Structure stays intact;
   * server merge still copies only style params onto the free-form HTML.
   */
  function exportSceneHtml() {
    var inner = activeInner();
    if (!inner) {
      post('apexplain-export-html', { sceneId: EDIT.sceneId, html: '', ok: false });
      return;
    }
    bakeEditedNodesAbsolute();
    var clone = inner.cloneNode(true);
    clone.querySelectorAll('[data-apexplain-edit-selected]').forEach(function (n) {
      n.removeAttribute('data-apexplain-edit-selected');
    });
    clone.querySelectorAll('[data-apexplain-edit-pinned]').forEach(function (n) {
      n.removeAttribute('data-apexplain-edit-pinned');
    });
    clone.querySelectorAll('[data-apexplain-edit-frozen]').forEach(function (n) {
      n.removeAttribute('data-apexplain-edit-frozen');
    });
    clone.querySelectorAll('[style]').forEach(function (n) {
      var kept = persistableStyle(n.getAttribute('style'));
      if (kept) n.setAttribute('style', kept);
      else n.removeAttribute('style');
    });
    clone.querySelectorAll('[class]').forEach(function (n) {
      var cls = String(n.getAttribute('class') || '')
        .split(/\\s+/)
        .filter(function (c) { return c && c.indexOf('apexplain-edit') !== 0; })
        .join(' ');
      if (cls) n.setAttribute('class', cls);
      else n.removeAttribute('class');
    });
    post('apexplain-export-html', {
      sceneId: EDIT.sceneId,
      html: clone.innerHTML.trim(),
      ok: true,
      dirty: EDIT.dirty,
    });
  }

  function setEditMode(on, sceneId) {
    EDIT.on = on !== false;
    if (sceneId) EDIT.sceneId = sceneId;
    document.documentElement.classList.toggle('apexplain-layout-edit', EDIT.on);
    document.querySelectorAll('.scene-inner').forEach(function (n) {
      n.classList.toggle('is-editing', false);
    });
    if (EDIT.on) {
      var inner = revealSceneForEdit(EDIT.sceneId);
      if (inner) inner.classList.add('is-editing');
      emitSelection();
    } else {
      clearSelection();
      EDIT.drag = null;
      EDIT.resize = null;
    }
  }

  /**
   * Openditor overlay.js resize start — sizes in CSS px = visRect / scaleOf.
   * Coordinates (x/y) are iframe-viewport px from the parent overlay (same space
   * as overlayRect / toCanvas). Delta → CSS px via k = scaleOf * stageFactor.
   */
  function startResizeFromParent(corner, x, y) {
    var el = primaryEl();
    var inner = activeInner();
    if (!el || EDIT.sel.length !== 1 || !inner) return;
    // Temporarily fix every other object before this box is unlocked/moved:
    // resizing one object must not reflow or shift any sibling.
    freezeFlexGridPeers(el, inner);
    ensureMovable(el);
    unlockBoxSize(el);
    var r = visRect(el);
    var s = scaleOf(el);
    var sf = stageFactor();
    EDIT.resize = {
      n: corner || 'se',
      el: el,
      x: x,
      y: y,
      w: r.width / s,
      h: r.height / s,
      s: s,
      k: s * sf,
      ratio: r.width / r.height || 1,
      lx: 0,
      ly: 0,
      l: r.left,
      t: r.top,
      began: false,
    };
  }

  /**
   * Openditor overlay.js resize move — handles nw/ne/sw/se/e only.
   * Image corners keep aspect; 'e' changes width only (height null).
   * Top-left re-anchor for se/e (edges without n/w).
   */
  function moveResizeFromParent(x, y) {
    var rz = EDIT.resize;
    if (!rz || !rz.el) return;
    if (!rz.began) {
      rz.began = true;
      begin();
      prepareForTransformEdit(rz.el);
      unlockBoxSize(rz.el);
      var r0 = visRect(rz.el);
      var s0 = scaleOf(rz.el);
      var sf0 = stageFactor();
      rz.s = s0;
      rz.k = s0 * sf0;
      rz.w = r0.width / s0;
      rz.h = r0.height / s0;
      rz.ratio = r0.width / r0.height || 1;
      rz.l = r0.left;
      rz.t = r0.top;
      rz.x = x;
      rz.y = y;
      rz.lx = 0;
      rz.ly = 0;
    }
    var dx = (x - rz.x) / rz.k;
    var dy = (y - rz.y) / rz.k;
    var w = rz.w;
    var h = rz.h;
    var mx = 0;
    var my = 0;
    if (rz.n.indexOf('e') >= 0) w = rz.w + dx;
    if (rz.n.indexOf('w') >= 0) {
      w = rz.w - dx;
      mx = dx;
    }
    if (rz.n.indexOf('s') >= 0) h = rz.h + dy;
    if (rz.n.indexOf('n') >= 0) {
      h = rz.h - dy;
      my = dy;
    }
    // OHE: image corners lock aspect ratio.
    if (rz.el.tagName === 'IMG' && rz.n.length === 2) {
      h = w / rz.ratio;
      if (rz.n.indexOf('n') >= 0) my = rz.h - h;
    }
    var nextW = Math.max(8, w);
    var nextH = rz.n === 'e' ? null : Math.max(8, h);
    resizeTo(rz.el, nextW, nextH, mx - rz.lx, my - rz.ly);
    rz.lx = mx;
    rz.ly = my;
    // OHE: keep visual top-left stable when growing from e/se (no n/w in handle).
    if (!/[nw]/.test(rz.n)) {
      var q = visRect(rz.el);
      var ax = (rz.l - q.left) / rz.s;
      var ay = (rz.t - q.top) / rz.s;
      if (Math.abs(ax) > 0.5 || Math.abs(ay) > 0.5) moveBy([rz.el], ax, ay);
    }
    markDirty();
    emitSelection();
  }

  function endResizeFromParent() {
    var rz = EDIT.resize;
    if (rz && rz.began) end('resize', [rz.el]);
    EDIT.resize = null;
    emitSelection();
  }

  /**
   * Openditor input.js pointerdown — pick / under / empty marquee / group grab /
   * shift-toggle / layer-cycle prep. Drag scale = scaleOf * stageFactor (same as resize k).
   */
  function onPointerDown(ev) {
    if (!EDIT.on) return;
    if (EDIT.resize) return;

    // Stay on the active edit scene. Ghost hits from another scene (Close kids with
    // leftover pointer-events/visibility) must not switch EDIT.sceneId or reveal Close.
    var inner = activeInner();
    if (!inner) return;
    var fromInner = innerFromTarget(ev.target);
    if (fromInner && fromInner !== inner) {
      // Press landed on an inactive scene leftover — ignore / treat as empty stage.
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }

    var scene = inner.closest('.scene');
    if (scene) {
      EDIT.sceneId = scene.getAttribute('data-scene-id') || EDIT.sceneId;
      revealSceneForEdit(EDIT.sceneId);
      document.querySelectorAll('.scene-inner').forEach(function (n) {
        n.classList.toggle('is-editing', n === inner);
      });
    }

    if (EDIT.marq) {
      EDIT.marq = null;
      postMarquee(null);
    }

    var t = under(ev.clientX, ev.clientY, inner) || pick(ev.target, inner);
    var low =
      EDIT.sel.length === 1 &&
      EDIT.cycled === EDIT.sel[0] &&
      layersAt(ev.clientX, ev.clientY, inner).indexOf(EDIT.sel[0]) >= 0
        ? EDIT.sel[0]
        : null;
    if (low) t = low;

    var own = t && EDIT.sel.find(function (s) { return s === t || s.contains(t); });
    if (ev.shiftKey && own) {
      ev.preventDefault();
      ev.stopPropagation();
      setSel(EDIT.sel.filter(function (x) { return x !== own; }));
      EDIT.cycled = null;
      EDIT.press = null;
      return;
    }

    var empty = !t || (!low && emptyAt(ev.clientX, ev.clientY, inner));
    var grab =
      !ev.shiftKey &&
      (own ||
        (empty &&
          EDIT.sel.find(function (s) {
            var r = visRect(s);
            return (
              ev.clientX >= r.left &&
              ev.clientX <= r.right &&
              ev.clientY >= r.top &&
              ev.clientY <= r.bottom
            );
          })));

    if (grab) {
      ev.preventDefault();
      ev.stopPropagation();
      EDIT.press = {
        x: ev.clientX,
        y: ev.clientY,
        again: EDIT.sel.length === 1 && EDIT.sel[0] === t,
        grab: grab,
        t: own ? t : null,
        inner: inner,
      };
      var sGrab = scaleOf(grab);
      EDIT.drag = {
        el: grab,
        els: EDIT.sel.slice(),
        px: ev.clientX,
        py: ev.clientY,
        ax: 0,
        ay: 0,
        lastX: 0,
        lastY: 0,
        s: sGrab * stageFactor(),
        moved: false,
      };
      try { grab.setPointerCapture(ev.pointerId); } catch (e) {}
      return;
    }

    // Empty stage → marquee (OHE). Plain click clears; Shift keeps base selection.
    if (!t || (!low && emptyAt(ev.clientX, ev.clientY, inner))) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!ev.shiftKey) clearSelection();
      EDIT.cycled = null;
      EDIT.press = null;
      EDIT.marq = {
        x: ev.clientX,
        y: ev.clientY,
        base: ev.shiftKey ? EDIT.sel.slice() : [],
        moved: false,
        id: ev.pointerId,
        inner: inner,
      };
      try { document.documentElement.setPointerCapture(ev.pointerId); } catch (e) {}
      return;
    }

    ev.preventDefault();
    ev.stopPropagation();
    if (ev.shiftKey) {
      setSel(
        EDIT.sel.indexOf(t) >= 0
          ? EDIT.sel.filter(function (x) { return x !== t; })
          : EDIT.sel.concat([t]),
      );
      EDIT.cycled = null;
      EDIT.press = null;
      return;
    }

    EDIT.press = {
      x: ev.clientX,
      y: ev.clientY,
      again: EDIT.sel.length === 1 && EDIT.sel[0] === t,
      grab: null,
      t: t,
      inner: inner,
    };
    if (EDIT.sel.indexOf(t) < 0) {
      setSelection(t);
      EDIT.cycled = null;
    }
    EDIT.sel.forEach(ensureMovable);
    var s = scaleOf(t);
    EDIT.drag = {
      el: t,
      els: EDIT.sel.slice(),
      px: ev.clientX,
      py: ev.clientY,
      ax: 0,
      ay: 0,
      lastX: 0,
      lastY: 0,
      s: s * stageFactor(),
      moved: false,
    };
    try { t.setPointerCapture(ev.pointerId); } catch (e) {}
  }

  function onPointerMove(ev) {
    if (!EDIT.on) return;

    if (EDIT.marq && !ev.buttons) {
      EDIT.marq = null;
      postMarquee(null);
      emitSelection();
    }
    if (EDIT.marq) {
      if (
        !EDIT.marq.moved &&
        Math.abs(ev.clientX - EDIT.marq.x) + Math.abs(ev.clientY - EDIT.marq.y) < 4
      ) {
        return;
      }
      EDIT.marq.moved = true;
      var box = boxOf(EDIT.marq.x, EDIT.marq.y, ev.clientX, ev.clientY);
      EDIT.marq.box = box;
      postMarquee(box);
      return;
    }

    if (!EDIT.drag) return;
    var d = EDIT.drag;
    if (!d.moved && Math.abs(ev.clientX - d.px) + Math.abs(ev.clientY - d.py) < 4) return;
    if (!d.moved) {
      d.moved = true;
      begin();
      (d.els || []).forEach(prepareForTransformEdit);
      d.px = ev.clientX;
      d.py = ev.clientY;
      d.ax = 0;
      d.ay = 0;
      d.lastX = 0;
      d.lastY = 0;
      // Recompute scale after GSAP clear (layout may change slightly).
      d.s = scaleOf(d.el || (d.els && d.els[0]) || document.body) * stageFactor();
    }
    // OHE: Ctrl/Cmd/Alt → fine 0.2×; Shift → lock to dominant axis.
    var fine = ev.ctrlKey || ev.metaKey || ev.altKey ? 0.2 : 1;
    d.ax += ((ev.clientX - d.px) / d.s) * fine;
    d.ay += ((ev.clientY - d.py) / d.s) * fine;
    d.px = ev.clientX;
    d.py = ev.clientY;
    var dx = d.ax;
    var dy = d.ay;
    if (ev.shiftKey) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    moveBy(d.els || [], dx - d.lastX, dy - d.lastY);
    d.lastX = dx;
    d.lastY = dy;
    markDirty();
    emitSelection();
  }

  function onPointerUp(ev) {
    if (!EDIT.on) return;

    if (EDIT.marq) {
      var m = EDIT.marq;
      var r = m.box;
      EDIT.marq = null;
      postMarquee(null);
      try {
        document.documentElement.releasePointerCapture(m.id);
      } catch (e) {}
      if (m.moved && r) {
        var got = inBox(r, m.inner).filter(function (x) {
          return m.base.indexOf(x) < 0;
        });
        setSel(m.base.concat(got));
      } else {
        emitSelection();
      }
      EDIT.press = null;
      return;
    }

    if (!EDIT.drag && !EDIT.press) return;
    var moved = EDIT.drag && EDIT.drag.moved;
    try {
      if (EDIT.drag && EDIT.drag.el && EDIT.drag.el.releasePointerCapture) {
        EDIT.drag.el.releasePointerCapture(ev.pointerId);
      }
    } catch (e) {}
    if (moved) {
      end('move', (EDIT.drag && EDIT.drag.els) || []);
      // Snap visual box → absolute left/top/width/height immediately so Apply
      // cannot round-trip relative offsets under flex/GSAP.
      bakeEditedNodesAbsolute();
    }
    EDIT.drag = null;

    // OHE: re-click without move → cycle layer under point / narrow multi → one.
    var now = ev.timeStamp || Date.now();
    var quick = now - EDIT.lastUp < 400;
    EDIT.lastUp = now;
    var press = EDIT.press;
    EDIT.press = null;
    if (!press || moved) {
      emitSelection();
      return;
    }
    var inner = press.inner || activeInner();
    if (press.grab && EDIT.sel.indexOf(press.grab) >= 0) {
      var narrow =
        EDIT.sel.length > 1
          ? press.grab
          : press.t && press.t !== press.grab && press.grab.contains(press.t)
            ? press.t
            : null;
      if (narrow) {
        setSel([narrow]);
        EDIT.cycled = null;
        return;
      }
    }
    if (press.again && !quick && EDIT.sel.length === 1) {
      var list = layersAt(press.x, press.y, inner);
      var i = list.indexOf(EDIT.sel[0]);
      if (list.length > 1 && i >= 0) {
        var next = list[(i + 1) % list.length];
        setSel([next]);
        EDIT.cycled = next;
        return;
      }
    }
    emitSelection();
  }

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);

  document.addEventListener('keydown', function (e) {
    if (!EDIT.on) return;
    if (e.isComposing) return;
    var mod = e.metaKey || e.ctrlKey;
    if (mod && e.code === 'KeyZ') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.code === 'KeyY') {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && e.code === 'KeyC') {
      copyEl();
      return;
    }
    if (mod && e.code === 'KeyV') {
      e.preventDefault();
      pasteEl();
      return;
    }
    if (mod && e.code === 'KeyD') {
      e.preventDefault();
      dupEl();
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      clearSelection();
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (EDIT.sel.length) {
        e.preventDefault();
        removeSel();
      }
      return;
    }
    var arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
    if (arrow && EDIT.sel.length) {
      e.preventDefault();
      var k = e.shiftKey ? 10 : 1;
      nudgeSel(arrow[0] * k, arrow[1] * k);
    }
  }, true);

  window.addEventListener('message', function (ev) {
    var data = ev && ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'apexplain-edit-mode') {
      setEditMode(data.on !== false, data.sceneId || EDIT.sceneId);
      return;
    }
    if (data.type === 'apexplain-scene') {
      if (data.sceneId) EDIT.sceneId = data.sceneId;
      clearHistory();
      // Restore cached HTML immediately (before reveal) so the first paint is not
      // the stale compile — that flash looked like a jump on switch-back.
      if (typeof data.html === 'string' && data.html) {
        var sceneEl = sceneById(EDIT.sceneId);
        var injectInner = sceneEl && sceneEl.querySelector('.scene-inner');
        if (injectInner) {
          injectInner.innerHTML = data.html;
          EDIT.dirty = !data.saved;
          post('apexplain-layout-dirty', {
            sceneId: EDIT.sceneId,
            dirty: EDIT.dirty,
          });
        }
      }
      // After seek lands, force content clickable and clear GSAP on baked boxes.
      setTimeout(function () {
        clearSelection();
        setEditMode(true, EDIT.sceneId || data.sceneId);
        var live = activeInner();
        if (live) {
          live.querySelectorAll('*').forEach(function (n) {
            if (hasBoxLayoutStyles(n)) clearGsapTransform(n);
          });
        }
      }, 60);
      return;
    }
    if (data.type === 'apexplain-size-step') {
      stepSelected(Number(data.direction) < 0 ? -1 : 1);
      return;
    }
    if (data.type === 'apexplain-set-color') {
      setSelectedColor(data.color, !!data.clear);
      return;
    }
    if (data.type === 'apexplain-align') {
      alignMany(String(data.how || ''));
      return;
    }
    if (data.type === 'apexplain-text-align') {
      textAlign(String(data.how || 'left'));
      return;
    }
    if (data.type === 'apexplain-arrange') {
      zOrder(!!data.front);
      return;
    }
    if (data.type === 'apexplain-duplicate') {
      dupEl();
      return;
    }
    if (data.type === 'apexplain-copy') {
      copyEl();
      return;
    }
    if (data.type === 'apexplain-paste') {
      pasteEl();
      return;
    }
    if (data.type === 'apexplain-nudge') {
      nudgeSel(Number(data.dx) || 0, Number(data.dy) || 0);
      return;
    }
    if (data.type === 'apexplain-clear-sel') {
      clearSelection();
      return;
    }
    if (data.type === 'apexplain-delete') {
      removeSel();
      return;
    }
    if (data.type === 'apexplain-undo') {
      undo();
      return;
    }
    if (data.type === 'apexplain-redo') {
      redo();
      return;
    }
    // Parent overlay resize (Openditor) — x/y are iframe-viewport coordinates.
    if (data.type === 'apexplain-resize-start') {
      startResizeFromParent(data.corner, Number(data.x) || 0, Number(data.y) || 0);
      return;
    }
    if (data.type === 'apexplain-resize-move') {
      moveResizeFromParent(Number(data.x) || 0, Number(data.y) || 0);
      return;
    }
    if (data.type === 'apexplain-resize-end') {
      endResizeFromParent();
      return;
    }
    if (data.type === 'apexplain-sync-selection') {
      emitSelection();
      return;
    }
    if (data.type === 'apexplain-export-html') {
      exportSceneHtml();
      return;
    }
    if (data.type === 'apexplain-clear-dirty') {
      EDIT.dirty = false;
      post('apexplain-layout-dirty', { sceneId: EDIT.sceneId, dirty: false });
    }
  });

  var style = document.createElement('style');
  style.setAttribute('data-apexplain-edit', '1');
  style.textContent =
    /* Inactive scenes: hide + block hits on the clip AND every descendant.
       Inline visibility/pointer-events:auto on kids otherwise punches through
       (Close components appearing when clicking middle-* controls). */
    'html.apexplain-layout-edit .scene.clip:not(:has(.scene-inner.is-editing)),' +
    'html.apexplain-layout-edit .scene.clip:not(:has(.scene-inner.is-editing)) * {' +
    'visibility: hidden !important; pointer-events: none !important; }' +
    'html.apexplain-layout-edit .scene.clip:not(:has(.scene-inner.is-editing)) {' +
    'opacity: 0 !important; }' +
    'html.apexplain-layout-edit .scene.clip:has(.scene-inner.is-editing) {' +
    'visibility: visible !important; opacity: 1 !important; pointer-events: auto !important; }' +
    'html.apexplain-layout-edit .scene-inner.is-editing,' +
    'html.apexplain-layout-edit .scene-inner.is-editing * {' +
    'pointer-events: auto !important; cursor: grab; }' +
    'html.apexplain-layout-edit .scene-inner.is-editing,' +
    'html.apexplain-layout-edit .scene-inner.is-editing * {' +
    'visibility: visible !important; }' +
    'html.apexplain-layout-edit [data-apexplain-edit-selected] { cursor: grabbing !important; }' +
    // Keep overflow visible while editing: .scene/.split/.panel overflow:hidden was
    // clipping moved panels so GBR (selection) stayed tall while the cream paint +
    // top children (big-num) disappeared — looked like a cream layer covering text.
    'html.apexplain-layout-edit .scene.clip:has(.scene-inner.is-editing), ' +
    'html.apexplain-layout-edit .scene-inner.is-editing, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .split, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .split > *, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .panel, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .card, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .flow-row, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing .card-row { ' +
    'overflow: visible !important; }' +
    'html.apexplain-layout-edit .scene-inner.is-editing { position: relative; justify-content: flex-start; }';
  document.head.appendChild(style);

  // Do NOT auto-enable edit mode / reveal all nodes — that kills GSAP entrance
  // emerges when this script is present. Parent posts apexplain-edit-mode.
  ensureMo();
  setTimeout(function () {
    post('apexplain-edit-ready', { ok: true });
    postHistory();
  }, 0);
})();
`;
}
