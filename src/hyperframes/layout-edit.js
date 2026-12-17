/**
 * Interactive free-form layout edit helpers + iframe runtime script.
 * Persist position/size/color via CSS left/top/font-size/width/color (not GSAP transforms).
 */

export const LAYOUT_SIZE_STEP = 0.1;
export const LAYOUT_FONT_MIN = 12;
export const LAYOUT_FONT_MAX = 120;
export const LAYOUT_WIDTH_MIN = 24;
export const LAYOUT_WIDTH_MAX = 1600;

const PERSIST_STYLE_KEYS = new Set([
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
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
]);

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
 * Parse inline style into a map; keep only persistable layout keys.
 * @param {string} style
 * @returns {Record<string, string>}
 */
export function filterPersistableStyle(style) {
  const out = {};
  const raw = String(style || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (!key || !val) continue;
    if (!PERSIST_STYLE_KEYS.has(key)) continue;
    out[key] = val;
  }
  return out;
}

/** Serialize a style map back to an attribute value. */
export function serializeStyleMap(map) {
  return Object.entries(map || {})
    .filter(([, v]) => v != null && String(v).trim())
    .map(([k, v]) => `${k}: ${String(v).trim()}`)
    .join('; ');
}

/**
 * Strip editor chrome attrs and non-persistable inline styles from HTML string.
 * Safe for Node (regex) — iframe uses DOM path at runtime.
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
    const kept = serializeStyleMap(filterPersistableStyle(style));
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
    on: true,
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

  function pickEditable(target, inner) {
    if (!inner) return null;
    var el = target && target.nodeType === 3 ? target.parentElement : target;
    if (!el || !inner.contains(el) || el === inner) return null;
    if (el.closest && el.closest('#chrome, #captions, .stars, .caption-pill')) return null;

    var cur = el;
    var fallback = null;
    while (cur && cur !== inner) {
      if (cur.nodeType === 1) {
        var tag = cur.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style') return null;
        if (
          tag === 'img' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'p' ||
          (cur.classList && (
            cur.classList.contains('headline') || cur.classList.contains('sub') ||
            cur.classList.contains('kicker') || cur.classList.contains('big-num') ||
            cur.classList.contains('card') || cur.classList.contains('chip') ||
            cur.classList.contains('badge') || cur.classList.contains('quote-text') ||
            cur.classList.contains('asset-img') || cur.classList.contains('emoji') ||
            cur.classList.contains('panel') || cur.classList.contains('callout') ||
            cur.classList.contains('step-item') || cur.classList.contains('flow-node') ||
            cur.classList.contains('bar-row') || cur.classList.contains('tl-item') ||
            cur.classList.contains('split-col') || cur.classList.contains('value') ||
            cur.classList.contains('stat-value')
          ))
        ) {
          return cur;
        }
        if (tag === 'div' || tag === 'span') fallback = fallback || cur;
      }
      cur = cur.parentElement;
    }
    cur = el;
    while (cur && cur.parentElement && cur.parentElement !== inner) cur = cur.parentElement;
    if (cur && cur.parentElement === inner) return cur;
    return fallback;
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
    var before = visRect(el);
    clearGsapTransform(el);
    ensureMovable(el);
    var after = visRect(el);
    var s = scaleOf(el);
    var dx = (before.left - after.left) / s;
    var dy = (before.top - after.top) / s;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moveBy([el], dx, dy);
  }

  function moveBy(list, dx, dy) {
    list.forEach(function (el) {
      var cs = window.getComputedStyle(el);
      if (cs.position === 'static') el.style.position = 'relative';
      var pos = window.getComputedStyle(el).position;
      var left = parseFloat(el.style.left);
      if (!Number.isFinite(left)) left = parseFloat(cs.left) || 0;
      var top = parseFloat(el.style.top);
      if (!Number.isFinite(top)) top = parseFloat(cs.top) || 0;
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

  /** Drop theme max-height/max-width/aspect so mid-edge resize can change one axis. */
  function unlockBoxSize(el) {
    el.style.maxWidth = 'none';
    el.style.maxHeight = 'none';
    el.style.minWidth = '0';
    el.style.minHeight = '0';
    el.style.aspectRatio = 'auto';
    if (isImageEl(el)) {
      el.style.objectFit = 'fill';
      el.style.objectPosition = 'center';
    }
  }

  /** Openditor resizeTo — set width/height in CSS px, optional move. */
  function resizeTo(el, w, h, dx, dy) {
    unlockBoxSize(el);
    var parent = el.parentElement;
    if (isImageEl(el) && parent) {
      var pd = window.getComputedStyle(parent).display || '';
      if (pd.indexOf('flex') >= 0 || pd.indexOf('grid') >= 0) {
        el.style.flex = '0 0 auto';
        el.style.alignSelf = 'flex-start';
        el.style.justifySelf = 'start';
        el.style.minHeight = '0';
        el.style.maxHeight = 'none';
      }
    }
    if (w != null) el.style.width = Math.max(8, w).toFixed(1) + 'px';
    if (h != null) el.style.height = Math.max(8, h).toFixed(1) + 'px';
    if (dx || dy) moveBy([el], dx || 0, dy || 0);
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
        // Keep opacity/visibility — clearing autoAlpha made nodes vanish when the
        // timeline / CSS entrance state no longer forced them visible.
        window.gsap.killTweensOf(el);
        window.gsap.set(el, { clearProps: 'transform,x,y,z,scale,scaleX,scaleY,rotation' });
      }
    } catch (e) {}
    el.style.transform = '';
    el.style.opacity = '1';
    el.style.visibility = 'visible';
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
    try {
      if (window.gsap) {
        window.gsap.set(scene, { autoAlpha: 1 });
        if (inner) window.gsap.set(inner, { autoAlpha: 1, y: 0, x: 0 });
        if (inner) {
          window.gsap.set(inner.querySelectorAll('*'), {
            autoAlpha: 1,
            opacity: 1,
            visibility: 'visible',
          });
        }
      }
    } catch (e) {}
    document.querySelectorAll('.scene.clip').forEach(function (el) {
      if (el === scene) {
        el.style.pointerEvents = 'auto';
        el.style.visibility = 'visible';
        el.style.opacity = '1';
      } else {
        el.style.pointerEvents = 'none';
      }
    });
    if (inner) {
      // Openditor: single zoom layer on html — clear compile-time scene-inner zoom.
      if (inner.style.zoom && inner.style.zoom !== '1') inner.style.zoom = '1';
      inner.style.pointerEvents = 'auto';
      inner.style.visibility = 'visible';
      inner.style.opacity = '1';
      inner.querySelectorAll('*').forEach(function (n) {
        n.style.pointerEvents = 'auto';
        if (window.getComputedStyle(n).visibility === 'hidden') n.style.visibility = 'visible';
        if (Number(window.getComputedStyle(n).opacity) < 0.05) n.style.opacity = '1';
      });
    }
    return inner;
  }

  /**
   * Before taking one flex/grid child out of flow, freeze every sibling at its
   * current visual box — otherwise selecting one card makes the row reflow/resize.
   * Also lock the parent size: absolute children no longer contribute to flex height,
   * so an unlocked parent collapses to 0 and clips/hides the selection.
   */
  function freezeFlexGridPeers(el, inner) {
    var parent = el && el.parentElement;
    if (!parent || !inner || !inner.contains(parent)) return;
    if (parent.getAttribute('data-apexplain-edit-frozen') === '1') return;
    var disp = window.getComputedStyle(parent).display || '';
    if (disp.indexOf('flex') < 0 && disp.indexOf('grid') < 0) return;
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
    if (el.getAttribute('data-apexplain-edit-pinned') === '1' && el.style.position === 'absolute') {
      el.style.opacity = '1';
      el.style.visibility = 'visible';
      return;
    }
    if (!er) er = el.getBoundingClientRect();
    opts = opts || {};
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
    if (w < 1) w = Math.max(8, el.offsetWidth || 0);
    if (h < 1) h = Math.max(8, el.offsetHeight || 0);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    // Lock measured box for everyone (flex stretch / % sizes collapse once absolute).
    if (isImageEl(el)) unlockBoxSize(el);
    if (w > 0) el.style.width = w + 'px';
    if (h > 0) el.style.height = h + 'px';
    el.style.maxWidth = 'none';
    el.style.boxSizing = 'border-box';
    el.style.opacity = '1';
    el.style.visibility = 'visible';
    el.setAttribute('data-apexplain-edit-pinned', '1');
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
        resizeTo(el, nextW, null, 0, 0);
        el.style.height = 'auto';
        el.style.maxWidth = 'none';
      } else {
        var fs = parseFloat(el.style.fontSize) || parseFloat(cs.fontSize) || 24;
        var nextFs = Math.min(120, Math.max(12, Math.round(fs * (1 + 0.1 * direction) * 10) / 10));
        el.style.fontSize = nextFs + 'px';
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

  function persistableStyle(styleText) {
    var keep = {
      position: 1, left: 1, top: 1, right: 1, bottom: 1,
      width: 1, height: 1, 'max-width': 1, 'min-width': 1,
      'font-size': 1, color: 1, 'background-color': 1, 'z-index': 1,
      'text-align': 1, 'object-fit': 1, 'aspect-ratio': 1, 'box-sizing': 1,
      'max-height': 1, 'min-height': 1,
      margin: 1, 'margin-top': 1, 'margin-right': 1, 'margin-bottom': 1, 'margin-left': 1,
    };
    var out = [];
    String(styleText || '').split(';').forEach(function (part) {
      var i = part.indexOf(':');
      if (i < 0) return;
      var k = part.slice(0, i).trim().toLowerCase();
      var v = part.slice(i + 1).trim();
      if (keep[k] && v) out.push(k + ': ' + v);
    });
    return out.join('; ');
  }

  function exportSceneHtml() {
    var inner = activeInner();
    if (!inner) {
      post('apexplain-export-html', { sceneId: EDIT.sceneId, html: '', ok: false });
      return;
    }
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
   * Coordinates (x/y) are iframe-viewport px from the parent overlay.
   * No absolute pin (OHE keeps flow; relative left/top only when moving).
   */
  function startResizeFromParent(corner, x, y) {
    var el = primaryEl();
    var inner = activeInner();
    if (!el || EDIT.sel.length !== 1 || !inner) return;
    ensureMovable(el);
    unlockBoxSize(el);
    // Re-measure after unlocking max-height/max-width so n/s/e/w use true box size.
    var r = visRect(el);
    var s = scaleOf(el);
    var pz = pageZoom();
    // Parent overlay sends iframe-viewport (visual) x/y; convert to layout CSS px.
    EDIT.resize = {
      n: corner || 'se',
      el: el,
      x: x / pz,
      y: y / pz,
      w: r.width / s,
      h: r.height / s,
      s: s,
      k: s,
      lx: 0,
      ly: 0,
      l: r.left,
      t: r.top,
      began: false,
    };
  }

  /** Openditor overlay.js resize move + top-left re-anchor for se/e/s. No aspect lock. */
  function moveResizeFromParent(x, y) {
    var rz = EDIT.resize;
    if (!rz || !rz.el) return;
    if (!rz.began) {
      rz.began = true;
      begin();
      prepareForTransformEdit(rz.el);
      unlockBoxSize(rz.el);
      var r0 = visRect(rz.el);
      rz.w = r0.width / rz.s;
      rz.h = r0.height / rz.s;
      rz.l = r0.left;
      rz.t = r0.top;
      rz.x = x / pageZoom();
      rz.y = y / pageZoom();
      rz.lx = 0;
      rz.ly = 0;
    }
    var pz = pageZoom();
    var dx = (x / pz - rz.x) / rz.k;
    var dy = (y / pz - rz.y) / rz.k;
    var edge = rz.n || 'se';
    var w = rz.w;
    var h = rz.h;
    var mx = 0;
    var my = 0;

    // Edge mids: change ONE axis only (keep the other locked to the start size).
    if (edge === 'e') {
      w = rz.w + dx;
    } else if (edge === 'w') {
      w = rz.w - dx;
      mx = dx;
    } else if (edge === 's') {
      h = rz.h + dy;
    } else if (edge === 'n') {
      h = rz.h - dy;
      my = dy;
    } else {
      // Corners: both axes independently (no aspect-ratio lock).
      if (edge.indexOf('e') >= 0) w = rz.w + dx;
      if (edge.indexOf('w') >= 0) {
        w = rz.w - dx;
        mx = dx;
      }
      if (edge.indexOf('s') >= 0) h = rz.h + dy;
      if (edge.indexOf('n') >= 0) {
        h = rz.h - dy;
        my = dy;
      }
    }

    w = Math.max(8, w);
    h = Math.max(8, h);

    // Always write BOTH width+height so <img height:auto> / max-height cannot re-derive the other side.
    resizeTo(rz.el, w, h, mx - rz.lx, my - rz.ly);
    // Mid-edge: re-assert the locked axis from the drag start size (theme CSS can still nudge).
    if (edge === 'n' || edge === 's') {
      rz.el.style.width = Math.max(8, rz.w).toFixed(1) + 'px';
    } else if (edge === 'e' || edge === 'w') {
      rz.el.style.height = Math.max(8, rz.h).toFixed(1) + 'px';
    }
    rz.lx = mx;
    rz.ly = my;
    // Keep visual top-left stable when growing from e/s/se (Openditor).
    // For n/w the move delta already repositions; still correct drift.
    var q = visRect(rz.el);
    if (edge === 'n' || edge === 'nw' || edge === 'ne') {
      var ayN = (rz.t + (rz.h - h) * rz.s - q.top) / rz.s;
      if (Math.abs(ayN) > 0.5) moveBy([rz.el], 0, ayN);
    } else if (!/[nw]/.test(edge)) {
      var ax = (rz.l - q.left) / rz.s;
      var ay = (rz.t - q.top) / rz.s;
      if (Math.abs(ax) > 0.5 || Math.abs(ay) > 0.5) moveBy([rz.el], ax, ay);
    }
    if (edge === 'w' || edge === 'nw' || edge === 'sw') {
      var q2 = visRect(rz.el);
      var axW = (rz.l + (rz.w - w) * rz.s - q2.left) / rz.s;
      if (Math.abs(axW) > 0.5) moveBy([rz.el], axW, 0);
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

  function onPointerDown(ev) {
    if (!EDIT.on) return;

    var inner = innerFromTarget(ev.target) || activeInner();
    if (!inner) return;

    var scene = inner.closest('.scene');
    if (scene) {
      EDIT.sceneId = scene.getAttribute('data-scene-id') || EDIT.sceneId;
      revealSceneForEdit(EDIT.sceneId);
      inner.classList.add('is-editing');
    }

    var el = pickEditable(ev.target, inner);
    if (!el) {
      clearSelection();
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();

    // Shift+click toggles multi-select (Openditor); no drag on toggle.
    if (ev.shiftKey) {
      if (EDIT.sel.indexOf(el) >= 0) {
        setSel(EDIT.sel.filter(function (x) { return x !== el; }));
      } else {
        setSel(EDIT.sel.concat([el]));
      }
      return;
    }

    // Click unselected → select only that. Click already-selected → keep multi for group drag.
    // Openditor: select without absolute-pinning (relative left/top only on move).
    if (EDIT.sel.indexOf(el) < 0) setSelection(el);
    EDIT.sel.forEach(function (n) { ensureMovable(n); });
    emitSelection();

    // Openditor drag: deltas in CSS px via scaleOf; clientX is visual → / pageZoom.
    var s = scaleOf(el);
    var pz = pageZoom();
    EDIT.drag = {
      mode: 'move',
      el: el,
      els: EDIT.sel.slice(),
      startX: ev.clientX,
      startY: ev.clientY,
      lastX: 0,
      lastY: 0,
      s: s * pz,
      moved: false,
    };
    try { el.setPointerCapture(ev.pointerId); } catch (e) {}
  }

  function onPointerMove(ev) {
    if (!EDIT.drag) return;
    var d = EDIT.drag;
    // Openditor: cumulative delta / scale, then moveBy the increment since last frame.
    if (!d.moved && Math.abs(ev.clientX - d.startX) + Math.abs(ev.clientY - d.startY) < 3) return;
    var dx = (ev.clientX - d.startX) / d.s - d.lastX;
    var dy = (ev.clientY - d.startY) / d.s - d.lastY;
    if (!d.moved) {
      d.moved = true;
      begin();
      (d.els || []).forEach(prepareForTransformEdit);
      // Re-base after GSAP clear + compensate so the first delta isn't double-applied.
      d.startX = ev.clientX;
      d.startY = ev.clientY;
      d.lastX = 0;
      d.lastY = 0;
      dx = 0;
      dy = 0;
    }
    if (dx || dy) moveBy(d.els || [], dx, dy);
    d.lastX += dx;
    d.lastY += dy;
    markDirty();
    emitSelection();
  }

  function onPointerUp(ev) {
    if (!EDIT.drag) return;
    try {
      if (ev && ev.target && ev.target.releasePointerCapture) ev.target.releasePointerCapture(ev.pointerId);
      else if (EDIT.drag.el && EDIT.drag.el.releasePointerCapture) EDIT.drag.el.releasePointerCapture(ev.pointerId);
    } catch (e) {}
    if (EDIT.drag.moved) {
      end(
        'move',
        (EDIT.drag.els || []).map(function (item) { return item.el; }),
      );
    }
    EDIT.drag = null;
    emitSelection();
  }

  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointermove', onPointerMove, true);
  document.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', onPointerUp, true);

  document.addEventListener('keydown', function (e) {
    if (!EDIT.on) return;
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
    if (mod && e.code === 'KeyD') {
      e.preventDefault();
      dupEl();
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (EDIT.sel.length) {
        e.preventDefault();
        removeSel();
      }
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
      // After seek lands, force content clickable (GSAP may leave autoAlpha:0).
      setTimeout(function () {
        clearSelection();
        setEditMode(true, EDIT.sceneId || data.sceneId);
      }, 40);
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
    'html.apexplain-layout-edit .scene.clip { pointer-events: none; }' +
    'html.apexplain-layout-edit .scene.clip:has(.scene-inner.is-editing) { pointer-events: auto; }' +
    'html.apexplain-layout-edit .scene-inner.is-editing, ' +
    'html.apexplain-layout-edit .scene-inner.is-editing * { pointer-events: auto !important; cursor: grab; }' +
    'html.apexplain-layout-edit [data-apexplain-edit-selected] { cursor: grabbing !important; }' +
    'html.apexplain-layout-edit .scene-inner.is-editing { position: relative; overflow: visible; justify-content: flex-start; zoom: 1 !important; }';
  document.head.appendChild(style);

  document.documentElement.classList.add('apexplain-layout-edit');
  // First scene ready for clicks even before parent posts edit-mode.
  ensureMo();
  setTimeout(function () {
    setEditMode(true, EDIT.sceneId);
    post('apexplain-edit-ready', { ok: true });
    postHistory();
  }, 0);
})();
`;
}
