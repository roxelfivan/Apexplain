/** Caption text + SRT export (HyperFrames burns 9:16 captions in HTML). */

/** Unique speaker ids present on a scene's sentences. */
export function sceneSpeakerIds(scene) {
  const ids = new Set();
  for (const s of scene?.sentences || []) {
    const id = s?.speakerId != null ? String(s.speakerId).trim().toLowerCase() : '';
    if (id) ids.add(id);
  }
  return [...ids];
}

function speakerDisplayLabel(id, speakersMap) {
  const entry = speakersMap && id ? speakersMap[id] : null;
  if (entry && entry.label != null && String(entry.label).trim()) {
    return String(entry.label).trim();
  }
  return id || '';
}

/**
 * Prefix "Name: text" when the scene has ≥2 distinct speakers.
 * @param {{ text?: string, speakerId?: string }} sentence
 * @param {{ multiSpeaker?: boolean, speakers?: Record<string, { label?: string }> }} opts
 */
export function formatCaptionText(sentence, opts = {}) {
  const text = sentence?.text != null ? String(sentence.text) : '';
  if (!opts.multiSpeaker) return text;
  const id = sentence?.speakerId != null ? String(sentence.speakerId).trim().toLowerCase() : '';
  if (!id) return text;
  const label = speakerDisplayLabel(id, opts.speakers);
  return label ? `${label}: ${text}` : text;
}

export function captionAt(scene, localT, opts = {}) {
  const sentences = scene?.sentences || [];
  if (!sentences.length) return null;
  let cur = sentences[0];
  for (const s of sentences) {
    if (localT + 1e-6 >= s.start) cur = s;
    else break;
  }
  // Hold through sentence duration + a little slack into the next gap.
  const end = cur.start + Math.max(cur.dur || 0.4, 0.4);
  if (localT > end + 0.35 && localT < (sentences[cur.index + 1]?.start ?? Infinity)) {
    // still show until next sentence starts
  }
  if (localT + 1e-6 < cur.start) return null;
  const multiSpeaker = sceneSpeakerIds(scene).length >= 2;
  return formatCaptionText(cur, { multiSpeaker, speakers: opts.speakers });
}

export function toSrt(timeline, opts = {}) {
  const speakers = opts.speakers || timeline?.speakers || null;
  const cues = [];
  let n = 1;
  for (const sc of timeline.scenes) {
    const multiSpeaker = sceneSpeakerIds(sc).length >= 2;
    for (const sent of sc.sentences || []) {
      const start = sc.start + sent.start;
      const end = start + Math.max(sent.dur || 0.5, 0.4);
      const text = formatCaptionText(sent, { multiSpeaker, speakers });
      cues.push({ n: n++, start, end, text });
    }
  }
  return cues
    .map((c) => `${c.n}\n${ts(c.start)} --> ${ts(c.end)}\n${c.text}\n`)
    .join('\n');
}

function ts(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${String(ms).padStart(3, '0')}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}
