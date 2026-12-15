/**
 * Offline HyperUI library for Apexplain Creative free-form HTML.
 * Cache: ~/.cache/apexplain/hyperui (APEXPLAIN_HYPERUI / APEXPLAIN_CACHE overrides).
 * Source: https://github.com/markmead/hyperui (MIT) — HTML examples + llms-full.txt.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { cacheRoot } from './models.js';
import { dirSizeBytes, ROOT } from './paths.js';

export const HYPERUI_REPO_ZIP =
  'https://codeload.github.com/markmead/hyperui/zip/refs/heads/main';
export const HYPERUI_LLMS_FULL = 'https://hyperui.dev/llms-full.txt';
export const HYPERUI_NOTICE =
  'HyperUI components: https://github.com/markmead/hyperui (MIT). Browse offline after npm run setup:hyperui.';

const MANIFEST_NAME = 'manifest.json';
const INDEX_NAME = 'catalog.json';
const CSS_NAME = 'hyperui.utilities.css';
const LLMS_NAME = 'llms-full.txt';
const EXAMPLES_DIR = 'examples';

export function hyperuiRoot() {
  if (process.env.APEXPLAIN_HYPERUI) return path.resolve(process.env.APEXPLAIN_HYPERUI);
  return path.join(cacheRoot(), 'hyperui');
}

export function hyperuiExamplesDir(root = hyperuiRoot()) {
  return path.join(root, EXAMPLES_DIR);
}

export function hyperuiCssPath(root = hyperuiRoot()) {
  return path.join(root, CSS_NAME);
}

export function hyperuiLlmsPath(root = hyperuiRoot()) {
  return path.join(root, LLMS_NAME);
}

export function hyperuiCatalogPath(root = hyperuiRoot()) {
  return path.join(root, INDEX_NAME);
}

export function hyperuiGalleryPath(root = hyperuiRoot()) {
  return path.join(root, 'gallery.html');
}

function httpGetToFile(url, dest, { redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: { 'User-Agent': 'apexplain-hyperui-setup' },
      },
      (res) => {
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location && redirects > 0) {
          res.resume();
          httpGetToFile(res.headers.location, dest, { redirects: redirects - 1 }).then(resolve, reject);
          return;
        }
        if (code !== 200) {
          res.resume();
          reject(new Error(`GET ${url} → HTTP ${code}`));
          return;
        }
        const out = createWriteStream(dest);
        pipeline(res, out).then(resolve, reject);
      },
    );
    req.on('error', reject);
  });
}

function unzipTo(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const r = spawnSync('unzip', ['-q', '-o', zipPath, '-d', destDir], { encoding: 'utf8' });
  if (r.status !== 0) {
    // macOS / Linux fallback via ditto is rare; try tar if zip is actually zip
    const r2 = spawnSync('tar', ['-xf', zipPath, '-C', destDir], { encoding: 'utf8' });
    if (r2.status !== 0) {
      throw new Error(
        `unzip failed (${r.stderr || r.stdout || r.status}); tar failed (${r2.stderr || r2.stdout || r2.status})`,
      );
    }
  }
}

function findExtractedRoot(extractDir) {
  const entries = fs.readdirSync(extractDir).filter((n) => !n.startsWith('.'));
  for (const name of entries) {
    const full = path.join(extractDir, name);
    if (fs.statSync(full).isDirectory() && fs.existsSync(path.join(full, 'public', 'examples'))) {
      return full;
    }
  }
  // nested
  for (const name of entries) {
    const full = path.join(extractDir, name);
    if (!fs.statSync(full).isDirectory()) continue;
    const nested = findExtractedRoot(full);
    if (nested) return nested;
  }
  return null;
}

/** Walk example HTML files → catalog entries. */
export function buildHyperuiCatalog(examplesRoot) {
  const components = [];
  if (!examplesRoot || !fs.existsSync(examplesRoot)) return { components, categories: [] };

  const walk = (dir, parts) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, [...parts, e.name]);
      else if (e.isFile() && e.name.endsWith('.html')) {
        const rel = path.relative(examplesRoot, full).split(path.sep).join('/');
        const category = parts[0] || 'misc';
        const group = parts[1] || path.basename(e.name, '.html');
        const dark = /-dark\.html$/i.test(e.name);
        components.push({
          id: rel.replace(/\.html$/i, ''),
          path: rel,
          category,
          group,
          dark,
          bytes: fs.statSync(full).size,
        });
      }
    }
  };
  walk(examplesRoot, []);
  components.sort((a, b) => a.id.localeCompare(b.id));

  const catMap = new Map();
  for (const c of components) {
    const key = `${c.category}/${c.group}`;
    if (!catMap.has(key)) {
      catMap.set(key, {
        id: key,
        category: c.category,
        group: c.group,
        count: 0,
        darkCount: 0,
      });
    }
    const row = catMap.get(key);
    row.count += 1;
    if (c.dark) row.darkCount += 1;
  }
  const categories = [...catMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { components, categories };
}

function writeCatalog(root, catalog) {
  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'markmead/hyperui',
    examplesDir: EXAMPLES_DIR,
    componentCount: catalog.components.length,
    categoryCount: catalog.categories.length,
    categories: catalog.categories,
    components: catalog.components,
  };
  fs.writeFileSync(hyperuiCatalogPath(root), JSON.stringify(payload, null, 2));
  return payload;
}

/**
 * Build utilities-only Tailwind CSS from all HyperUI example HTML (offline after setup).
 * Resolves `tailwindcss` from the apexplain package (dependency) — cwd is package ROOT.
 */
export function buildHyperuiUtilitiesCss(root = hyperuiRoot(), { log = () => {} } = {}) {
  const examples = hyperuiExamplesDir(root);
  if (!fs.existsSync(examples)) {
    throw new Error(`HyperUI examples missing at ${examples} — run setup:hyperui`);
  }

  const outCss = hyperuiCssPath(root);
  const examplesGlob = path.join(examples, '**', '*.html').split(path.sep).join('/');
  // Input CSS lives under package ROOT so `tailwindcss/theme.css` resolves from node_modules.
  const buildDir = path.join(ROOT, '.cache', 'hyperui-build');
  fs.mkdirSync(buildDir, { recursive: true });
  const inputCss = path.join(buildDir, 'hyperui.input.css');
  // Skip preflight so creative Composition CSS keeps stage/body control.
  // Override Tailwind defaults: drop Apple Color Emoji / Segoe emoji stacks
  // (HyperFrames embeds them as ~183MB data URLs → Chrome OTS rejects >128MB).
  const cssSource = `@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities);
@theme {
  --font-sans: ui-sans-serif, system-ui, sans-serif;
  --font-mono: ui-monospace, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
}
@source "${examplesGlob}";
`;
  fs.writeFileSync(inputCss, cssSource);

  log('Building HyperUI Tailwind utilities CSS (one-time)…');
  const cliJs = path.join(ROOT, 'node_modules', '@tailwindcss', 'cli', 'dist', 'index.mjs');
  const args = ['-i', inputCss, '-o', outCss, '--minify'];
  const r = fs.existsSync(cliJs)
    ? spawnSync(process.execPath, [cliJs, ...args], { cwd: ROOT, encoding: 'utf8' })
    : spawnSync('npx', ['--yes', '@tailwindcss/cli@4.1.8', ...args], {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, npm_config_yes: 'true' },
      });
  if (r.status !== 0 || !fs.existsSync(outCss)) {
    throw new Error(
      `Tailwind build failed: ${r.stderr || r.stdout || `exit ${r.status}`}. Ensure deps installed (npm i) or allow network once for npx.`,
    );
  }
  // Belt-and-suspenders: strip emoji/heavy system fonts even if theme override missed.
  const scrubbed = sanitizeHyperuiCssForRender(fs.readFileSync(outCss, 'utf8'));
  fs.writeFileSync(outCss, scrubbed);
  const bytes = fs.statSync(outCss).size;
  log(`Wrote ${outCss} (${(bytes / 1024).toFixed(1)} KB)`);
  return { path: outCss, bytes };
}

export function probeHyperui(root = hyperuiRoot()) {
  const examples = hyperuiExamplesDir(root);
  const css = hyperuiCssPath(root);
  const catalogPath = hyperuiCatalogPath(root);
  const llms = hyperuiLlmsPath(root);
  const hasExamples = fs.existsSync(examples);
  const hasCss = fs.existsSync(css);
  const hasCatalog = fs.existsSync(catalogPath);
  const hasLlms = fs.existsSync(llms);
  let componentCount = 0;
  if (hasCatalog) {
    try {
      componentCount = JSON.parse(fs.readFileSync(catalogPath, 'utf8')).componentCount || 0;
    } catch {
      /* ignore */
    }
  }
  const ok = hasExamples && hasCss && hasCatalog && componentCount > 0;
  const size = dirSizeBytes(root);
  return {
    ok,
    root,
    hasExamples,
    hasCss,
    hasCatalog,
    hasLlms,
    componentCount,
    bytes: size,
    detail: ok
      ? `HyperUI offline: ${componentCount} examples · ${(size / (1024 * 1024)).toFixed(1)} MB @ ${root}`
      : `HyperUI not ready (run npm run setup:hyperui) @ ${root}`,
    fix: 'npm run setup:hyperui',
    notice: HYPERUI_NOTICE,
  };
}

export function loadHyperuiCatalog(root = hyperuiRoot()) {
  const p = hyperuiCatalogPath(root);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

/** Read one example HTML (relative path under examples/). */
export function readHyperuiExample(relPath, root = hyperuiRoot()) {
  const clean = String(relPath || '')
    .replace(/^\/+/, '')
    .replace(/\\/g, '/');
  if (!clean || clean.includes('..')) return null;
  const full = path.join(hyperuiExamplesDir(root), clean);
  if (!full.startsWith(hyperuiExamplesDir(root))) return null;
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

/**
 * Strip Tailwind's default emoji / unmapped mono faces from HyperUI CSS.
 * HyperFrames embeds every named system font; Apple Color Emoji alone is ~183MB
 * and Chrome OTS rejects web fonts over 128MB.
 */
export function sanitizeHyperuiCssForRender(css) {
  if (!css) return '';
  return String(css)
    .replace(
      /--font-sans:[^;]+;/g,
      '--font-sans:ui-sans-serif,system-ui,sans-serif;',
    )
    .replace(
      /--font-mono:[^;]+;/g,
      '--font-mono:ui-monospace,Menlo,Monaco,Consolas,"Liberation Mono","Courier New",monospace;',
    );
}

/** Tailwind utilities CSS to append into HyperFrames creative compile (empty if missing). */
export function loadHyperuiUtilitiesCss(root = hyperuiRoot()) {
  const p = hyperuiCssPath(root);
  if (!fs.existsSync(p)) return '';
  return sanitizeHyperuiCssForRender(fs.readFileSync(p, 'utf8'));
}

/** Video-useful HyperUI groups only (skip forms/nav/modals/charts). */
const HYPERUI_VIDEO_GROUPS = Object.freeze([
  'marketing/stats',
  'marketing/cards',
  'marketing/feature-grids',
  'marketing/ctas',
  'marketing/sections',
  'marketing/testimonials',
  'marketing/announcements',
  'application/stats',
  'application/steps',
  'application/timelines',
  'application/progress-bars',
  'application/badges',
  'application/media',
  'neobrutalism/cards',
  'neobrutalism/alerts',
  'neobrutalism/badges',
]);

/**
 * Compact Autogenerate guidance when HyperUI is installed (never dump llms-full).
 */
export function hyperuiAutogenerateGuidance(root = hyperuiRoot()) {
  const probe = probeHyperui(root);
  if (!probe.ok) {
    return 'HyperUI optional (not installed). Stay on apexplain pattern classes.';
  }
  const catalog = loadHyperuiCatalog(root);
  const available = new Set((catalog?.categories || []).map((c) => c.id));
  const useful = HYPERUI_VIDEO_GROUPS.filter((id) => available.has(id)).join(', ');
  return [
    `HyperUI offline READY (${probe.componentCount} examples; utilities CSS in Make).`,
    'PRIORITY: apexplain pattern classes first. Optional: light HyperUI Tailwind texture from video-useful groups only — ' +
      (useful || 'marketing/stats,cards,feature-grids; application/stats,steps,timelines') +
      '.',
    'If using Tailwind: dark variants, text-4xl–text-7xl, p-6–p-10; strip nav/footer/forms; never button/script/form/input; no Chart.js; no CDN URLs.',
  ].join('\n');
}

/** Human docs body from local catalog. */
export function hyperuiDocsBody(root = hyperuiRoot()) {
  const probe = probeHyperui(root);
  if (!probe.ok) {
    return `# HyperUI (offline)

Not installed yet.

\`\`\`bash
npm run setup:hyperui
# or: apexplain setup hyperui
\`\`\`

${HYPERUI_NOTICE}

After setup, Make appends a local Tailwind utilities CSS so HyperUI classnames work in Creative free-form \`html\` (no CDN). Autogenerate can use the full catalog offline.
`;
  }
  const catalog = loadHyperuiCatalog(root);
  const byCat = new Map();
  for (const c of catalog?.categories || []) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category).push(c);
  }
  const sections = [...byCat.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([cat, groups]) => {
      const lines = groups
        .map((g) => `- **${g.group}** — ${g.count} variants${g.darkCount ? ` (${g.darkCount} dark)` : ''}`)
        .join('\n');
      return `## ${cat}\n\n${lines}`;
    })
    .join('\n\n');

  return `# HyperUI (offline)

${probe.detail}

${HYPERUI_NOTICE}

- Examples: \`${hyperuiExamplesDir(root)}\`
- Utilities CSS: \`${hyperuiCssPath(root)}\`
- Gallery (all samples): \`${hyperuiGalleryPath(root)}\`
- LLM dump: \`${hyperuiLlmsPath(root)}\` (${probe.hasLlms ? 'present' : 'missing'})
- Catalog: \`${hyperuiCatalogPath(root)}\`

Open the gallery: \`open ${hyperuiGalleryPath(root)}\` (or rebuild with \`npm run setup:hyperui\`).

Creative Make loads the utilities CSS automatically. Prefer marketing/application compositions; rewrite interactive controls as \`div\`s; scale type for 16:9.

${sections}
`;
}

/**
 * Build a single self-contained offline gallery HTML (all samples + utilities CSS).
 * Open with: open ~/.cache/apexplain/hyperui/gallery.html
 */
export function buildHyperuiGallery(root = hyperuiRoot(), { log = () => {} } = {}) {
  const examples = hyperuiExamplesDir(root);
  const cssPath = hyperuiCssPath(root);
  if (!fs.existsSync(examples) || !fs.existsSync(cssPath)) {
    throw new Error('HyperUI not installed — run npm run setup:hyperui first');
  }

  const catalog = buildHyperuiCatalog(examples);
  const css = fs.readFileSync(cssPath, 'utf8');
  const samples = {};
  for (const c of catalog.components) {
    const full = path.join(examples, c.path);
    samples[c.path] = fs.readFileSync(full, 'utf8');
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    notice: HYPERUI_NOTICE,
    componentCount: catalog.components.length,
    categories: catalog.categories,
    components: catalog.components.map(({ id, path: p, category, group, dark }) => ({
      id,
      path: p,
      category,
      group,
      dark,
    })),
    samples,
  };

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>HyperUI offline gallery (${catalog.components.length})</title>
<style>
:root { color-scheme: dark; --bg:#0b1020; --panel:#121a2e; --line:#243049; --ink:#e8eefc; --muted:#93a0bf; --accent:#5dd6ff; }
* { box-sizing: border-box; }
html, body { margin:0; height:100%; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif; background:var(--bg); color:var(--ink); }
body { display:grid; grid-template-columns: 320px 1fr; grid-template-rows: auto 1fr; height:100vh; }
header { grid-column:1 / -1; display:flex; gap:12px; align-items:center; padding:12px 16px; border-bottom:1px solid var(--line); background:var(--panel); }
header h1 { font-size:16px; margin:0; font-weight:700; }
header .meta { color:var(--muted); font-size:12px; }
header input { flex:1; max-width:420px; margin-left:auto; background:#0a1222; border:1px solid var(--line); color:var(--ink); border-radius:10px; padding:8px 12px; }
aside { overflow:auto; border-right:1px solid var(--line); background:#0d1528; padding:10px; }
aside details { margin-bottom:8px; }
aside summary { cursor:pointer; color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.06em; padding:6px 4px; }
aside button { display:block; width:100%; text-align:left; background:transparent; border:0; color:var(--ink); padding:7px 8px; border-radius:8px; cursor:pointer; font-size:13px; }
aside button:hover, aside button.active { background:#1a2744; }
aside button .tag { color:var(--muted); font-size:11px; margin-left:6px; }
main { display:grid; grid-template-rows: auto 1fr; min-width:0; min-height:0; }
.toolbar { display:flex; gap:10px; align-items:center; padding:10px 14px; border-bottom:1px solid var(--line); background:var(--panel); }
.toolbar code { font-size:12px; color:var(--accent); }
.preview-wrap { overflow:auto; padding:20px; background:
  radial-gradient(ellipse at 50% 30%, #15203a 0%, var(--bg) 65%); }
.preview {
  min-height: 60vh; border:1px solid var(--line); border-radius:16px; background:#fff; color:#111;
  overflow:auto;
}
.preview.dark-stage { background:#0b1220; color:#eee; }
.empty { color:var(--muted); padding:40px; text-align:center; }
/* HyperUI utilities */
${css}
</style>
</head>
<body>
<header>
  <h1>HyperUI offline gallery</h1>
  <span class="meta" id="countMeta"></span>
  <input id="q" type="search" placeholder="Filter by path, category, group…" autocomplete="off" />
</header>
<aside id="nav"></aside>
<main>
  <div class="toolbar">
    <strong id="title">Pick a sample</strong>
    <code id="path"></code>
  </div>
  <div class="preview-wrap">
    <div id="preview" class="preview dark-stage"><div class="empty">Select a component from the left.</div></div>
  </div>
</main>
<script id="data" type="application/json">${JSON.stringify(payload).replace(/</g, '\\u003c')}</script>
<script>
const DATA = JSON.parse(document.getElementById('data').textContent);
const nav = document.getElementById('nav');
const preview = document.getElementById('preview');
const titleEl = document.getElementById('title');
const pathEl = document.getElementById('path');
const q = document.getElementById('q');
document.getElementById('countMeta').textContent = DATA.componentCount + ' samples · ' + DATA.notice;

const byCat = new Map();
for (const c of DATA.components) {
  if (!byCat.has(c.category)) byCat.set(c.category, new Map());
  const groups = byCat.get(c.category);
  if (!groups.has(c.group)) groups.set(c.group, []);
  groups.get(c.group).push(c);
}

function renderNav(filter = '') {
  const f = filter.trim().toLowerCase();
  nav.innerHTML = '';
  for (const [cat, groups] of [...byCat.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
    const catDetails = document.createElement('details');
    catDetails.open = !f;
    const sum = document.createElement('summary');
    sum.textContent = cat;
    catDetails.appendChild(sum);
    let any = false;
    for (const [group, items] of [...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      const groupDetails = document.createElement('details');
      groupDetails.open = !!f;
      const gsum = document.createElement('summary');
      gsum.textContent = group + ' (' + items.length + ')';
      groupDetails.appendChild(gsum);
      let groupAny = false;
      for (const item of items) {
        const hay = (item.path + ' ' + item.category + ' ' + item.group).toLowerCase();
        if (f && !hay.includes(f)) continue;
        groupAny = true; any = true;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.path = item.path;
        btn.innerHTML = item.path.split('/').pop() + (item.dark ? '<span class="tag">dark</span>' : '');
        btn.addEventListener('click', () => show(item.path, btn));
        groupDetails.appendChild(btn);
      }
      if (groupAny) catDetails.appendChild(groupDetails);
    }
    if (any) nav.appendChild(catDetails);
  }
  if (!nav.children.length) nav.innerHTML = '<p class="empty">No matches.</p>';
}

function show(samplePath, btn) {
  nav.querySelectorAll('button.active').forEach((b)=>b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  titleEl.textContent = samplePath;
  pathEl.textContent = samplePath;
  const html = DATA.samples[samplePath] || '';
  const dark = /-dark\\.html$/i.test(samplePath);
  preview.classList.toggle('dark-stage', dark);
  preview.style.background = dark ? '#0b1220' : '#fff';
  preview.style.color = dark ? '#eee' : '#111';
  preview.innerHTML = html;
}

q.addEventListener('input', () => renderNav(q.value));
renderNav();
</script>
</body>
</html>
`;

  const out = hyperuiGalleryPath(root);
  fs.writeFileSync(out, html);
  const bytes = fs.statSync(out).size;
  log(`Wrote gallery ${out} (${(bytes / (1024 * 1024)).toFixed(1)} MB)`);
  return { path: out, bytes, componentCount: catalog.components.length };
}

/**
 * Download HyperUI zip + llms-full, extract examples, build catalog + Tailwind CSS.
 */
export async function setupHyperui({ log = console.log, force = false } = {}) {
  const root = hyperuiRoot();
  fs.mkdirSync(root, { recursive: true });

  const existing = probeHyperui(root);
  if (existing.ok && !force) {
    log(`Already installed: ${existing.detail}`);
    try {
      const g = buildHyperuiGallery(root, { log });
      log(`Gallery ready: ${g.path}`);
    } catch (err) {
      log(`Gallery build skipped: ${err.message}`);
    }
    return existing;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apexplain-hyperui-'));
  try {
    const zipPath = path.join(tmp, 'hyperui-main.zip');
    log(`Downloading ${HYPERUI_REPO_ZIP} …`);
    await httpGetToFile(HYPERUI_REPO_ZIP, zipPath);

    const extractDir = path.join(tmp, 'extract');
    log('Extracting…');
    unzipTo(zipPath, extractDir);
    const repoRoot = findExtractedRoot(extractDir);
    if (!repoRoot) throw new Error('Could not find public/examples in HyperUI zip');

    const srcExamples = path.join(repoRoot, 'public', 'examples');
    const destExamples = hyperuiExamplesDir(root);
    fs.rmSync(destExamples, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(destExamples), { recursive: true });
    fs.cpSync(srcExamples, destExamples, { recursive: true });
    log(`Copied examples → ${destExamples}`);

    const llmsPath = hyperuiLlmsPath(root);
    log(`Downloading ${HYPERUI_LLMS_FULL} …`);
    try {
      await httpGetToFile(HYPERUI_LLMS_FULL, llmsPath);
      log(`Wrote ${llmsPath} (${(fs.statSync(llmsPath).size / (1024 * 1024)).toFixed(1)} MB)`);
    } catch (err) {
      log(`Warning: llms-full.txt download failed (${err.message}); examples+CSS still usable`);
    }

    const catalog = buildHyperuiCatalog(destExamples);
    writeCatalog(root, catalog);
    log(`Catalog: ${catalog.components.length} components, ${catalog.categories.length} groups`);

    buildHyperuiUtilitiesCss(root, { log });
    buildHyperuiGallery(root, { log });

    const manifest = {
      installedAt: new Date().toISOString(),
      sourceZip: HYPERUI_REPO_ZIP,
      llmsFull: HYPERUI_LLMS_FULL,
      componentCount: catalog.components.length,
      notice: HYPERUI_NOTICE,
    };
    fs.writeFileSync(path.join(root, MANIFEST_NAME), JSON.stringify(manifest, null, 2));

    const after = probeHyperui(root);
    log(`Done. ${after.detail}`);
    log(`Browse all samples: open ${hyperuiGalleryPath(root)}`);
    return after;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
