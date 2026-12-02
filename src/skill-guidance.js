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
    'Only if the user explicitly asked for multiple voices/dialogue: use apexplain ## scene {speaker=library-id} or @library-id: line (library ids from Settings Voice clone). Never invent speaker ids.',
  ].join('\n');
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
  const contract = [
    '## Autogenerate output contract',
    'Return ONLY a JSON object: { "script": string, "scenes": object }.',
    'script = full script.md text. scenes = scenes.json object keyed by scene id.',
    'Follow every Layout / Script / Language / Professional layout rule in the Apexplain skill above.',
    langContractLine(lang),
    `clipart field: ONLY these exact names: ${CLIPART_NAMES.join(', ')}.`,
    'Lucide names (map, home, train, globe, …) go in "icon", never in "clipart".',
    'HARD professional layout: list layouts use 2–4 items (3 preferred); each on-screen line is a short CLAIM (≤~12 words), not a topic label; title cover/close = short title + optional one-line subtitle + one hero image — no dense body copy; plain words only (no markdown *, #, - on screen).',
    'HARD answer-first + spoken craft: on-screen text is claims; narration explains — do not read every on-screen word verbatim; use [pause] between heavy beats; [#marker] when a reveal must lock to speech. Reading floor: each title/list line/quote needs at least max(0.7s, 0.3s × word count) of that scene’s speech while visible; with cue sentence, size the matching sentence; cut on-screen words if it cannot fit.',
    'HARD data honesty: never invent chart/stat numbers — values must appear in script or user brief.',
    'REQUIRED Twemoji: put "image":"emoji:shortcode" on EVERY visual point — each steps/cards/flow/timeline/funnel item, each compare left/right, and the scene hero for title/stat/quote/chart/split/figure/bleed (e.g. emoji:rocket, emoji:fire, emoji:lock, emoji:lightbulb, emoji:globe). Keep one metaphor family across the video. Returning token: reuse ONE concrete glyph (same clipart name or same emoji shortcode) on the open, at least one middle mechanism scene, and the close. User photos use "image":"assets/name.jpg" instead. Do not stack icon+clipart+image on the same point.',
    'Optional clipart for mechanisms only; Lucide icon only as a small accent when image is already set. Prefer stat for one big number; chart when 2–5 comparable numeric points exist.',
    'CRITICAL layout pick: for each middle beat, quickly choose ONE layout from that beat\'s layoutHints (or the skill decision table) based on what the beat *shows* — one photo+claim→split (prefer) or figure; ordered→steps, cause/pipeline/merge→flow, filter/narrow→funnel, two sides→compare, parts→cards (or split if a catalog photo fits), one number→stat, 2–5 numbers/trend→chart, history/time→timeline, key line→quote. Open/close→title (close may be quote; rare bleed). Prefer split over figure when placing assets/ photos. Follow skill beat recipes (why/how/compare/what) when shaping middles.',
    'Do NOT round-robin layouts. Do NOT default middle scenes to cards. At most one middle scene may be cards unless the beat is truly parts-of-a-whole. Do not repeat the same middle layout twice in a row.',
    'Allowed layouts only: title, cards, steps, compare, flow, stat, chart, timeline, quote, funnel, split, figure, bleed.',
    'Pair clipart to the relation when helpful: funnel→funnel; merge/flow→nodes|stack; parts→subject metaphor; quote→book; stat→bars.',
    'One visual hero idea per scene. Match item/series count to sentence count when cue is "sentence".',
    'cue must be exactly "sentence" or omitted.',
    'ALWAYS include a per-scene "motion" object (see skill Motion table + Motion↔speech + Motion personality): pick ONE personality for the video (Corporate=table as written; Premium=longer fade/smaller slidePx; Playful=more slidePx; Energetic=fade 0.35 + keep drawOn). title/quote/split/figure/bleed→fade/slidePx; steps/cards/timeline/funnel→stagger~0.07 with cue sentence; flow→drawOn+stagger; compare→stagger~0.08; stat→countUp~1.0 only if the number is spoken; chart→drawOn~0.6+stagger. Hero visual + spoken sentence 1 first. Prefer clearer motion; do not omit motion and do not set enabled:false.',
    'Do not wrap ordinary words in curly braces. Only use {shown|spoken} when on-screen text must differ from TTS (example: {API|A P I}). Prefer plain words.',
    dramaOn
      ? dramaAutogenerateContract(lang)
      : 'HARD: TTS is not Drama this run — do NOT emit Drama directions like [warm, steady] / [sigh] / [short pause], and do NOT emit paired tags <whisper> <emphasis> <soft> <fast> <slow> <stress> <forceful>. Use only [pause], [#marker], and rare {shown|spoken}.',
    'Checklist before finishing: emoji (or assets/) on every visual point; item count = sentence count when cue sentence; per-scene motion present with one personality; returning token on open+middle+close; reading floor; cover minimal.',
    boardActive
      ? 'The user storyboard is authoritative for beat order, scene ids, and notes. Still pick layout by what each beat shows (layoutHints) and obey Professional layout / copy rules.'
      : 'Follow outline scene ids and headings; pick layout per beat using layoutHints + the decision table + beat recipes.',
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
