/**
 * Load skills/apexplain/SKILL.md for Autogenerate + agents.
 * Autogenerate system prompts are derived from this file so UI and skill stay aligned.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CLIPART_NAMES } from './clipart.js';
import { freeformPatternGuidance } from './hyperframes/creative-classes.js';
import { hyperuiAutogenerateGuidance } from './hyperui.js';
import { buildMasterSkillCatalog } from './master-catalog.js';
import { ROOT } from './paths.js';

export const SKILL_PATH = path.join(ROOT, 'skills', 'apexplain', 'SKILL.md');

/** Strip YAML frontmatter from a skill markdown file. */
export function stripFrontmatter(md) {
  const s = String(md || '');
  if (!s.startsWith('---')) return s.trim();
  const end = s.indexOf('\n---', 3);
  if (end === -1) return s.trim();
  return s.slice(end + 4).trim();
}

/**
 * Split markdown into ## sections (heading text → body including heading line).
 * @param {string} body
 * @returns {Map<string, string>}
 */
export function splitMarkdownSections(body) {
  const map = new Map();
  const text = String(body || '');
  const re = /^## (.+)$/gm;
  const hits = [...text.matchAll(re)];
  if (!hits.length) {
    map.set('', text.trim());
    return map;
  }
  const preamble = text.slice(0, hits[0].index).trim();
  if (preamble) map.set('', preamble);
  for (let i = 0; i < hits.length; i++) {
    const title = hits[i][1].trim();
    const start = hits[i].index;
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    map.set(title, text.slice(start, end).trim());
  }
  return map;
}

/**
 * Creative Autogenerate: drop SoftIn layout/motion tables and install fluff.
 * Pattern skeletons live in the output contract (not duplicated here).
 */
function creativeSkillExcerpt(sections) {
  const take = (title) => sections.get(title) || '';
  const freeform = take('HyperFrames free-form (Creative default)')
    // Skeletons / pick-list live in freeformPatternGuidance() — keep a short pointer.
    .replace(
      /### Free-form beat patterns[\s\S]*?(?=### Offline HyperUI|Autogenerate \(UI|\n## |$)/,
      '### Free-form beat patterns\n\nPick pattern ids from the contract pick-list (hero/stat/compare/cards/steps/flow/timeline/quote/bars/chips). Emit raw `html`+`tweens`; never SoftIn `layout` enums.\n\n',
    );
  const motionLean = [
    '## Motion (Creative)',
    'Every scene needs a `"motion"` object: `{ "fade": 0.35–0.45, "slidePx": 14–18, "stagger": 0.05–0.07 }`.',
    'Lock reveals with tween `"sentence":N` (prefer over SoftIn cue). Middles: 5–12 tweens; transforms/opacity only (autoAlpha, x, y, scale, scaleX, rotation) — absolute `"at"` / sentence times on the timeline.',
    'Craft: ≥1 entrance tween per spoken sentence + 2–4 mid-scene flourishes (pulse/kick with finite repeat — never `repeat:-1`).',
    'Titles/hero text land then hold — no continuous yoyo on `.headline` / `.big-num` / `.quote-text`.',
    'Ease by role: arrivals `expo.out`/`power4.out`; exits `power3.in` (shorter); overlap 30–50%. Vary eases — never one ease for every tween.',
    'Prefer a declared motion treatment per beat (hero settle / list stagger / bar grow) — avoid “slideshow tell” where every element is the same fade+slide-up.',
    'Reading floor: each sentence-locked reveal holds ≥ `max(0.7s, 0.3s × units)` until the next reveal/exit (cut on-screen words if short).',
  ].join('\n');
  const parts = [
    '# Apexplain (Creative free-form)',
    'HyperFrames loop: story (one idea, grounded open) → html+tweens clips → script.md as VO clock → lint/Make. SoftIn OFF.',
    'script.md is the editable VO (clones, pauses, speaker ids). scenes.json holds on-screen html — never bind spoken lines to data-var-text.',
    'Author `"html"` + `"tweens"` for kinetic HyperFrames.',
    take('Answer-first copy'),
    take('Spoken craft'),
    motionLean,
    take('Visual coherence')
      .replace(/\n- \*\*Deck arc\*\*[^\n]*/g, '')
      .replace(/Prefer Twemoji[\s\S]*?clipart only[^\n]*/g, 'Prefer CSS/typographic kinetic design; optional Twemoji `"image":"emoji:…"` when useful.')
      .replace(/reuse \*\*one\*\* concrete glyph[^\n]*/g, 'reuse one concrete emoji/short visual token on open + a middle + close'),
    take('Data honesty').replace(/`chart` \/ `stat`/g, '`stat` / bars'),
    take('Storyboard / beat recipes')
      .replace(/`steps`\/`flow`/g, 'steps/flow patterns')
      .replace(/`cards`/g, 'cards pattern')
      .replace(/still apply HyperFrames beat, copy, and motion rules per scene\./g, 'still invent distinct html+tweens per scene.'),
    freeform,
    take('Script rules'),
    take('Post-generate checklist')
      .replace(/SoftIn slides only:[^\n]*/g, '')
      .replace(/2\. SoftIn[\s\S]*?\n/g, ''),
  ].filter(Boolean);
  return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Drop CLI/install noise that does not help script/scene writing.
 * Creative mode strips SoftIn layout/motion legacy; slides mode keeps SoftIn sections.
 * @param {string} md
 * @param {{ slidesMode?: boolean }} [opts]
 */
export function skillBodyForAutogenerate(md, { slidesMode = false } = {}) {
  const body = stripFrontmatter(md)
    .replace(/^## Commands\n[\s\S]*?(?=\n## )/m, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (slidesMode) return body;
  return creativeSkillExcerpt(splitMarkdownSections(body));
}

let cachedRaw = null;
let cachedMtime = null;

export function loadSkillMarkdown({ force = false } = {}) {
  const st = fs.statSync(SKILL_PATH);
  const mtime = st.mtimeMs;
  if (!force && cachedRaw != null && cachedMtime === mtime) return cachedRaw;
  cachedRaw = fs.readFileSync(SKILL_PATH, 'utf8');
  cachedMtime = mtime;
  return cachedRaw;
}

function langContractLine(lang) {
  if (lang === 'zh-HK') {
    return 'This run: lang is zh-HK — Traditional Chinese (Hong Kong); end sentences with 。！？.';
  }
  if (lang === 'zh-CN') {
    return 'This run: lang is zh-CN — Mandarin Simplified Chinese; end sentences with 。！？.';
  }
  return 'This run: lang is en — English.';
}

/** Drama 3 performance craft for Autogenerate when TTS engine is drama. */
export function dramaAutogenerateContract(lang = 'en') {
  const zh = lang === 'zh-HK' || lang === 'zh-CN';
  return [
    '## Drama 3 performance (this run uses Drama TTS)',
    'Write directions and paired tags in script.md narration (editable in the Script editor). On-screen scenes.json text stays plain — never put tags on titles/items.',
    'Apexplain [pause] / [pause 0.8] = timeline silence between beats (keep using it). Drama in-voice cues use [short pause], [sigh], [laugh], [breath] — not bare [pause].',
    'Keep [#marker] for reveals. Keep {shown|spoken} rare for pronunciation only.',
    zh
      ? 'Prefer one short line direction per scene open in Chinese or English, e.g. [清晰、沉稳的讲解] or [calm, clear explainer].'
      : 'Prefer one short line direction per scene open, e.g. [calm, clear explainer] or [warm, measured]. Explainer tone — not theatrical melodrama.',
    'Paired tags (wrap words only): <whisper> <emphasis> <soft> <fast> <slow> <stress> <forceful>. Use sparingly — about 1–2 tagged phrases in the whole video (takeaway or contrast), not every sentence.',
    'Example: [calm, clear explainer] Cache cuts latency. The win is <emphasis>locality</emphasis>. [pause] Keep hot answers close.',
    'Default: one narrator. Do NOT emit Fish <|speaker:N|> tags, phoneme tags, or mid-line language wrappers.',
  ].join('\n');
}

/**
 * Multi-speaker casting guidance when the project has a speakers map
 * and/or the user asked for dialogue.
 * @param {{ speakerIds?: string[], speakers?: Record<string, { label?: string }>|null, ttsEngine?: string|null, dialogueRequested?: boolean }} opts
 */
export function multiSpeakerAutogenerateContract({
  speakerIds = [],
  speakers = null,
  ttsEngine = null,
  dialogueRequested = false,
} = {}) {
  const ids = (speakerIds || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const labeled =
    speakers && typeof speakers === 'object' && !Array.isArray(speakers)
      ? ids.map((id) => {
          const label = speakers[id]?.label != null ? String(speakers[id].label).trim() : '';
          return label && label !== id ? `${id} (${label})` : id;
        })
      : ids;
  const idList = labeled.length
    ? labeled.join(', ')
    : '(none configured — invent short ids like host, guest only if the user asked for dialogue)';
  const lines = [
    '## Multi-speaker casting (Speakers tab confinement)',
    dialogueRequested && ids.length
      ? 'Speakers tab is the ONLY cast — confine script.md to those ids.'
      : dialogueRequested
        ? 'Dialogue requested: USE speaker markup in script.md.'
        : 'Default: one narrator — omit {speaker=} / @id: unless Speakers tab lists ids.',
    `Speakers tab cast (source of truth — ALL ids, not a subset): ${idList}.`,
    'Markup: ## scene-id {speaker=id} and/or @id: Spoken line. Never Fish <|speaker:N|>. Never invent ids outside the list.',
  ];
  if (dialogueRequested && ids.length >= 1) {
    lines.push(
      `HARD confine: every Speakers id in [${ids.join(', ')}] MUST appear (≥1 turn each; prefer open + a middle). No other speaker ids.`,
    );
  }
  if (dialogueRequested && ids.length >= 2) {
    lines.push(
      'HARD even distribution: rotate @id: turns roughly evenly — do not confine to host/guest when more Speakers exist; with 3+ ids, no single id >~half the turns.',
      'If storyboard names only host/guest but Speakers lists more, still cast ALL Speakers-tab ids unless instruction explicitly excludes some.',
    );
  }
  if (ttsEngine === 'vocello') {
    lines.push(
      'Vocello TTS is single-voice; still write {speaker=}/@id: for every Speakers id (captions/cast). Drama/Kokoro Speakers maps keep Make confined to that cast.',
    );
  } else if (ttsEngine === 'kokoro' || ttsEngine === 'drama') {
    lines.push(
      `Engine ${ttsEngine}: each {speaker=}/@id: turn MUST use Speakers-tab voice/clone for that id — no other voices.`,
    );
  }
  return lines.join('\n');
}

/** Rough detect: storyboard / title asks for multi-voice dialogue. */
export function storyboardRequestsDialogue(text = '') {
  const s = String(text || '');
  if (!s.trim()) return false;
  return /multi[\s-]?speaker|dialogu?e|host\s*\/\s*guest|@host:|@guest:|\{speaker=|speakers?\s+host|cast(ing)?\s*:|所有\s*speakers?|speakers?\s*頁|每人|each\s+speaker|多人對[话話]|對話|对话|輪流|轮流/i.test(
    s,
  );
}

/**
 * System prompt for Settings LLM Autogenerate — skill first, then output contract.
 * @param {{ lang?: string, boardActive?: boolean, targetSeconds?: number|null, lengthHint?: string|null, ttsEngine?: string }} opts
 */
export function buildAutogenerateSystemPrompt({
  lang = 'en',
  boardActive = false,
  targetSeconds = null,
  lengthHint = null,
  ttsEngine = null,
  speakerIds = null,
  speakers = null,
  dialogueRequested = false,
  /** SoftIn slide layouts — only when UI checkbox / video.visual=slides. Default false = HyperFrames beats. */
  slidesMode = false,
} = {}) {
  const slidesOn = !!slidesMode;
  const skill = skillBodyForAutogenerate(loadSkillMarkdown(), { slidesMode: slidesOn });
  const t = Number(targetSeconds);
  const lengthLine =
    lengthHint ||
    (Number.isFinite(t) && t >= 15
      ? `HARD: finished length about ${Math.round(t)} seconds (stay within ~15%). Fill every outline beat with enough spoken sentences on the first draft — not a generic 45–90s stub.`
      : 'If no targetSeconds is given, write enough speech for about 45–90 seconds.');
  const lengthBlock = [
    '## LENGTH (read first — non-negotiable)',
    lengthLine,
    'Obey each outline beat\'s minSentences and minWords/minChars. Expand scriptSkeleton fully.',
    'Match scenes.json item/series counts to spoken sentence counts when cue is "sentence".',
    'Under-writing vs targetSeconds fails the task. Do not produce a thin short stub.',
  ].join('\n');

  const dramaOn = ttsEngine === 'drama';
  const speakerIdList = Array.isArray(speakerIds) ? speakerIds : [];
  const catalog = buildMasterSkillCatalog({
    slidesMode: slidesOn,
    speakerIds: speakerIdList,
    speakers,
  });
  const visualContract = slidesOn
    ? [
        'PRIORITY: SoftIn layouts from Master catalog. Pick from layoutHints.',
        'scenes = SoftIn layout content keyed by scene id. Keep 2–4 items on lists; open/close title.',
        'HARD SoftIn: every middle uses a layoutHints layout; cue:"sentence" on lists.',
      ]
    : [
        'PRIORITY: free-form html+tweens from Master catalog patterns (SoftIn OFF).',
        'Each scene: div/span/h1/h2/p/img only + tweens (middles 5–12; autoAlpha/x/y/scale/scaleX/rotation). Time with "sentence":N or "at".',
        'Colours: pattern classes + video.theme only — no inline hex. One hero per scene.',
        'Tween shape: { "sel":".headline", "sentence":0, "dur":0.6, "ease":"power3.out", "from":{"autoAlpha":0,"y":36}, "to":{"autoAlpha":1,"y":0} }.',
        // Compact pattern table only (catalog already lists ids/uses).
        freeformPatternGuidance(),
        hyperuiAutogenerateGuidance(),
      ];
  const contract = [
    '## Autogenerate output contract',
    ...visualContract,
    slidesOn
      ? 'Return ONLY JSON: { "script": string, "scenes": object, "exactSpeech": string, optional "registry": object }.'
      : 'Return ONLY JSON: { "script": string, "scenes": object, "exactSpeech": string, "registry": object }. registry is REQUIRED on Creative.',
    slidesOn
      ? 'script = script.md VO. exactSpeech = Export WAV text (or ""). registry optional for SoftIn.'
      : 'script = script.md VO. exactSpeech = Export WAV (or ""). HARD registry: { "transition":"dissolve"|"blur"|"zoom", "captionSkin":"pill"|"kinetic"|"editorial"|"karaoke", "overlays":[{id,name,role,start,dur}] }. Prefer dissolve + kinetic (karaoke if 9:16); 0–2 overlays (one open lower-third typical).',
    boardActive
      ? 'HARD Exact Speech: preserve storyboard wording in exactSpeech; same ## scene ids; light [pause]/Drama cues when Drama; {speaker=}/@id: when casting applies. Empty storyboard spoken lines → exactSpeech "".'
      : 'exactSpeech may be "" without a storyboard; else mirror script with light pauses.',
    langContractLine(lang),
    slidesOn
      ? `clipart field: ONLY these exact names: ${CLIPART_NAMES.join(', ')}. Lucide names go in "icon", never "clipart".`
      : 'No SoftIn clipart/layout fields. Optional "image":"emoji:…" or "image":"assets/<file>" (listed assets only) + <img class="asset-img"> in html.',
    slidesOn
      ? 'HARD SoftIn: 2–4 list items; claims ≤~12 words; emoji/image on every visual point; one layoutHints pick per beat.'
      : 'HARD free-form: html+tweens every scene; vary pattern ids from catalog; ≥1 tween/sentence + 2–4 flourishes; no "layout"=pattern id; ALWAYS emit registry.',
    'HARD craft: claims on-screen; narration explains; [pause]/[#marker]; reading floor; never invent stats.',
    'ALWAYS per-scene motion: fade 0.35–0.45, stagger 0.05–0.07, slidePx 14–18.',
    dramaOn
      ? dramaAutogenerateContract(lang)
      : 'HARD: not Drama — no performance tags. Only [pause], [#marker], rare {shown|spoken}.',
    multiSpeakerAutogenerateContract({
      speakerIds: speakerIdList,
      speakers,
      ttsEngine,
      dialogueRequested: !!dialogueRequested,
    }),
    slidesOn
      ? 'Checklist: SoftIn + assets; items≥sentences; motion; returning token; Speakers confined.'
      : 'Checklist: catalog patterns; html+tweens; registry (transition+captionSkin+overlays); Speakers confined; reading floor.',
    boardActive
      ? 'Storyboard owns beat order/ids; invent visuals per scene. Obey payload.instruction. Never emit ## instruction in script.md.'
      : 'No storyboard: invent ## arc from title (no canned TOC). Spine FAMILIAR → DIG → MECHANISM → THESIS → CLOSE; vary catalog patterns.',
  ].join('\n');

  return [
    'You write Apexplain explainer videos. Order: LENGTH → Master catalog → skill craft → output contract. Prefer catalog components; do not invent outside it.',
    '',
    lengthBlock,
    '',
    catalog,
    '',
    '# Apexplain skill (craft)',
    skill,
    '',
    contract,
  ].join('\n');
}
