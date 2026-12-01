/**
 * Fish Audio Drama 3 performance markup helpers.
 * Directions: [warm, steady] / [sigh] / [short pause]
 * Paired tags: <whisper> <emphasis> <soft> <fast> <slow> <stress> <forceful>
 *
 * Apexplain timeline silence remains [pause] / [pause N] in script.js — not stripped here
 * (those never reach TTS chunk text).
 */

export const DRAMA_PAIRED_TAGS = [
  'whisper',
  'emphasis',
  'soft',
  'fast',
  'slow',
  'stress',
  'forceful',
];

/** Emotion presets for Chunks → Recreate (injected as a leading [direction]). */
export const DRAMA_EMOTION_PRESETS = [
  { id: '', label: 'Keep text (no change)' },
  { id: 'calm, clear explainer', label: 'Calm / clear' },
  { id: 'warm, friendly', label: 'Warm / friendly' },
  { id: 'serious, measured', label: 'Serious / measured' },
  { id: 'soft, gentle', label: 'Soft / gentle' },
  { id: 'energetic, bright', label: 'Energetic' },
  { id: 'emphatic', label: 'Emphatic' },
  { id: 'whisper', label: 'Whisper' },
];

const LEADING_DIRECTION_RE = /^\s*\[[^\]\n]+\]\s*/;

/**
 * Apply a Recreate emotion preset: replace a leading [direction] (if any) with the preset.
 * Empty emotion returns text unchanged. Known preset ids only.
 */
export function applyDramaEmotion(text, emotionId) {
  const id = String(emotionId || '').trim();
  if (!id) return String(text || '');
  const known = DRAMA_EMOTION_PRESETS.some((p) => p.id === id);
  if (!known) return String(text || '');
  const body = String(text || '').replace(LEADING_DIRECTION_RE, '').trimStart();
  return `[${id}] ${body}`.trim();
}

const PAIRED_ALT = DRAMA_PAIRED_TAGS.join('|');
export const DRAMA_TAG_RE = new RegExp(`</?(?:${PAIRED_ALT})>`, 'i');
export const DRAMA_TAG_GLOBAL_RE = new RegExp(`</?(?:${PAIRED_ALT})>`, 'gi');

/** Match a Drama paired tag at the start of `s`. */
export function matchDramaTagAt(s) {
  const m = new RegExp(`^(</?(?:${PAIRED_ALT})>)`, 'i').exec(s);
  return m ? m[1] : null;
}

/**
 * Strip Drama directions and paired tags for captions / non-Drama TTS.
 * Leaves ordinary words and punctuation.
 */
export function stripDramaMarkup(text) {
  let out = String(text || '');
  out = out.replace(DRAMA_TAG_GLOBAL_RE, '');
  // Bracket directions / sounds (not [#markers] — those are never in TTS text).
  out = out.replace(/\[[^\]\n]+\]/g, '');
  out = out.replace(/[ \t]{2,}/g, ' ');
  out = out.replace(/ +\n/g, '\n');
  out = out.replace(/\s+([.!?,;:…。！？｡])/gu, '$1');
  return out.trim();
}

/** True if the string still has speakable letters/digits after stripping Drama markup. */
export function hasSpeakableAfterStrip(text) {
  return /[\p{L}\p{N}]/u.test(stripDramaMarkup(text));
}
