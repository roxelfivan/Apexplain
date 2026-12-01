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
