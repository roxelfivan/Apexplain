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
