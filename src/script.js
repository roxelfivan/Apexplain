/**
 * Parser for script.md (English subset of explainroo's grammar).
 *
 *   # Title
 *   ## scene-id {hold=1.5}
 *   Narration. [#mark] [pause 0.5] {shown|spoken}
 *   Drama 3: [warm, steady] [sigh] [short pause] <emphasis>word</emphasis>
 *   > notes and <!-- comments --> are ignored.
 *
 * Apexplain [pause]/[pause N] = timeline silence (not sent to TTS).
 * Other [brackets] = Drama directions/sounds (passed to Drama TTS).
 */
import { ApexError } from './errors.js';
import { asciiSlug } from './slug.js';
import { matchDramaTagAt } from './tts/drama-markup.js';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const ATTR_NUMBERS = new Set(['hold', 'min', 'lead', 'gap', 'max']);

/** Apexplain silence: [pause] or [pause 0.8] — not Drama [short pause] / [paused]. */
function matchApexplainPause(text, i) {
  if (!text.startsWith('[pause', i)) return null;
  const end = text.indexOf(']', i);
  if (end === -1) return null;
  const arg = text.slice(i + 6, end).trim();
  if (arg === '') return { end, sec: 0.5 };
  const sec = Number(arg);
  if (!Number.isFinite(sec) || sec < 0 || sec > 10) return null;
  return { end, sec };
}

function scriptFail(message, line, rule = 'script') {
  throw new ApexError(line ? `script.md line ${line}: ${message}` : `script.md: ${message}`, {
    code: 'bad_script',
    path: line ? `script.md:${line}` : 'script.md',
    rule,
  });
}

function parseAttrs(src, line) {
  const attrs = {};
  if (!src) return attrs;
  const token = /[^\s,=:]+[=:](?:"[^"]*"|'[^']*'|[^\s,]+)|[^\s,]+/y;
  let i = 0;
  while (i < src.length) {
    if (/[\s,]/.test(src[i])) {
      i++;
      continue;
    }
    token.lastIndex = i;
    const part = token.exec(src)?.[0];
    if (!part) scriptFail(`cannot read scene attribute near "${src.slice(i)}"`, line, 'attrs');
    i = token.lastIndex;
    const m = /^([a-zA-Z][\w-]*)\s*[=:]\s*(.+)$/.exec(part);
    if (!m) scriptFail(`cannot read scene attribute "${part}" (use key=value)`, line, 'attrs');
    const [, key, raw] = m;
    const value = raw.replace(/^["']|["']$/g, '');
    if (ATTR_NUMBERS.has(key)) {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) scriptFail(`attribute ${key} must be a number >= 0`, line, 'attrs');
      attrs[key] = n;
    } else {
      attrs[key] = value;
    }
  }
  return attrs;
}

/**
 * Tokenize one paragraph into word / mark / pause / direction / drama_tag units.
 */
export function tokenizeNarration(text, line = 0) {
  const units = [];
  let i = 0;
  let pendingSpace = false;
  const src = String(text || '');
  const n = src.length;

  const pushWord = (display, spoken) => {
    units.push({
      type: 'word',
      display,
      spoken,
      space: pendingSpace || !units.some((u) => u.type === 'word'),
    });
    pendingSpace = false;
  };

  const atWordBreak = (j) =>
    /\s/.test(src[j]) ||
    src[j] === '[' ||
    src[j] === '{' ||
    (src[j] === '<' && matchDramaTagAt(src.slice(j)));

  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) {
      pendingSpace = true;
      i++;
      continue;
    }
    // Speaker switch at token start: "@expert: …" — not spoken / not on-screen.
    // Require start-of-string or prior whitespace so emails like a@b.com stay intact.
    const atTokenStart = i === 0 || /\s/.test(src[i - 1]);
    const speakerTok = atTokenStart
      ? /^@([a-z0-9][a-z0-9-]{0,39})\s*:/i.exec(src.slice(i))
      : null;
    if (speakerTok) {
      units.push({ type: 'speaker', id: speakerTok[1].toLowerCase() });
      i += speakerTok[0].length;
      pendingSpace = false;
      continue;
    }
    if (src.startsWith('[#', i)) {
      const end = src.indexOf(']', i);
      const name = end === -1 ? '' : src.slice(i + 2, end);
      if (!/^[A-Za-z0-9_-]+$/.test(name)) {
        scriptFail(`marker "${src.slice(i, end + 1 || i + 12)}" should look like [#name]`, line, 'marker');
      }
      units.push({ type: 'mark', name });
      i = end + 1;
      continue;
    }
    const pause = matchApexplainPause(src, i);
    if (pause) {
      units.push({ type: 'pause', sec: pause.sec });
      pendingSpace = true;
      i = pause.end + 1;
      continue;
    }
    if (c === '[') {
      const end = src.indexOf(']', i);
      if (end === -1) {
        pushWord('[', '[');
        i += 1;
        continue;
      }
      // Drama direction / sound: [warm, steady], [sigh], [short pause], …
      units.push({ type: 'direction', text: src.slice(i, end + 1) });
      pendingSpace = true;
      i = end + 1;
      continue;
    }
    const dramaTag = matchDramaTagAt(src.slice(i));
    if (dramaTag) {
      units.push({ type: 'drama_tag', raw: dramaTag });
      i += dramaTag.length;
      continue;
    }
    if (c === '{') {
      const end = src.indexOf('}', i);
      const inner = end === -1 ? '' : src.slice(i + 1, end);
      const bar = inner.indexOf('|');
      const shown = bar === -1 ? '' : inner.slice(0, bar).trim();
      const spoken = bar === -1 ? '' : inner.slice(bar + 1).trim();
      // Valid pronunciation override: {shown|spoken}
      if (end !== -1 && bar !== -1 && shown && spoken) {
        let j = end + 1;
        while (j < n && !atWordBreak(j)) j++;
        const trail = src.slice(end + 1, j);
        pushWord(shown + trail, spoken + trail);
        i = j;
        continue;
      }
      // Lenient: LLMs often write {Tokyo} or stray braces — treat as plain text.
      if (end === -1) {
        pushWord('{', '{');
        i += 1;
        continue;
      }
      const literal = inner.trim();
      if (literal) pushWord(literal, literal);
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < n && !atWordBreak(j)) {
      j++;
      // Break after CJK / ASCII sentence punctuation so "句。句！" becomes two words.
      if (/[.!?…。！？｡]/.test(src[j - 1])) break;
    }
    pushWord(src.slice(i, j), src.slice(i, j));
    i = j;
  }
  return units;
}

/** Append Drama markup / words into a TTS chunk string. */
function appendTts(cur, piece, { glue = false } = {}) {
  if (!piece) return;
  if (!cur.text) {
    cur.text = piece;
    return;
  }
  cur.text = glue ? cur.text + piece : joinSpoken(cur.text, piece);
}

/**
 * Split units into speakable chunks.
 * With splitOnMarks, [#marker] also starts a new chunk (for exact TTS cue times).
 */
export function speechChunks(
  units,
  { sentenceGap = 0.3, paragraphGap = 0.55, pace = 1, splitOnMarks = false } = {},
) {
  const sentenceEnd = /[.!?…。！？｡]["'’"」』)\]]*$/u;
  const chunks = [];
  let cur = null;
  let gapBefore = 0;
  let pendingMarks = [];
  let pendingSpeaker = '';
  let sentenceIndex = 0;
  const close = ({ endedSentence = false } = {}) => {
    if (cur && cur.words.length) {
      cur.sentenceIndex = sentenceIndex;
      cur.sentence = endedSentence;
      chunks.push(cur);
      if (endedSentence) sentenceIndex++;
    }
    cur = null;
  };

  const ensureChunk = () => {
    if (!cur) {
      cur = {
        gapBefore,
        words: [],
        text: '',
        marks: pendingMarks.splice(0),
        sentence: false,
        sentenceIndex,
        ...(pendingSpeaker ? { speakerId: pendingSpeaker } : {}),
      };
      gapBefore = 0;
    }
  };

  units.forEach((u, index) => {
    if (u.type === 'speaker') {
      close({ endedSentence: !!cur });
      pendingSpeaker = String(u.id || '')
        .trim()
        .toLowerCase();
      return;
    }
    if (u.type === 'pause') {
      close({ endedSentence: !!cur });
      // Line-level @id: overrides apply until the next paragraph (or another @id:).
      // Clearing here lets scene {speaker=} resume as the fallback.
      if (u.paragraph) pendingSpeaker = '';
      gapBefore = u.paragraph
        ? Math.max(gapBefore, paragraphGap / pace)
        : gapBefore + (u.sec ?? 0) / pace;
      return;
    }
    if (u.type === 'mark') {
      if (splitOnMarks) {
        // Do not split mid Drama paired tag — keep open tag with the following words.
        const prev = units[index - 1];
        const midTag = prev?.type === 'drama_tag' && !String(prev.raw || '').startsWith('</');
        if (!midTag) close({ endedSentence: false });
        pendingMarks.push(u.name);
      }
      return;
    }
    if (u.type === 'direction') {
      ensureChunk();
      appendTts(cur, u.text, { glue: false });
      return;
    }
    if (u.type === 'drama_tag') {
      ensureChunk();
      // Closing tags glue to the prior word; opening tags keep a normal word space.
      const closing = String(u.raw || '').startsWith('</');
      appendTts(cur, u.raw, { glue: closing });
      return;
    }
    if (u.type !== 'word') return;
    // Orphan punctuation after an English "?" before "。" (e.g. "cat?。") must not
    // become its own TTS chunk — Cantonese TTS rejects empty/punct-only fragments.
    const onlyPunct = !/[\p{L}\p{N}]/u.test(u.spoken);
    if (onlyPunct && !cur && chunks.length) {
      const prev = chunks[chunks.length - 1];
      prev.text = joinSpoken(prev.text, u.spoken);
      prev.words.push({ unitIndex: index, display: u.display, spoken: u.spoken });
      return;
    }
    if (onlyPunct && !cur) return;
    ensureChunk();
    // Glue word after an opening Drama tag: <emphasis>blow</emphasis>
    const prevUnit = units[index - 1];
    const glue =
      prevUnit?.type === 'drama_tag' && !String(prevUnit.raw || '').startsWith('</');
    appendTts(cur, u.spoken, { glue });
    cur.words.push({ unitIndex: index, display: u.display, spoken: u.spoken });
    if (sentenceEnd.test(u.spoken)) {
      close({ endedSentence: true });
      gapBefore = sentenceGap / pace;
    }
  });
  close({ endedSentence: !!cur });
  return chunks;
}

const CJK_TAIL = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF]$/u;
const CJK_HEAD = /^[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF]/u;

/** Join spoken tokens without inserting spaces between CJK runs. */
export function joinSpoken(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (CJK_TAIL.test(a) && CJK_HEAD.test(b)) return a + b;
  if (/[。！？｡、，：；]$/u.test(a)) return a + b;
  // Attach trailing CJK/ASCII punctuation tightly ("cat?" + "。" → "cat?。").
  if (/^[。！？｡、，：；.!?,;:…]+/u.test(b)) return a + b;
  return `${a} ${b}`;
}

/**
 * Sentence boundaries only (ignores [#markers] for counting).
 * Marks map to the sentence index they precede (0-based).
 */
export function markerMap(units) {
  const sentenceEnd = /[.!?…。！？｡]["'’"」』)\]]*$/u;
  const marks = {};
  let sentenceIndex = 0;
  let inSentence = false;
  let sentenceCount = 0;

  for (const u of units) {
    if (u.type === 'mark') {
      marks[u.name] = sentenceIndex;
      continue;
    }
    if (u.type === 'pause') {
      if (inSentence) {
        sentenceCount++;
        sentenceIndex++;
        inSentence = false;
      }
      continue;
    }
    if (u.type === 'direction' || u.type === 'drama_tag') continue;
    if (u.type !== 'word') continue;
    if (!inSentence) inSentence = true;
    if (sentenceEnd.test(u.spoken)) {
      sentenceCount++;
      sentenceIndex++;
      inSentence = false;
    }
  }
  if (inSentence) sentenceCount++;

  return { marks, sentenceCount, chunks: speechChunks(units) };
}

/** Reserved storyboard headings — director notes for Autogenerate, never scenes.json keys. */
export function isReservedStoryboardHeading(raw) {
  const id = String(raw || '')
    .trim()
    .split(/\s+/)[0]
    .replace(/\{[^}]*\}\s*$/, '')
    .trim();
  return /^(instruction|instructions)$/i.test(id);
}

/**
 * Pull `## instruction` blocks out of storyboard/script markdown.
 * @returns {{ text: string, instruction: string, repairs: string[] }}
 */
export function extractStoryboardInstruction(source) {
  const repairs = [];
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const noteLines = [];
  let inNote = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    const h = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (h && h[1] === '##') {
      const rest = h[2].trim().replace(/\s*\{[^}]*\}\s*$/, '').trim();
      const firstTok = rest.split(/\s+/)[0] || '';
      if (isReservedStoryboardHeading(firstTok) || isReservedStoryboardHeading(rest)) {
        inNote = true;
        repairs.push('captured ## instruction (director notes, not a scene)');
        continue;
      }
      inNote = false;
      out.push(raw);
      continue;
    }
    if (inNote) noteLines.push(raw);
    else out.push(raw);
  }
  let text = out.join('\n').replace(/\n{3,}/g, '\n\n');
  if (text.trim() && !text.endsWith('\n')) text += '\n';
  return {
    text,
    instruction: noteLines.join('\n').trim(),
    repairs,
  };
}

/** True when leading prose looks like casting / director notes rather than narration. */
export function looksLikeDirectorNotes(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  const lines = s.split(/\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  const castLine =
    /^(host|guest|narrator|旁白|speaker\d*|speakers?\s*\d*)\s*(is|是|=|:|：)/i;
  const castHits = lines.filter((l) => castLine.test(l) || /\bspeaker\d*\s+is\b/i.test(l));
  return castHits.length >= 1 && castHits.length >= Math.ceil(lines.length / 2);
}

/**
 * Heuristic repair for Autogenerate script.md quirks before parseScript.
 * Fixes leading prose, soft headings, spaced/colon titles, and missing ## when sceneIds known.
 * Strips `## instruction` (director notes are not scenes).
 * @returns {{ script: string, repairs: string[], instruction?: string }}
 */
export function repairScriptMarkdown(source, { sceneIds = [] } = {}) {
  const repairs = [];
  let text = String(source || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return { script: text, repairs };

  // Director notes never belong in script.md / scene id lists.
  const pulled = extractStoryboardInstruction(text);
  let instruction = pulled.instruction || '';
  if (pulled.instruction) {
    text = pulled.text;
    repairs.push(...pulled.repairs.map((r) => r.replace(/^captured/, 'stripped')));
  }

  const preferredIds = (Array.isArray(sceneIds) ? sceneIds : [])
    .map((id) => String(id || '').trim())
    .filter((id) => ID_RE.test(id) && !isReservedStoryboardHeading(id));

  let lines = text.split('\n');

  // Drop only meta preamble (LLM chatter), keep real narration for the first scene.
  // Casting notes before ## open → strip (they belong in storyboard ## instruction).
  const META_LEAD_RE =
    /^(here('s| is)|sure[,!]?|okay[,!]?|thanks!?|以下|呢個係|this is (the )?(script|explainer)|i('ll| will)|let me|auto.?generat|full narration|notes?[.…:]*)\b/i;
  const firstSceneHeading = lines.findIndex((l) => /^\s*##\s+\S/.test(l));
  if (firstSceneHeading > 0) {
    const before = lines.slice(0, firstSceneHeading);
    const titleLine = before.find((l) => /^#\s+\S/.test(l.trim()) && !l.trim().startsWith('##'));
    const lead = before.map((l) => l.trim()).filter((l) => l && !/^#\s+\S/.test(l));
    if (looksLikeDirectorNotes(lead.join('\n'))) {
      instruction = instruction
        ? `${instruction}\n${lead.join('\n')}`
        : lead.join('\n');
      lines = (titleLine ? [titleLine, ''] : []).concat(lines.slice(firstSceneHeading));
      repairs.push('moved leading casting notes out of script (use storyboard ## instruction)');
    } else {
      const firstHeading = lines.findIndex((l) => /^\s*#{1,2}\s+\S/.test(l));
      if (firstHeading > 0) {
        const leadAll = lines.slice(0, firstHeading).map((l) => l.trim()).filter(Boolean);
        const onlyMeta =
          leadAll.length > 0 &&
          leadAll.every(
            (l) =>
              META_LEAD_RE.test(l) ||
              /^[-*>]/.test(l) ||
              /^(script|narration|storyboard)\s*:?\s*$/i.test(l) ||
              /^filler line\b/i.test(l) ||
              l.length < 4,
          );
        // Prefer stripping short English preamble blobs; keep CJK / long prose.
        const looksLikeChatter =
          onlyMeta ||
          (leadAll.length <= 6 &&
            leadAll.every((l) => !/[\u4e00-\u9fff]/.test(l) && (META_LEAD_RE.test(l) || l.length < 80)));
        if (looksLikeChatter) {
          lines = lines.slice(firstHeading);
          repairs.push('stripped meta preamble before first heading');
        }
      }
    }
  }

  const out = [];
  let sawTitle = false;
  let sceneIndex = 0;
  const used = new Set();
  let pendingLead = [];

  const normalizeSceneId = (raw) => {
    const s = String(raw || '').trim();
    const sceneNum = /^scene[-_ ]?(\d+)$/i.exec(s);
    if (sceneNum) return `scene-${sceneNum[1]}`;
    return s;
  };

  const takeId = (raw, fallbackIndex) => {
    const preferred = preferredIds[fallbackIndex];
    if (preferred && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    let base = normalizeSceneId(raw);
    if (!ID_RE.test(base)) base = asciiSlug(raw, 40);
    if (!base || !ID_RE.test(base)) base = `scene-${fallbackIndex + 1}`;
    let id = base;
    let n = 2;
    while (used.has(id) || !ID_RE.test(id)) {
      id = `${base}-${n++}`.slice(0, 48);
    }
    used.add(id);
    return id;
  };

  /** Take buffered pre-scene narration (do not create a new ## — merge into next scene). */
  const takePendingLead = () => {
    const body = pendingLead.join('\n').trim();
    pendingLead = [];
    return body;
  };

  const emitSceneHeading = (id, attrs, { leftover = '', mergeLead = true } = {}) => {
    const lead = mergeLead ? takePendingLead() : '';
    out.push(`## ${id}${attrs || ''}`);
    if (lead) {
      out.push(lead);
      repairs.push(`merged leading narration into ## ${id}`);
    }
    if (leftover) out.push(leftover);
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    // Soft heading: **Open** or *Close* alone on a line → ## open
    const boldOnly = /^\*{1,2}([^*]+)\*{1,2}$/.exec(trimmed);
    if (boldOnly && !trimmed.includes(' ')) {
      const id = takeId(boldOnly[1], sceneIndex++);
      emitSceneHeading(id, '');
      repairs.push(`promoted emphasis heading to ## ${id}`);
      continue;
    }

    const h = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (!h) {
      // Narration before any ## → buffer, then merge into the first real scene.
      if (!sawTitle && sceneIndex === 0 && !out.some((l) => /^##\s+/.test(l.trim()))) {
        if (trimmed || pendingLead.length) pendingLead.push(raw);
        continue;
      }
      if (sceneIndex === 0 && sawTitle && !out.some((l) => /^##\s+/.test(l.trim()))) {
        if (trimmed || pendingLead.length) pendingLead.push(raw);
        continue;
      }
      out.push(raw);
      continue;
    }
    const hashes = h[1];
    let rest = h[2].trim();
    // Optional {attrs} at end
    let attrs = '';
    const attrMatch = /\s*(\{[^}]*\})\s*$/.exec(rest);
    if (attrMatch) {
      attrs = ` ${attrMatch[1]}`;
      rest = rest.slice(0, attrMatch.index).trim();
    }

    // Single # title once at top
    if (hashes === '#' && !sawTitle && sceneIndex === 0 && !out.some((l) => l.trim().startsWith('##'))) {
      // If rest is a bare scene-ish id and preferred ids include it, treat as scene.
      const maybeId = asciiSlug(rest, 40);
      if (preferredIds.includes(rest) || preferredIds.includes(maybeId)) {
        const id = takeId(rest, sceneIndex++);
        emitSceneHeading(id, attrs);
        repairs.push(`promoted # ${rest} to ## ${id}`);
        sawTitle = true; // don't steal title slot
        continue;
      }
      // Keep any buffered lead; merge when the first ## arrives.
      out.push(`# ${rest}`);
      sawTitle = true;
      continue;
    }

    // Any other heading → ## scene-id
    // "## open: Hook line" → id open, leftover becomes narration on next line
    let idPart = rest;
    let leftover = '';
    const colon = /^([^:{]+)\s*[:：]\s*(.+)$/.exec(rest);
    if (colon && !ID_RE.test(rest.split(/\s+/)[0])) {
      idPart = colon[1].trim();
      leftover = colon[2].trim();
    } else if (/\s/.test(rest) && !ID_RE.test(rest)) {
      // "## Open Hook" or "## 1. The problem"
      idPart = rest;
    }

    const firstTok = normalizeSceneId(idPart.split(/\s+/)[0]);
    idPart = normalizeSceneId(idPart);
    let id;
    if (ID_RE.test(idPart) && !used.has(idPart)) {
      id = idPart;
      used.add(id);
      sceneIndex++;
      if (idPart !== rest.split(/\s*\{/)[0].trim()) {
        repairs.push(`normalized heading → ## ${id}`);
      }
    } else if (ID_RE.test(firstTok) && preferredIds.includes(firstTok) && !used.has(firstTok)) {
      id = firstTok;
      used.add(id);
      sceneIndex++;
      const after = String(rest).replace(/\{[^}]*\}\s*$/, '').trim().slice(firstTok.length).trim();
      if (after) leftover = leftover ? `${after} ${leftover}` : after;
    } else {
      id = takeId(idPart, sceneIndex++);
      if (idPart !== id) repairs.push(`slugified heading "${idPart}" → ## ${id}`);
    }
    emitSceneHeading(id, attrs, { leftover });
  }

  // EOF with lead still buffered and no ## yet → create scenes (only when needed).
  const orphanLead = takePendingLead();
  if (orphanLead && !out.some((l) => /^##\s+/.test(l.trim()))) {
    if (preferredIds.length > 1) {
      const chunks = orphanLead.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean);
      if (chunks.length >= 2) {
        for (let i = 0; i < preferredIds.length; i++) {
          const id = takeId(preferredIds[i], sceneIndex++);
          out.push(`## ${id}`);
          out.push(chunks[i] || chunks[chunks.length - 1] || '…');
          out.push('');
        }
        repairs.push(`partitioned leading narration into ${preferredIds.length} scenes`);
      } else {
        const id = takeId('open', sceneIndex++);
        out.push(`## ${id}`);
        out.push(orphanLead);
        out.push('');
        repairs.push(`wrapped leading narration under ## ${id}`);
      }
    } else {
      const id = takeId('open', sceneIndex++);
      out.push(`## ${id}`);
      out.push(orphanLead);
      out.push('');
      repairs.push(`wrapped leading narration under ## ${id}`);
    }
  } else if (orphanLead) {
    // Should be rare — append under last scene.
    out.push(orphanLead);
    repairs.push('appended leftover lead under last scene');
  }

  // No ## scenes but we have sceneIds: partition body under those ids.
  const hasSceneHeading = out.some((l) => /^##\s+\S/.test(l.trim()));
  if (!hasSceneHeading && preferredIds.length) {
    const titleLine = out.find((l) => /^#\s+\S/.test(l.trim()));
    const bodyLines = out.filter((l) => !/^#\s+\S/.test(l.trim()));
    const body = bodyLines.join('\n').trim();
    const chunks = body
      ? body.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean)
      : [];
    const rebuilt = [];
    if (titleLine) rebuilt.push(titleLine.trim());
    for (let i = 0; i < preferredIds.length; i++) {
      rebuilt.push(`## ${preferredIds[i]}`);
      const chunk = chunks[i] || chunks[chunks.length - 1] || '…';
      rebuilt.push(chunk);
      rebuilt.push('');
    }
    repairs.push(`wrapped body into ${preferredIds.length} ## scenes from scenes.json keys`);
    text = rebuilt.join('\n').replace(/\n{3,}/g, '\n\n');
    if (!text.endsWith('\n')) text += '\n';
    return { script: text, repairs, instruction };
  }

  text = out.join('\n').replace(/\n{3,}/g, '\n\n');
  if (!text.endsWith('\n')) text += '\n';
  return { script: text, repairs, instruction };
}

export function parseScript(source, { file = 'script.md' } = {}) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  let title = null;
  const scenes = [];
  let current = null;
  let inComment = false;
  const seen = new Set();

  const flushParagraph = () => {
    if (!current) return;
    if (current._para.length) {
      current._paras.push({ text: current._para.join(' '), line: current._paraLine });
      current._para = [];
    }
  };

  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    let line = raw;
    if (inComment) {
      const end = line.indexOf('-->');
      if (end === -1) return;
      line = line.slice(end + 3);
      inComment = false;
    }
    line = line.replace(/<!--[\s\S]*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open !== -1) {
      line = line.slice(0, open);
      inComment = true;
    }
    const trimmed = line.trim();

    const h1 = /^#\s+(.+)$/.exec(trimmed);
    if (h1 && !trimmed.startsWith('##')) {
      if (!current && title === null) title = h1[1].trim();
      else scriptFail('a single "#" title is only allowed once, before the first scene', lineNo, 'title');
      return;
    }

    const h2 = /^##\s+([^\s{]+)\s*(?:\{([^}]*)\})?\s*$/.exec(trimmed);
    if (h2) {
      flushParagraph();
      const id = h2[1];
      if (!ID_RE.test(id)) {
        scriptFail(`scene id "${id}" may only use letters, digits, "-" and "_"`, lineNo, 'scene_id');
      }
      if (seen.has(id)) scriptFail(`scene id "${id}" is used twice`, lineNo, 'unique_id');
      seen.add(id);
      current = {
        id,
        attrs: parseAttrs(h2[2], lineNo),
        line: lineNo,
        _paras: [],
        _para: [],
        _paraLine: lineNo,
      };
      scenes.push(current);
      return;
    }

    if (trimmed.startsWith('##')) {
      scriptFail('scene headings look like "## scene-id" or "## scene-id {hold=1}"', lineNo, 'heading');
    }
    if (trimmed.startsWith('>')) return;
    if (!trimmed) {
      flushParagraph();
      return;
    }
    if (!current) scriptFail('narration must come after a "## scene-id" heading', lineNo, 'order');
    if (!current._para.length) current._paraLine = lineNo;
    current._para.push(trimmed);
  });

  if (inComment) scriptFail('an HTML comment is never closed', null, 'comment');
  flushParagraph();
  if (!scenes.length) scriptFail('no scenes found; start one with "## scene-id"', null, 'scenes');

  return {
    file,
    title,
    scenes: scenes.map((s) => {
      const units = [];
      s._paras.forEach((p, pi) => {
        if (pi > 0) units.push({ type: 'pause', sec: null, paragraph: true });
        units.push(...tokenizeNarration(p.text, p.line));
      });
      const words = units.filter((u) => u.type === 'word');
      const { marks, sentenceCount, chunks } = markerMap(units);
      return {
        id: s.id,
        attrs: s.attrs,
        line: s.line,
        units,
        marks,
        sentenceCount,
        chunks,
        // Display omits Drama directions/tags (word.display only).
        text: words.map((w, i) => (i && w.space ? ' ' : '') + w.display).join(''),
        // Spoken keeps Drama markup (chunk TTS text).
        spoken: chunks.map((c) => c.text).filter(Boolean).join(' ').trim(),
      };
    }),
  };
}
