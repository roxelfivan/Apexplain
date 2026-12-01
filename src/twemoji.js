/**
 * Twemoji SVG illustrations — local cache under ~/.cache/apexplain/twemoji.
 * Graphics: Twemoji (CC-BY 4.0). See NOTICE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ApexError } from './errors.js';
import { cacheRoot } from './models.js';
import { ROOT } from './paths.js';

const require = createRequire(import.meta.url);

export const TWEMOJI_PACK = '@twemoji/svg';
export const TWEMOJI_VERSION = '15.0.0';
export const TWEMOJI_NOTICE =
  'Emoji graphics: Twemoji (https://github.com/jdecked/twemoji), © Twitter, Inc. and other contributors, CC-BY 4.0.';

/**
 * Extra shortcodes beyond unicode-emoji-json CLDR slugs.
 * Includes GitHub/Slack names LLMs commonly emit (dart vs bullseye, etc.).
 */
export const EMOJI_SLUG_ALIASES = {
  rocket: '1f680',
  fire: '1f525',
  lock: '1f512',
  key: '1f511',
  chart: '1f4c8',
  graph: '1f4c8',
  money: '1f4b0',
  bulb: '1f4a1',
  lightbulb: '1f4a1',
  idea: '1f4a1',
  globe: '1f310',
  earth: '1f30d',
  computer: '1f4bb',
  laptop: '1f4bb',
  phone: '1f4f1',
  iphone: '1f4f1',
  mail: '1f4e7',
  email: '1f4e7',
  check: '2705',
  warning: '26a0',
  alert: '26a0',
  star: '2b50',
  heart: '2764',
  team: '1f465',
  people: '1f465',
  clock: '1f550',
  calendar: '1f4c5',
  book: '1f4d6',
  gear: '2699',
  settings: '2699',
  hammer: '1f528',
  trophy: '1f3c6',
  package: '1f4e6',
  box: '1f4e6',
  cloud: '2601',
  link: '1f517',
  search: '1f50d',
  magnifier: '1f50d',
  // GitHub/Slack shortcodes → Twemoji hex (CLDR often differs)
  dart: '1f3af',
  direct_hit: '1f3af',
  target: '1f3af',
  mega: '1f4e3',
  checkered_flag: '1f3c1',
  champagne: '1f37e',
  tada: '1f389',
  clap: '1f44f',
  wave: '1f44b',
  muscle: '1f4aa',
  pray: '1f64f',
  thumbsup: '1f44d',
  '+1': '1f44d',
  raised_hands: '1f64c',
  boom: '1f4a5',
  zap: '26a1',
  pencil2: '270f',
  mag: '1f50d',
  car: '1f697',
  bike: '1f6b2',
  office: '1f3e2',
  coffee: '2615',
  cake: '1f382',
  beer: '1f37a',
  cocktail: '1f378',
  gift: '1f381',
  tv: '1f4fa',
  moneybag: '1f4b0',
  dollar: '1f4b5',
  unlock: '1f513',
  gun: '1f52b',
  hocho: '1f52a',
  hourglass: '231b',
  boat: '26f5',
  // LLM / story shortcodes that fuzzy keyword maps get wrong
  straw: '1f33e', // sheaf_of_rice (not cup_with_straw)
  hay: '1f33e',
  stick: '1fab5', // wood
  sticks: '1fab5',
  thinking: '1f914', // thinking_face
  wind: '1f32c', // wind_face
  sos: '1f198', // sos_button
};

export function twemojiRoot() {
  if (process.env.APEXPLAIN_TWEMOJI) return path.resolve(process.env.APEXPLAIN_TWEMOJI);
  return path.join(cacheRoot(), 'twemoji');
}

export function twemojiSvgDir() {
  return path.join(twemojiRoot(), 'svg');
}

export function twemojiCatalogPath() {
  return path.join(twemojiRoot(), 'catalog.json');
}

export function twemojiMetaPath() {
  return path.join(twemojiRoot(), 'meta.json');
}

function npmSvgDir() {
  try {
    const pkg = require.resolve(`${TWEMOJI_PACK}/package.json`);
    return path.dirname(pkg);
  } catch {
    return null;
  }
}

export function probeTwemoji() {
  const svgDir = twemojiSvgDir();
  const catalog = twemojiCatalogPath();
  let count = 0;
  if (fs.existsSync(svgDir)) {
    count = fs.readdirSync(svgDir).filter((f) => f.endsWith('.svg')).length;
  }
  const hasCatalog = fs.existsSync(catalog);
  const ok = count >= 100 && hasCatalog;
  let version = TWEMOJI_VERSION;
  try {
    if (fs.existsSync(twemojiMetaPath())) {
      version = JSON.parse(fs.readFileSync(twemojiMetaPath(), 'utf8')).version || version;
    }
  } catch {
    /* ignore */
  }
  return {
    ok,
    count,
    version,
    svgDir,
    catalog,
    detail: ok
      ? `offline ready (${count} SVG, v${version}, ${svgDir})`
      : count
        ? `incomplete cache (${count} SVG, catalog=${hasCatalog}) — run: npm run setup:twemoji`
        : `Twemoji not installed — run: npm run setup:twemoji`,
    fix: ok ? undefined : 'npm run setup:twemoji',
    notice: TWEMOJI_NOTICE,
  };
}

/** Unicode emoji / ZWJ sequence → Twemoji hex key (skips VS16). */
export function emojiToKey(emoji) {
  const cps = [];
  for (const ch of emoji) {
    const cp = ch.codePointAt(0);
    if (cp === 0xfe0f) continue;
    cps.push(cp.toString(16));
  }
  return cps.join('-');
}

function buildCatalogFromSvgDir(svgDir) {
  const files = fs.readdirSync(svgDir).filter((f) => f.endsWith('.svg'));
  const fileSet = new Set(files.map((f) => f.slice(0, -4)));
  const bySlug = {};
  const byHex = {};
  const keywords = {};

  for (const hex of fileSet) {
    byHex[hex] = hex;
  }

  let data;
  try {
    data = JSON.parse(
      fs.readFileSync(
        path.join(path.dirname(require.resolve('unicode-emoji-json/package.json')), 'data-by-emoji.json'),
        'utf8',
      ),
    );
  } catch {
    data = {};
  }

  for (const [emoji, meta] of Object.entries(data)) {
    let key = emojiToKey(emoji);
    if (!fileSet.has(key)) {
      const full = [...emoji].map((c) => c.codePointAt(0).toString(16)).join('-');
      if (fileSet.has(full)) key = full;
      else if (fileSet.has(`${key}-fe0f`)) key = `${key}-fe0f`;
      else continue;
    }
    const slug = String(meta.slug || '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_|_$/g, '');
    if (slug) bySlug[slug] = key;
    const nameAlias = String(meta.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (nameAlias && !bySlug[nameAlias]) bySlug[nameAlias] = key;

    const words = String(meta.name || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2);
    for (const w of words) {
      if (!keywords[w]) keywords[w] = slug || key;
    }
  }

  // Handy aliases for explainers + common GitHub/Slack shortcodes
  // (unicode-emoji-json uses CLDR slugs like bullseye; models often emit dart).
  for (const [slug, hex] of Object.entries(EMOJI_SLUG_ALIASES)) {
    if (fileSet.has(hex)) bySlug[slug] = hex;
  }

  return {
    version: TWEMOJI_VERSION,
    generatedAt: new Date().toISOString(),
    count: files.length,
    bySlug,
    byHex,
    keywords,
    notice: TWEMOJI_NOTICE,
  };
}

/**
 * Copy npm @twemoji/svg into cache and write catalog.json.
 */
export function setupTwemoji({ log = () => {} } = {}) {
  const src = npmSvgDir();
  if (!src || !fs.existsSync(src)) {
    throw new ApexError(`npm package ${TWEMOJI_PACK} not found`, {
      code: 'twemoji_missing',
      rule: 'setup',
      hint: `Run: npm install ${TWEMOJI_PACK} && npm run setup:twemoji`,
    });
  }

  const dest = twemojiSvgDir();
  fs.mkdirSync(dest, { recursive: true });
  log(`twemoji: copying SVG from ${src}`);
  const svgs = fs.readdirSync(src).filter((f) => f.endsWith('.svg'));
  let n = 0;
  for (const f of svgs) {
    fs.copyFileSync(path.join(src, f), path.join(dest, f));
    n++;
    if (n % 500 === 0) log(`twemoji: copied ${n}/${svgs.length}`);
  }
  log(`twemoji: copied ${n} SVG files → ${dest}`);

  const catalog = buildCatalogFromSvgDir(dest);
  fs.writeFileSync(twemojiCatalogPath(), JSON.stringify(catalog) + '\n');
  fs.writeFileSync(
    twemojiMetaPath(),
    JSON.stringify(
      {
        version: TWEMOJI_VERSION,
        pack: TWEMOJI_PACK,
        count: n,
        installedAt: new Date().toISOString(),
        notice: TWEMOJI_NOTICE,
      },
      null,
      2,
    ) + '\n',
  );
  log(`twemoji: catalog ${Object.keys(catalog.bySlug).length} shortcodes`);
  return probeTwemoji();
}

let catalogCache = null;

export function loadTwemojiCatalog() {
  if (catalogCache) return catalogCache;
  const p = twemojiCatalogPath();
  if (!fs.existsSync(p)) {
    throw new ApexError('Twemoji catalog missing', {
      code: 'twemoji_missing',
      path: p,
      rule: 'twemoji_missing',
      hint: 'Run: npm run setup:twemoji',
    });
  }
  catalogCache = JSON.parse(fs.readFileSync(p, 'utf8'));
  return catalogCache;
}

export function clearTwemojiCatalogCache() {
  catalogCache = null;
}

/**
 * Map a shortcode to a Twemoji hex key.
 * Order: exact slug → aliases → `${slug}_…` / `…_${slug}` fuzzy → keyword → soft fallback.
 * Soft fallback keeps Make from failing on Autogenerate inventions when Twemoji is installed.
 */
export function lookupEmojiSlugKey(slug, cat = loadTwemojiCatalog()) {
  const s = String(slug || '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (cat.bySlug[s]) return cat.bySlug[s];
  if (EMOJI_SLUG_ALIASES[s]) return EMOJI_SLUG_ALIASES[s];

  let bestHex = null;
  let bestScore = Infinity;
  for (const [name, hex] of Object.entries(cat.bySlug)) {
    let score = null;
    if (name.startsWith(`${s}_`)) score = 100 + (name.length - s.length);
    else if (name.endsWith(`_${s}`)) score = 300 + (name.length - s.length);
    else if (name.includes(`_${s}_`)) score = 400 + name.length;
    if (score != null && score < bestScore) {
      bestScore = score;
      bestHex = hex;
    }
  }
  if (bestHex) return bestHex;

  const kw = cat.keywords?.[s];
  if (kw) {
    if (cat.bySlug[kw]) return cat.bySlug[kw];
    if (EMOJI_SLUG_ALIASES[kw]) return EMOJI_SLUG_ALIASES[kw];
    if (/^[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(kw)) return kw.toLowerCase();
  }

  for (const fb of EMOJI_FALLBACK_POOL) {
    const hex = cat.bySlug[fb] || EMOJI_SLUG_ALIASES[fb];
    if (hex) return hex;
  }
  const first = Object.values(cat.bySlug || {})[0];
  return first || null;
}

/**
 * Resolve emoji:rocket | emoji/1f680.svg | emoji:1f680 → absolute SVG path.
 */
export function resolveTwemojiRef(ref) {
  const raw = String(ref || '')
    .trim()
    .replace(/\\/g, '/');
  let key = null;

  if (/^emoji:[0-9a-f]+(?:-[0-9a-f]+)*$/i.test(raw)) {
    key = raw.slice(6).toLowerCase();
  } else if (/^emoji\/[0-9a-f]+(?:-[0-9a-f]+)*\.svg$/i.test(raw)) {
    key = path.basename(raw, '.svg').toLowerCase();
  } else if (/^emoji:[a-z0-9_]+$/i.test(raw)) {
    const slug = raw.slice(6).toLowerCase();
    const cat = loadTwemojiCatalog();
    key = lookupEmojiSlugKey(slug, cat);
    if (!key) {
      throw new ApexError(`unknown emoji shortcode "${slug}"`, {
        code: 'bad_asset',
        path: 'image',
        rule: 'emoji_unknown',
        hint: 'Use emoji:rocket or emoji:1f680 — run setup:twemoji and check shortcodes.',
      });
    }
  } else {
    throw new ApexError(`invalid emoji image ref "${raw}"`, {
      code: 'bad_asset',
      path: 'image',
      rule: 'asset_path',
      hint: 'Use "emoji:shortcode" or "emoji/1f680.svg".',
    });
  }

  const abs = path.join(twemojiSvgDir(), `${key}.svg`);
  if (!fs.existsSync(abs)) {
    throw new ApexError(`missing Twemoji file ${key}.svg`, {
      code: 'twemoji_missing',
      path: abs,
      rule: 'asset_missing',
      hint: 'Run: npm run setup:twemoji',
    });
  }
  return {
    abs,
    key,
    relative: `emoji:${key}`,
    display: `emoji:${key}`,
  };
}

export function isEmojiImageRef(ref) {
  if (ref == null || typeof ref !== 'string') return false;
  const r = ref.trim().replace(/\\/g, '/');
  return r.startsWith('emoji:') || r.startsWith('emoji/');
}

const STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'onto',
  'over',
  'under',
  'about',
  'when',
  'then',
  'than',
  'now',
  'are',
  'was',
  'were',
  'been',
  'have',
  'has',
  'had',
  'will',
  'can',
  'may',
  'not',
  'you',
  'your',
  'our',
  'their',
]);

/** Curated shortcodes for when keyword match misses (aliases from catalog extras). */
export const EMOJI_FALLBACK_POOL = [
  'star',
  'lightbulb',
  'check',
  'rocket',
  'gear',
  'globe',
  'fire',
  'package',
  'book',
  'chart',
  'lock',
  'search',
  'trophy',
  'hammer',
  'cloud',
  'link',
  'mail',
  'phone',
  'computer',
  'calendar',
];

function pickFallbackEmoji(cat, used) {
  for (const slug of EMOJI_FALLBACK_POOL) {
    if (used.has(slug)) continue;
    if (cat.bySlug[slug]) return `emoji:${slug}`;
  }
  for (const slug of Object.keys(cat.bySlug)) {
    if (!used.has(slug)) return `emoji:${slug}`;
  }
  const first = Object.keys(cat.bySlug)[0];
  return first ? `emoji:${first}` : null;
}

/**
 * Keyword → shortcode assign helper.
 * @param {{ used?: Set<string>, fallback?: boolean }} [opts]
 * @returns {string|null} emoji:slug or null
 */
export function suggestEmojiForText(text, { used = new Set(), fallback = false } = {}) {
  const probe = probeTwemoji();
  if (!probe.ok) return null;
  const cat = loadTwemojiCatalog();
  const words = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w));

  // Prefer exact shortcode hits before fuzzy keyword map.
  for (const w of words) {
    if (cat.bySlug[w] && !used.has(w)) return `emoji:${w}`;
  }
  for (const w of words) {
    const kw = cat.keywords[w];
    if (kw && !used.has(kw)) return `emoji:${kw}`;
  }
  if (fallback) return pickFallbackEmoji(cat, used);
  return null;
}

const LIST_LAYOUTS = new Set(['steps', 'cards', 'flow', 'timeline', 'funnel']);
const HERO_LAYOUTS = new Set(['title', 'stat', 'quote', 'chart', 'split', 'figure', 'bleed']);

/**
 * Fill every visual point with emoji:image when Twemoji is ready.
 * List items / compare sides get per-point images; title/stat/quote/chart get scene hero.
 */
export function assignEmojiToScenes(scenes, { overwrite = false } = {}) {
  const next = structuredClone(scenes);
  const used = new Set();
  const assigned = [];
  const probe = probeTwemoji();
  if (!probe.ok) return { scenes: next, assigned };

  const tryFill = (obj, label, textBits) => {
    if (!obj || typeof obj !== 'object') return;
    const existing = obj.image != null ? String(obj.image) : '';
    if (existing.startsWith('assets/')) return;
    if (existing && !overwrite) return;
    const suggestion = suggestEmojiForText(textBits.join(' '), { used, fallback: true });
    if (!suggestion) return;
    obj.image = suggestion;
    used.add(suggestion.replace(/^emoji:/, ''));
    assigned.push({ path: label, image: suggestion });
  };

  for (const [id, scene] of Object.entries(next)) {
    if (!scene || typeof scene !== 'object') continue;
    const layout = String(scene.layout || '');

    if (LIST_LAYOUTS.has(layout) && Array.isArray(scene.items)) {
      scene.items.forEach((it, i) =>
        tryFill(it, `${id}/items/${i}`, [it?.text, it?.icon, it?.clipart, id]),
      );
      continue;
    }

    if (layout === 'compare') {
      if (scene.left) {
        tryFill(scene.left, `${id}/left`, [scene.left.title, scene.left.text, scene.left.icon]);
      }
      if (scene.right) {
        tryFill(scene.right, `${id}/right`, [scene.right.title, scene.right.text, scene.right.icon]);
      }
      continue;
    }

    if (HERO_LAYOUTS.has(layout) || !LIST_LAYOUTS.has(layout)) {
      tryFill(scene, id, [id, scene.title, scene.subtitle, scene.caption, scene.text, scene.value]);
      if (Array.isArray(scene.items)) {
        scene.items.forEach((it, i) => tryFill(it, `${id}/items/${i}`, [it?.text, it?.icon]));
      }
      if (scene.left) tryFill(scene.left, `${id}/left`, [scene.left.title, scene.left.text]);
      if (scene.right) tryFill(scene.right, `${id}/right`, [scene.right.title, scene.right.text]);
    }
  }

  return { scenes: next, assigned };
}

/** Path to NOTICE snippet for packaging. */
export function twemojiNoticeFile() {
  return path.join(ROOT, 'NOTICE');
}

export function ensureTwemojiNotice() {
  const noticePath = twemojiNoticeFile();
  const block = `${TWEMOJI_NOTICE}\n`;
  if (!fs.existsSync(noticePath)) {
    fs.writeFileSync(noticePath, `# Third-party notices\n\n## Twemoji\n\n${block}`);
    return;
  }
  const cur = fs.readFileSync(noticePath, 'utf8');
  if (!cur.includes('Twemoji')) {
    fs.writeFileSync(noticePath, `${cur.trimEnd()}\n\n## Twemoji\n\n${block}`);
  }
}
