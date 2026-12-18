/**
 * Canvas frame renderer + geometric layout check.
 */
import { createCanvas } from '@napi-rs/canvas';
import { ApexError } from './errors.js';
import { CLIPART_NAMES, hasClipart } from './clipart.js';
import { hasIcon } from './icons.js';
import { preloadProjectImages } from './images.js';
import { renderLayout } from './layouts.js';
import { resolveMotion } from './motion.js';
import { isFreeformScene } from './hyperframes/freeform.js';
import { drawBackdrop, frameSize, getTheme, safeArea, typeScale } from './theme.js';

export function createFrameContext(video) {
  const { width, height } = frameSize(video.size);
  const theme = getTheme(video.theme);
  const safe = safeArea(width, height);
  const type = typeScale(Math.min(width, height));
  return { width, height, theme, safe, type };
}

function assertIcons(sceneId, layout) {
  const iconFields = [];
  if (layout.icon) iconFields.push({ name: layout.icon, path: `scenes.json/${sceneId}/icon` });
  for (const [i, it] of (layout.items || []).entries()) {
    if (it.icon) iconFields.push({ name: it.icon, path: `scenes.json/${sceneId}/items/${i}/icon` });
  }
  if (layout.left?.icon) iconFields.push({ name: layout.left.icon, path: `scenes.json/${sceneId}/left/icon` });
  if (layout.right?.icon) iconFields.push({ name: layout.right.icon, path: `scenes.json/${sceneId}/right/icon` });
  for (const f of iconFields) {
    if (!hasIcon(f.name)) {
      throw new ApexError(`unknown icon "${f.name}"`, {
        code: 'bad_icon',
        path: f.path,
        rule: 'icon',
        hint:
          'Use a Lucide name from the Apexplain subset (globe, calendar, train, route, coffee, utensils, check, …), or set "clipart" instead (db, stack, funnel, …).',
      });
    }
  }
}

function assertClipart(sceneId, layout) {
  const fields = [];
  if (layout.clipart) fields.push({ name: layout.clipart, path: `scenes.json/${sceneId}/clipart` });
  for (const [i, it] of (layout.items || []).entries()) {
    if (it.clipart) fields.push({ name: it.clipart, path: `scenes.json/${sceneId}/items/${i}/clipart` });
  }
  if (layout.left?.clipart) {
    fields.push({ name: layout.left.clipart, path: `scenes.json/${sceneId}/left/clipart` });
  }
  if (layout.right?.clipart) {
    fields.push({ name: layout.right.clipart, path: `scenes.json/${sceneId}/right/clipart` });
  }
  for (const f of fields) {
    if (!hasClipart(f.name)) {
      throw new ApexError(`unknown clipart "${f.name}"`, {
        code: 'bad_clipart',
        path: f.path,
        rule: 'clipart',
        hint: `Use one of: ${CLIPART_NAMES.join(', ')}.`,
      });
    }
  }
}

/**
 * Draw one scene frame onto a canvas (reused across video frames).
 */
function drawSceneFrame(ctx, {
  video,
  sceneId,
  layout,
  sceneTimeline = null,
  t = Infinity,
  width,
  height,
  theme,
  safe,
  type,
  projectRoot = null,
}) {
  if (!layout) {
    throw new ApexError(`no layout for scene "${sceneId}"`, {
      code: 'missing_layout',
      path: `scenes.json/${sceneId}`,
      rule: 'required',
    });
  }
  assertIcons(sceneId, layout);
  assertClipart(sceneId, layout);
  drawBackdrop(ctx, width, height, theme);
  const els = [];
  const motion = resolveMotion(video?.motion, layout.motion);
  renderLayout(ctx, layout, {
    safe,
    theme,
    type,
    sceneId,
    sceneLocalT: t,
    sceneTimeline,
    lang: video?.lang || 'en',
    motion,
    els,
    projectRoot,
  });
  return els;
}

/**
 * Render one frame for a scene at local time t (seconds into the scene).
 * @returns {{ png: Buffer, els: object[], width: number, height: number }}
 */
export function renderSceneFrame({
  video,
  sceneId,
  layout,
  sceneTimeline = null,
  t = Infinity,
  projectRoot = null,
  scenes = null,
}) {
  if (projectRoot && scenes) {
    preloadProjectImages(projectRoot, scenes);
  } else if (projectRoot && layout) {
    preloadProjectImages(projectRoot, { [sceneId]: layout });
  }
  const { width, height, theme, safe, type } = createFrameContext(video);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const els = drawSceneFrame(ctx, {
    video,
    sceneId,
    layout,
    sceneTimeline,
    t,
    width,
    height,
    theme,
    safe,
    type,
    projectRoot,
  });
  return {
    png: canvas.toBuffer('image/png'),
    els,
    width,
    height,
    safe,
    type,
  };
}

function intersects(a, b) {
  return a.x < b.x1 && a.x1 > b.x && a.y < b.y1 && a.y1 > b.y;
}

function overlapArea(a, b) {
  const x = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y, b.y));
  return x * y;
}

/**
 * Geometric QA. Throws ApexError on first hard failure.
 */
export function checkLayout(els, { safe, type, sceneId }) {
  const visible = els.filter((e) => (e.alpha ?? 1) > 0.05);

  for (const e of visible) {
    if (e.fontSize != null && e.fontSize < type.minReadable) {
      throw new ApexError(
        `text too small (${e.fontSize}px < ${type.minReadable}px min)`,
        {
          code: 'layout',
          path: e.path,
          rule: 'min_type_size',
          hint: 'Shorten the copy or use fewer items so type can stay large.',
        },
      );
    }
  }

  for (const e of visible) {
    if (e.safeExempt) continue;
    const pad = 1;
    if (e.x < safe.x - pad || e.y < safe.y - pad || e.x1 > safe.x + safe.w + pad || e.y1 > safe.y + safe.h + pad) {
      throw new ApexError(`element overflows the safe area`, {
        code: 'layout',
        path: e.path,
        rule: 'overflow',
        hint: 'Shorten text or reduce items so everything fits inside the margins.',
      });
    }
  }

  const textish = visible.filter((e) => e.kind === 'text' || e.kind === 'title' || e.kind === 'subtitle');
  for (let i = 0; i < textish.length; i++) {
    for (let j = i + 1; j < textish.length; j++) {
      const a = textish[i];
      const b = textish[j];
      if (!intersects(a, b)) continue;
      const area = overlapArea(a, b);
      const minArea = Math.min(a.w * a.h, b.w * b.h);
      if (area > minArea * 0.25) {
        throw new ApexError(`text overlaps another element`, {
          code: 'layout',
          path: a.path,
          rule: 'overlap',
          hint: `Conflicts with ${b.path}. Shorten labels or split into another scene.`,
        });
      }
    }
  }

  // Photos/clipart must not cover on-screen words (bleed heroes opt out via overlapExempt).
  const visuals = visible.filter(
    (e) => (e.kind === 'image' || e.kind === 'clipart') && !e.overlapExempt,
  );
  for (const img of visuals) {
    for (const t of textish) {
      if (!intersects(img, t)) continue;
      const area = overlapArea(img, t);
      if (area <= 1) continue;
      throw new ApexError(`image overlaps text`, {
        code: 'layout',
        path: img.path,
        rule: 'image_text_overlap',
        hint: `Conflicts with ${t.path}. Shorten copy or use a photo-first layout (split/figure).`,
      });
    }
  }

  return { ok: true, sceneId, elements: visible.length };
}

/**
 * Render + check every scene at full reveal (end of scene / Infinity).
 */
export function checkProjectLayouts(project, timeline = null) {
  const { video, script, scenes, paths } = project;
  const projectRoot = paths?.root || null;
  if (projectRoot) preloadProjectImages(projectRoot, scenes);
  const reports = [];
  for (const sc of script.scenes) {
    const layout = scenes[sc.id];
    if (isFreeformScene(layout)) {
      reports.push({ ok: true, sceneId: sc.id, elements: 0, skipped: 'freeform' });
      continue;
    }
    const sceneTimeline = timeline?.scenes?.find((s) => s.id === sc.id) || null;
    const t = sceneTimeline ? sceneTimeline.dur : Infinity;
    const frame = renderSceneFrame({
      video,
      sceneId: sc.id,
      layout,
      sceneTimeline,
      t,
      projectRoot,
    });
    const report = checkLayout(frame.els, {
      safe: frame.safe,
      type: frame.type,
      sceneId: sc.id,
    });
    reports.push(report);
  }
  return reports;
}
