/**
 * Apexplain-native free-form beat pattern catalog.
 * HyperUI-inspired compositions + Basecoat-style short classes.
 * Recipes for Autogenerate html+tweens — not SoftIn layout enums.
 */

/** Allowed semantic classes for free-form scene HTML (must exist in creative-css). */
export const FREEFORM_CLASSES = Object.freeze([
  'kicker',
  'headline',
  'em',
  'sub',
  'big-num',
  'unit',
  'gap-row',
  'chip-row',
  'card-row',
  'step-col',
  'flow-row',
  'year-pair',
  'panel',
  'warn',
  'card',
  'value',
  'stat-value',
  'vs',
  'drift-arrow',
  'chip',
  'badge',
  'step-item',
  'step-num',
  'flow-node',
  'flow-arrow',
  'quote-text',
  'quote-attr',
  'bar-chart',
  'bar-row',
  'bar-label',
  'bar-track',
  'bar-fill',
  'tl',
  'tl-item',
  'tl-dot',
  'tl-body',
  'tl-time',
  'tl-title',
  'callout',
  'alert',
  'split',
  'split-col',
  'emoji',
  'hero-media',
  'hero-emoji',
  'asset-img',
  'hero-asset',
  'asset-feature',
]);

/**
 * @typedef {{ id: string, use: string, hooks: string, html: string }} FreeformPattern
 */

/** @type {FreeformPattern[]} */
export const FREEFORM_PATTERNS = Object.freeze([
  {
    id: 'hero',
    use: 'Open/close or single claim',
    hooks: '.kicker .headline .sub',
    html: '<div class="kicker">…</div><h1 class="headline">…</h1><p class="sub">…</p>',
  },
  {
    id: 'stat',
    use: 'One hero metric',
    hooks: '.big-num .sub',
    html: '<div class="kicker">…</div><div class="big-num">42<span class="unit">%</span></div><p class="sub">…</p>',
  },
  {
    id: 'compare',
    use: 'Two sides / before-after',
    hooks: '.panel .vs',
    html: '<div class="kicker">…</div><div class="gap-row"><div class="panel" data-i="0"><h3>…</h3><div class="value">…</div></div><div class="vs">≠</div><div class="panel warn" data-i="1"><h3>…</h3><div class="value">…</div></div></div>',
  },
  {
    id: 'cards',
    use: '2–3 claim tiles',
    hooks: '.card',
    html: '<div class="kicker">…</div><div class="card-row"><div class="card" data-i="0"><h3>…</h3><p class="value">…</p></div><div class="card" data-i="1"><h3>…</h3><p class="value">…</p></div></div>',
  },
  {
    id: 'steps',
    use: 'Ordered process',
    hooks: '.step-item .step-num',
    html: '<div class="kicker">…</div><div class="step-col"><div class="step-item" data-i="0"><div class="step-num">1</div><div>…</div></div><div class="step-item" data-i="1"><div class="step-num">2</div><div>…</div></div></div>',
  },
  {
    id: 'flow',
    use: 'Horizontal pipeline',
    hooks: '.flow-node .flow-arrow',
    html: '<div class="kicker">…</div><div class="flow-row"><div class="flow-node" data-i="0">…</div><div class="flow-arrow">→</div><div class="flow-node" data-i="1">…</div></div>',
  },
  {
    id: 'timeline',
    use: 'Chronology / roadmap',
    hooks: '.tl-item .tl-dot',
    html: '<div class="kicker">…</div><div class="tl"><div class="tl-item" data-i="0"><div class="tl-dot"></div><div class="tl-body"><div class="tl-time">…</div><div class="tl-title">…</div></div></div></div>',
  },
  {
    id: 'quote',
    use: 'Takeaway / attribution',
    hooks: '.quote-text .quote-attr',
    html: '<p class="quote-text">…</p><p class="quote-attr">— …</p>',
  },
  {
    id: 'bars',
    use: 'Relative magnitudes',
    hooks: '.bar-row .bar-fill',
    html: '<div class="kicker">…</div><div class="bar-chart"><div class="bar-row" data-i="0"><div class="bar-label">…</div><div class="bar-track"><div class="bar-fill" style="width:70%"></div></div></div></div>',
  },
  {
    id: 'chips',
    use: 'Tag / callout row',
    hooks: '.chip .badge',
    html: '<div class="kicker">…</div><div class="chip-row"><div class="chip" data-i="0">…</div><div class="badge" data-i="1">…</div></div>',
  },
]);

export const FREEFORM_PATTERN_IDS = Object.freeze(
  FREEFORM_PATTERNS.map((p) => p.id),
);

/** Compact pick-list for Autogenerate (skeletons only for the densest patterns). */
export function freeformPatternGuidance() {
  const rows = FREEFORM_PATTERNS.map(
    (p) => `| \`${p.id}\` | ${p.use} | ${p.hooks} |`,
  ).join('\n');
  const show = new Set(['hero', 'stat', 'cards', 'steps', 'timeline', 'bars']);
  const skeletons = FREEFORM_PATTERNS.filter((p) => show.has(p.id))
    .map((p) => `- **${p.id}:** \`${p.html}\``)
    .join('\n');
  return [
    'DEFAULT visual system: apexplain pattern classes (below). Pick ONE id per scene; vary across middles; emit raw html+tweens (not SoftIn layout enums).',
    '| id | use | tween hooks |',
    '| --- | --- | --- |',
    rows,
    'Skeleton examples (div/span/h1/h2/p/img only — never button/script/form; no remote URLs). Other ids follow the same hooks:',
    skeletons,
    'Prefer pattern classes (kicker, headline, big-num, panel, vs, card, step-*, flow-*, tl-*, quote-*, bar-*, chip, badge, callout, split). CTAs = .chip/.badge.',
    'Colours come from video.theme (studio|dark) via creative CSS vars — use classes, not inline color/background hex.',
    'Sizes: one hero per scene (headline/big-num). Prefer pattern classes — do not invent giant inline font-size; creative CSS scales type to the frame.',
    'Motion craft: ≥1 tween per spoken sentence (`"sentence":N`) + 2–4 flourishes; titles land then hold (no endless yoyo on hero text); transforms/opacity only; vary eases; avoid identical fade+slide-up on every element.',
    'Reading floor: hold each reveal ≥ max(0.7s, 0.3s×units) until the next reveal — cut on-screen words if the spoken beat is short.',
    'Photos: when the project has assets/, set "image":"assets/<exact-file>" and include <img class="asset-img hero-asset" src="./assets/<exact-file>" alt="" /> in html (Make injects/upgrades to hero-asset if missing). Prefer full-width rows (card-row / gap-row / split / flow-row) so components spread across the safe area — avoid a narrow centered stack.',
  ].join('\n');
}

/** Human-facing docs body for `apexplain docs freeform-patterns`. */
export function freeformPatternsDocBody() {
  const rows = FREEFORM_PATTERNS.map(
    (p) => `| \`${p.id}\` | ${p.use} | \`${p.hooks}\` |`,
  ).join('\n');
  const skeletons = FREEFORM_PATTERNS.map(
    (p) => `### ${p.id}\n\n\`\`\`html\n${p.html}\n\`\`\`\n\nTween hooks: \`${p.hooks}\``,
  ).join('\n\n');
  return `# Free-form beat patterns

Apexplain Creative scenes use free-form \`html\` + declarative GSAP \`tweens\` (not SoftIn layout enums).
Patterns are HyperUI-inspired compositions with Basecoat-style short classes, baked into creative CSS.

## Pick list

| id | use | tween hooks |
| --- | --- | --- |
${rows}

## Rules

- Scene-inner markup only: \`div\` / \`span\` / \`h1\` / \`h2\` / \`p\` / \`img\`
- Never \`<script>\`, \`<iframe>\`, \`<button>\`, \`<form>\`, \`<input>\`, or remote \`http(s)\` URLs
- Motion via declarative tweens (transforms + opacity); lock reveals with \`"sentence":N\`
- ≥1 tween per spoken sentence + 2–4 mid-scene flourishes; titles land then hold (no continuous yoyo on hero text); vary eases; avoid slideshow-tell (same fade+slide on every element)
- Reading floor: each reveal holds ≥ \`max(0.7s, 0.3s × units)\` until the next reveal/exit
- Prefer these short classes over inventing Tailwind-style utility soup
- Colours follow \`video.theme\` (\`studio\`|\`dark\`) — do not hardcode inline colour hex
- One hero idea per scene; prefer pattern classes over inline \`font-size\` (CSS scales to frame)
- Vary pattern id across middle scenes; pair with 5–12 tweens

## Skeletons

${skeletons}

## Related

- Skill: \`skills/apexplain/SKILL.md\` (§ HyperFrames free-form)
- CSS: \`src/hyperframes/creative-css.js\`
- Catalog: \`src/hyperframes/creative-classes.js\`
`;
}
