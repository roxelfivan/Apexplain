/**
 * Concise master skill/component catalog for Autogenerate.
 * Built from live sources so pick-lists stay accurate without dumping full SKILL.md.
 */
import {
  FREEFORM_CLASSES,
  FREEFORM_PATTERN_IDS,
  FREEFORM_PATTERNS,
} from './hyperframes/creative-classes.js';
import { listRegistryIds } from './hyperframes/registry.js';
import { BEATS, LAYOUTS } from './scenes.js';

/**
 * @param {{ slidesMode?: boolean, speakerIds?: string[], speakers?: Record<string,{label?:string}>|null }} [opts]
 * @returns {string}
 */
export function buildMasterSkillCatalog({
  slidesMode = false,
  speakerIds = [],
  speakers = null,
} = {}) {
  const ids = (speakerIds || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const labeled = ids.map((id) => {
    const label = speakers?.[id]?.label != null ? String(speakers[id].label).trim() : '';
    return label && label !== id ? `${id}=${label}` : id;
  });

  const patternRows = FREEFORM_PATTERNS.map((p) => `${p.id}:${p.use}`).join(' · ');
  const overlays = listRegistryIds({ kind: 'overlay' }).join(', ');
  const transitions = 'dissolve, blur, zoom';
  const captionSkins = 'pill, kinetic, editorial, karaoke';
  const charts = listRegistryIds({ kind: 'chart' }).join(', ');
  const softIn = [...LAYOUTS].join(', ');
  const beats = [...BEATS].join(', ');
  const classes = FREEFORM_CLASSES.slice(0, 28).join(', ') + ', …';

  const speakersBlock = ids.length
    ? [
        '### Speakers (HARD — Speakers tab only)',
        `Cast ONLY these ids (no inventing): ${labeled.join(', ')}.`,
        'Every id MUST appear in script.md via `## scene {speaker=id}` and/or `@id: line`.',
        'Rotate turns roughly evenly — never confine to a host/guest subset when more ids exist.',
        'Never Fish `<|speaker:N|>`. Never ids outside the list above.',
      ].join('\n')
    : [
        '### Speakers',
        'Speakers tab empty → single narrator; omit `{speaker=}` / `@id:`.',
        'If dialogue is requested with no Speakers map, invent short ids only then — Prefer configuring Speakers tab first.',
      ].join('\n');

  const visualBlock = slidesMode
    ? [
        '### SoftIn layouts (this run)',
        softIn,
        'Lists: 2–4 items; cue:"sentence"; open/close → title/bleed/quote.',
      ].join('\n')
    : [
        '### Free-form patterns (this run — pick ONE id/scene; vary middles)',
        patternRows,
        `Pattern ids: ${FREEFORM_PATTERN_IDS.join(', ')}.`,
        `Classes (prefer): ${classes}.`,
        'Beats (optional alias): ' + beats + '.',
        'Each scene: html + tweens (middles 5–12). Transforms/opacity only. Lock with `"sentence":N`.',
      ].join('\n');

  return [
    '# Master skill catalog (reference before writing)',
    'Use ONLY components listed here. Prefer catalog picks over inventing new systems.',
    '',
    speakersBlock,
    '',
    visualBlock,
    '',
    slidesMode
      ? [
          '### Registry (SoftIn run — optional)',
          `transition: ${transitions}; captionSkin: ${captionSkins}; overlays: ${overlays}`,
          'SoftIn may omit registry; Creative free-form MUST emit it.',
        ].join('\n')
      : [
          '### Registry (HARD on Creative free-form → video.json)',
          `transition: ${transitions} (pick one; default dissolve)`,
          `captionSkin: ${captionSkins} (prefer kinetic 16:9 / karaoke 9:16; not pill unless calm lecture)`,
          `overlays: ${overlays} — 0–2 of {id,name,role,start,dur}; prefer one lower-third on open (~0.3–3s)`,
          `charts (paste into scene html when data beat): ${charts}`,
          'MUST emit `"registry": { "transition", "captionSkin", "overlays" }` every Creative run.',
        ].join('\n'),
    '',
    '### Craft (always)',
    'Claims on-screen; narration explains (not verbatim). [pause]/[#marker]. Reading floor max(0.7s, 0.3s×units).',
    'Motion per scene: fade 0.35–0.45, slidePx 14–18, stagger 0.05–0.07.',
    'No SoftIn enums in Creative; no remote URLs; no script/button/form/input.',
    'Returning token: reuse one emoji/visual on open + middle + close.',
    'Never invent stats. Rare {shown|spoken}.',
    '',
    '### Outputs',
    slidesMode
      ? '{ "script", "scenes", "exactSpeech", optional "registry" } — ## ids match scenes keys.'
      : '{ "script", "scenes", "exactSpeech", "registry" } — ## ids match scenes keys; registry REQUIRED.',
  ].join('\n');
}

/** Human docs for `apexplain docs catalog`. */
export function masterCatalogDocsBody(opts = {}) {
  return [
    '# Master skill catalog',
    '',
    'Autogenerate injects this catalog (built live from patterns + registry) **before** the skill excerpt.',
    '',
    '```',
    buildMasterSkillCatalog(opts),
    '```',
    '',
    'Sources: `src/hyperframes/creative-classes.js`, `templates/registry/manifest.json`, SoftIn `LAYOUTS`, Speakers tab.',
  ].join('\n');
}
