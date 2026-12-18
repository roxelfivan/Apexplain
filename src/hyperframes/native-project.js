/**
 * Native HyperFrames project files (index.native.html + compositions/<id>.html).
 * Flattened index.html remains the Make/preview capture entry.
 * On-screen copy may use data-var-text; spoken VO stays in script.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { escAttr } from './escape.js';

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

export function remapSceneSelector(sel, sceneDomId) {
  const root = `#${sceneDomId}`;
  const s = String(sel || '').trim();
  if (!s) return s;
  if (s === root) return '#root .scene-inner';
  if (s.startsWith(`${root} `)) return `#root ${s.slice(root.length + 1)}`;
  if (s.startsWith(root)) return `#root${s.slice(root.length)}`;
  return s;
}

export function localizeAnims(anims, sc, sceneDomId) {
  const start = Number(sc?.start) || 0;
  return (anims || [])
    .filter((a) => a && a.sceneId === sc.id)
    .map((a) => ({
      ...a,
      sel: remapSceneSelector(a.sel, sceneDomId),
      at: round3(Math.max(0, (Number(a.at) || 0) - start)),
    }));
}

/** Bind on-screen title to a Studio variable — never spoken script.md lines. */
export function bindOnScreenTitleVar(html, sceneId, layout) {
  const title = String(layout?.title || '').trim();
  const vars = [];
  let out = String(html || '');
  if (!title) return { html: out, vars };
  const varId = `${String(sceneId || 'scene').replace(/[^a-zA-Z0-9_-]+/g, '-')}-title`;
  let n = 0;
  out = out.replace(
    /<(h1|h2)(\s[^>]*class=["'][^"']*\bheadline\b[^"']*["'][^>]*)>/i,
    (m, tag, rest) => {
      if (n++) return m;
      if (/data-var-text=/.test(rest)) return m;
      vars.push({ id: varId, type: 'string', label: 'Title', default: title });
      return `<${tag}${rest} data-var-text="${escAttr(varId)}">`;
    },
  );
  return { html: out, vars };
}

function assetsForComposition(html) {
  return String(html || '').replace(/(src|href)=(["'])\.\/assets\//gi, '$1=$2assets/');
}

function sceneAnimRuntime(anims) {
  return `
const ANIMS = ${JSON.stringify(anims)};
const tl = gsap.timeline({ paused: true });
for (const a of ANIMS) {
  const els = document.querySelectorAll(a.sel);
  if (!els.length) continue;
  const d = Number(a.dur) || 0.45;
  if (a.kind === 'free' && a.from && a.to) {
    const vars = Object.assign({}, a.to, { duration: d, ease: a.ease || 'power3.out' });
    if (a.stagger != null) vars.stagger = a.stagger;
    if (a.yoyo) vars.yoyo = true;
    if (a.repeat != null) vars.repeat = a.repeat;
    tl.fromTo(els, a.from, vars, a.at);
    continue;
  }
  if (a.kind === 'bars') {
    els.forEach((el) => {
      const target = el.getAttribute('data-target-width') || '100%';
      el.style.width = target;
      el.style.transformOrigin = 'left center';
      tl.fromTo(el, { scaleX: 0, autoAlpha: 1 }, { scaleX: 1, duration: d || 0.65, ease: 'power2.out' }, a.at);
    });
    continue;
  }
  const from = { autoAlpha: 0 };
  const to = { autoAlpha: 1, duration: d, ease: a.ease || 'power3.out' };
  if (a.kind === 'hero' || a.kind === 'fade' || !a.kind) {
    const y = Number.isFinite(Number(a.slidePx)) ? Number(a.slidePx) : 28;
    from.y = y;
    to.y = 0;
  }
  if (a.kind === 'pop') {
    from.scale = 0.86;
    to.scale = 1;
    to.ease = 'back.out(1.6)';
  }
  if (a.stagger != null) to.stagger = a.stagger;
  tl.fromTo(els, from, to, a.at);
}
`;
}

export function sceneCompositionHtml({
  compositionId,
  width,
  height,
  innerHtml,
  anims,
  variables = [],
}) {
  const varAttr = variables.length
    ? ` data-composition-variables="${escAttr(JSON.stringify(variables))}"`
    : '';
  const body = assetsForComposition(innerHtml);
  const runtime = sceneAnimRuntime(anims);
  return `<template>
  <style>
    #root { position: absolute; inset: 0; }
  </style>
  <div id="root" data-composition-id="${escAttr(compositionId)}" data-width="${width}" data-height="${height}"${varAttr}>
    <div class="scene-inner">${body}</div>
  </div>
  <script>
${runtime}
window.__timelines = window.__timelines || {};
window.__timelines[${JSON.stringify(compositionId)}] = tl;
  <\/script>
</template>
`;
}

export function nativeRootHtml({
  lang,
  width,
  height,
  duration,
  hosts,
  chromeHtml = '',
  captionsHtml = '',
}) {
  const hostMarkup = hosts
    .map(
      (h) =>
        `    <div id="${escAttr(h.id)}" class="clip" data-composition-id="${escAttr(h.id)}" data-composition-src="${escAttr(h.src)}" data-scene-id="${escAttr(h.sceneId)}" data-start="${h.start}" data-duration="${h.dur}" data-track-index="0" data-track-kind="graphics" data-width="${width}" data-height="${height}"></div>`,
    )
    .join('\n');
  return `<!DOCTYPE html>
<html lang="${escAttr(lang)}" data-resolution="${width >= height ? 'landscape' : 'portrait'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=${width}, height=${height}" />
  <title>apexplain</title>
</head>
<body>
  <div id="root"
    data-composition-id="apexplain"
    data-start="0"
    data-duration="${duration}"
    data-width="${width}"
    data-height="${height}"
    data-layout-allow-overflow="true">
${hostMarkup}
${chromeHtml}
${captionsHtml}
  </div>
  <script src="./gsap.min.js"><\/script>
  <script>
window.__timelines = window.__timelines || {};
window.__timelines.apexplain = gsap.timeline({ paused: true });
  <\/script>
</body>
</html>
`;
}

/**
 * Write compositions/<id>.html + index.native.html next to flattened index.html.
 * @returns {{ nativeRoot: string, compositionFiles: string[] }}
 */
export function writeNativeHyperframesProject(outDir, {
  lang,
  width,
  height,
  duration,
  scenes,
  animPlan,
  chromeHtml = '',
  captionsHtml = '',
  log = () => {},
}) {
  const compositionsDir = path.join(outDir, 'compositions');
  fs.mkdirSync(compositionsDir, { recursive: true });
  const hosts = [];
  const compositionFiles = [];
  for (const rec of scenes || []) {
    const compositionId = rec.compositionId || rec.sceneDomId;
    const localAnims = localizeAnims(animPlan, rec.sc, rec.sceneDomId);
    const { html: bound, vars } = bindOnScreenTitleVar(rec.body, rec.sc.id, rec.layout);
    const file = `${compositionId}.html`;
    const abs = path.join(compositionsDir, file);
    fs.writeFileSync(
      abs,
      sceneCompositionHtml({
        compositionId,
        width,
        height,
        innerHtml: bound,
        anims: localAnims,
        variables: vars,
      }),
    );
    compositionFiles.push(path.relative(outDir, abs));
    hosts.push({
      id: compositionId,
      sceneId: rec.sc.id,
      src: `compositions/${file}`,
      start: rec.sc.start,
      dur: rec.sc.dur,
    });
  }
  const nativeRoot = path.join(outDir, 'index.native.html');
  fs.writeFileSync(
    nativeRoot,
    nativeRootHtml({
      lang,
      width,
      height,
      duration,
      hosts,
      chromeHtml,
      captionsHtml,
    }),
  );
  log(`hyperframes: native ${compositionFiles.length} composition(s) → compositions/ + index.native.html`);
  return { nativeRoot, compositionFiles, hosts };
}
