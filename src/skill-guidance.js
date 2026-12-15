/**
 * Load skills/apexplain/SKILL.md for Autogenerate + agents.
 * Autogenerate system prompts are derived from this file so UI and skill stay aligned.
 */
import fs from 'node:fs';
import path from 'node:path';
import { CLIPART_NAMES } from './clipart.js';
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
 * Drop CLI/install noise that does not help script/scene writing.
 * Keeps Layouts, Script rules, Language, Files, Output.
 */
export function skillBodyForAutogenerate(md) {
  const body = stripFrontmatter(md);
  // Remove the Commands fenced block + heading — models don't need CLI how-to.
  return body
    .replace(/^## Commands\n[\s\S]*?(?=\n## )/m, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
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
    '## Multi-speaker casting',
    dialogueRequested && ids.length
      ? 'Speakers tab is configured: USE speaker markup in script.md for EVERY listed id.'
      : dialogueRequested
        ? 'Dialogue / multiple voices requested: USE speaker markup in script.md.'
        : 'Default: one narrator — omit {speaker=} / @id: unless Speakers tab lists ids or the user asked for dialogue.',
    `Speakers tab cast (source of truth — use ALL of these when casting is on, not a host/guest subset): ${idList}.`,
    'Markup: ## scene-id {speaker=id} for a scene default and/or @id: Spoken line for a turn. Never invent Fish <|speaker:N|> tags or ids missing from the list above.',
  ];
  if (dialogueRequested && ids.length >= 1) {
    lines.push(
      `HARD: script.md MUST include ## scene {speaker=id} or @id: line for every Speakers id. Every id in [${ids.join(', ')}] must speak at least once (preferably in open and again in a middle beat).`,
    );
  }
  if (dialogueRequested && ids.length >= 2) {
    lines.push(
      `HARD even distribution: rotate @id: turns so spoken lines are roughly even across those ids — do not confine the script to host/guest when more Speakers exist, and no single id should take more than about half the turns when there are 3+ speakers.`,
      'If the storyboard only names host/guest but Speakers tab lists more ids, still cast ALL Speakers-tab ids unless the storyboard explicitly excludes some.',
    );
  }
  if (ttsEngine === 'vocello') {
    lines.push(
      'Vocello stays single-voice for TTS. Still write {speaker=}/@id: for every Speakers id. When Speakers map Drama/Kokoro clones, make prefers that engine so voice stays confined to Speakers.',
    );
  } else if (ttsEngine === 'kokoro' || ttsEngine === 'drama') {
    lines.push(
      `Engine ${ttsEngine}: voice generation MUST use video.json Speakers assignments (Kokoro voice id / Drama clone id) for each {speaker=}/@id: turn — no other voices.`,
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
  const skill = skillBodyForAutogenerate(loadSkillMarkdown());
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
  const slidesOn = !!slidesMode;
  const visualContract = slidesOn
    ? [
        'PRIORITY: SoftIn slide layouts (user opted in). Author scenes.json with SoftIn "layout" kinds (title, steps, cards, compare, flow, stat, chart, timeline, quote, funnel, split, figure, bleed). Pick from layoutHints.',
        'scenes = SoftIn layout content keyed by scene id. Keep 2–4 items on lists; open/close title.',
        'HARD SoftIn slides: every middle scene uses a layout from layoutHints; cue:"sentence" on lists; do not invent HyperFrames-only beat names as the primary field (optional "beat" alias OK).',
      ]
    : [
        'PRIORITY (non-negotiable): HyperFrames FREE-FORM HTML + declarative GSAP FIRST, then voice/script. SoftIn slide layouts are OFF. Do NOT use SoftIn layout enums or Apexplain beat templates as the primary authoring form.',
        'scenes = scenes.json keyed by scene id. Each scene MUST include "html" (scene-inner markup only — no <html>/<body>/<script>/<iframe>) and "tweens" (array of seek-safe fromTo specs). Make wraps each scene as a HyperFrames clip (data-start/data-duration) and builds a paused GSAP timeline from your tweens — it does NOT eval arbitrary JavaScript.',
        'HARD free-form kinetic: every middle scene needs rich HTML (multiple elements with classes) + 5–12 tweens. Prefer transforms/opacity only in from/to (autoAlpha, x, y, scale, scaleX, rotation — never top/left/width/height). Time tweens with "sentence":0|1|2… to lock to VO, or "at" local seconds. Add optional title/kicker for labels. Twemoji: <img class="emoji" src="./assets/<hex>.svg"> only after emoji assign, or put "image":"emoji:shortcode" alongside html for post-processing — prefer plain text + CSS shapes when unsure.',
        'Tween shape: { "sel":".headline", "sentence":0, "dur":0.6, "ease":"power3.out", "from":{"autoAlpha":0,"y":36}, "to":{"autoAlpha":1,"y":0} }. Optional stagger/yoyo/repeat (finite). Open/close may be fewer tweens but still use html+tweens.',
      ];
  const contract = [
    '## Autogenerate output contract',
    ...visualContract,
    'Return ONLY a JSON object: { "script": string, "scenes": object, "exactSpeech": string }.',
    'script = full script.md text (narration that lands on visual reveals / captions).',
    'exactSpeech = optional script.md-format narration for Export WAV Exact Speech tab.',
    boardActive
      ? 'HARD Exact Speech: when storyboard is present, exactSpeech MUST preserve the storyboard’s exact spoken wording (do not paraphrase away the user’s lines). Same ## scene-id structure as script. Add performance: apexplain [pause] / [pause N], and when Drama TTS is on also light [direction], [sigh]/[short pause], sparingly <emphasis>…</emphasis>. Include {speaker=}/@id: when multi-speaker casting applies. If the storyboard has no spoken lines, set exactSpeech to "".'
      : 'exactSpeech may be "" when there is no storyboard; otherwise mirror script with light pauses/emotions for Export WAV.',
    slidesOn
      ? 'Follow Layout / Script / Language / Professional layout rules in the Apexplain skill (SoftIn layouts opted in).'
      : 'Follow Script / Language / Professional copy rules in the Apexplain skill above. SoftIn slides OFF — author free-form HyperFrames html+tweens (skill SoftIn layout tables are legacy only).',
    langContractLine(lang),
    `clipart field: ONLY these exact names: ${CLIPART_NAMES.join(', ')}.`,
    'Lucide names (map, home, train, globe, …) go in "icon", never in "clipart".',
    slidesOn
      ? 'HARD professional layout: list layouts use 2–4 items (3 preferred); each on-screen line is a short CLAIM (≤~12 words); title cover/close = short title + optional subtitle + one hero image; plain words only.'
      : 'HARD professional free-form copy: on-screen text is short CLAIMS (≤~12 words per line); one hero idea per scene; plain words only (no markdown *, #, -). HTML may use div/span/h1/h2/p/img with classes — invent layout freely (columns, stacks, big numbers, arrows).',
    'HARD answer-first + spoken craft: on-screen text is claims; narration explains — do not read every on-screen word verbatim; use [pause] between heavy beats; [#marker] when a reveal must lock to speech. Reading floor: each title/list line/quote needs at least max(0.7s, 0.3s × word count) of that scene’s speech while visible; with cue sentence, size the matching sentence; cut on-screen words if it cannot fit.',
    'HARD data honesty: never invent chart/stat numbers — values must appear in script or user brief.',
    slidesOn
      ? 'REQUIRED Twemoji: put "image":"emoji:shortcode" on EVERY visual point — each steps/cards/flow/timeline/funnel item, each compare left/right, and the scene hero for title/stat/quote/chart/split/figure/bleed. Keep one metaphor family. User photos use "image":"assets/name.jpg".'
      : 'Images: prefer CSS/typographic kinetic design. Optional "image":"emoji:shortcode" on the scene for post-assign, or <img class="emoji" src="./assets/NAME"> only for files that will exist under assets/. User photos: "image":"assets/name.jpg". Do not use remote http(s) URLs in html.',
    slidesOn
      ? 'CRITICAL layout pick: choose ONE SoftIn layout from layoutHints by what the beat shows. Open/close→title (close may be quote). Do NOT round-robin. Allowed layouts: title, cards, steps, compare, flow, stat, chart, timeline, quote, funnel, split, figure, bleed.'
      : 'CRITICAL free-form: every scene MUST have non-empty "html" and a "tweens" array. Vary composition per middle scene (do not clone the same markup). Lock reveals to speech with "sentence":N. Do NOT emit SoftIn layout-only scenes. Do NOT emit beat-template-only scenes (hook/stack/…) without html.',
    slidesOn
      ? 'Do NOT round-robin layouts. Do NOT default middle scenes to cards. Do not repeat the same middle layout twice in a row.'
      : 'Do NOT round-robin identical HTML. Mid-scene kicks: extra tweens with yoyo/repeat 1–2 on scale after a reveal. Aim ≥1 tween per spoken sentence plus 2–4 flourish tweens.',
    'One visual hero idea per scene.',
    slidesOn ? 'cue must be exactly "sentence" or omitted.' : 'cue may be "sentence" when you also keep items for tooling; free-form timing should prefer tween "sentence" indices.',
    'ALWAYS include a per-scene "motion" object: fade 0.35, stagger 0.05–0.07, slidePx 14–18. Do not omit motion; do not set enabled:false.',
    'Do not wrap ordinary words in curly braces. Only use {shown|spoken} when on-screen text must differ from TTS (example: {API|A P I}). Prefer plain words.',
    dramaOn
      ? dramaAutogenerateContract(lang)
      : 'HARD: TTS is not Drama this run — do NOT emit Drama directions like [warm, steady] / [sigh] / [short pause], and do NOT emit paired tags <whisper> <emphasis> <soft> <fast> <slow> <stress> <forceful>. Use only [pause], [#marker], and rare {shown|spoken}.',
    multiSpeakerAutogenerateContract({
      speakerIds: Array.isArray(speakerIds) ? speakerIds : [],
      speakers,
      ttsEngine,
      dialogueRequested: !!dialogueRequested,
    }),
    slidesOn
      ? 'Checklist before finishing: SoftIn layout on every scene; emoji (or assets/) on every visual point; items ≥ spoken sentences on middles; motion; returning token; reading floor; script narrates the slides.'
      : 'Checklist before finishing: every scene has "html" + "tweens" (≥5 on middles); no <script>; transforms/opacity only; sentence-locked reveals; motion object; reading floor; script narrates the visuals. SoftIn slides checkbox is OFF.',
    boardActive
      ? slidesOn
        ? 'The user storyboard is authoritative for beat order, scene ids, and notes. Still pick SoftIn layout from layoutHints.'
        : 'The user storyboard is authoritative for beat order, scene ids, and notes. Still invent distinct free-form html+tweens per scene.'
      : slidesOn
        ? 'Follow outline scene ids and headings; pick SoftIn layout per scene using layoutHints.'
        : 'Follow outline scene ids and headings; invent free-form html+tweens per scene (vary composition).',
  ].join('\n');

  return [
    'You write Apexplain explainer videos. Obey LENGTH first, then the skill, then the output contract.',
    '',
    lengthBlock,
    '',
    '# Apexplain skill (source of truth)',
    skill,
    '',
    contract,
  ].join('\n');
}
