/**
 * Soft reading-hold checks for free-form `"sentence":N` reveals (HF line_unread spirit).
 * Warn-only — never fails make.
 */

/** English words, or CJK/letter/digit units when the line looks Chinese. */
export function countReadingUnits(text) {
  const s = String(text || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{([^|}]*)\|[^}]*\}/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .trim();
  if (!s) return 0;
  if (/[\u4e00-\u9fff]/.test(s)) {
    return [...s].filter((ch) => /[\u4e00-\u9fffA-Za-z0-9]/.test(ch)).length;
  }
  return s.split(/\s+/).filter(Boolean).length;
}

/** Minimum hold (seconds) while a reveal stays on screen. */
export function readingHoldFloor(units) {
  const n = Math.max(0, Number(units) || 0);
  return Math.round(Math.max(0.7, 0.3 * n) * 1000) / 1000;
}

/**
 * Strip tags → plain words for a rough on-screen claim length.
 * Prefer spoken sentence text when present; fall back to scene html.
 */
export function onScreenClaimUnits(scene, sentenceIndex) {
  const html = String(scene?.html || '');
  if (!html) return 0;
  // Prefer the densest single text node (headline / quote / card claim).
  const chunks = [];
  const re =
    /<(?:h1|h2|h3|p|div|span)[^>]*class="[^"]*(?:headline|quote-text|big-num|sub|card|value|tl-title|step-item|chip|badge)[^"]*"[^>]*>([\s\S]*?)<\/(?:h1|h2|h3|p|div|span)>/gi;
  let m;
  while ((m = re.exec(html))) {
    chunks.push(countReadingUnits(m[1]));
  }
  if (!chunks.length) {
    return countReadingUnits(html.replace(/<[^>]+>/g, ' '));
  }
  // Sentence i ≈ ith claim when multiple; else max claim.
  if (Number.isFinite(sentenceIndex) && chunks[sentenceIndex] != null) {
    return chunks[sentenceIndex];
  }
  return Math.max(...chunks);
}

/**
 * Local reveal time for a sentence-locked tween (mirrors planFreeformAnims).
 */
function tweenLocalAt(raw, sc) {
  const lead = Number(sc?.lead) || 0.12;
  const sents = Array.isArray(sc?.sentences) ? sc.sentences : [];
  if (raw?.sentence == null || !Number.isFinite(Number(raw.sentence))) return null;
  const i = Math.max(0, Math.trunc(Number(raw.sentence)));
  let local = Number.isFinite(Number(sents[i]?.start))
    ? Math.max(0, Number(sents[i].start))
    : lead + i * 0.55;
  if (raw.offset != null && Number.isFinite(Number(raw.offset))) {
    local += Number(raw.offset);
  }
  return { sentence: i, at: local };
}

/**
 * Soft warnings for short holds between sentence-locked free-form reveals.
 * @returns {string[]}
 */
export function collectReadingHoldWarnings(sc, scene) {
  const tweens = Array.isArray(scene?.tweens) ? scene.tweens : [];
  if (!tweens.length || !sc?.id) return [];

  const sceneDur = Math.max(0.5, Number(sc?.dur) || 4);
  const sents = Array.isArray(sc?.sentences) ? sc.sentences : [];
  const warnings = [];

  /** @type {Map<number, number>} earliest reveal local-at per sentence */
  const firstAt = new Map();
  for (const raw of tweens) {
    if (!raw || typeof raw !== 'object') continue;
    // Skip mid-scene flourishes (finite yoyo/repeat) — reading floor is for land+hold reveals.
    if (raw.yoyo === true) continue;
    if (raw.repeat != null && Number(raw.repeat) > 0) continue;
    const hit = tweenLocalAt(raw, sc);
    if (!hit) continue;
    const prev = firstAt.get(hit.sentence);
    if (prev == null || hit.at < prev) firstAt.set(hit.sentence, hit.at);
  }

  if (!firstAt.size) return warnings;

  const ordered = [...firstAt.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  for (let i = 0; i < ordered.length; i++) {
    const [si, at] = ordered[i];
    const nextAt = i + 1 < ordered.length ? ordered[i + 1][1] : sceneDur;
    const hold = Math.max(0, nextAt - at);
    const spoken = sents[si]?.text || '';
    const units = Math.max(
      countReadingUnits(spoken),
      onScreenClaimUnits(scene, si),
    );
    if (units <= 0) continue;
    const floor = readingHoldFloor(units);
    if (hold + 1e-6 < floor) {
      warnings.push(
        `reading-hold: scene "${sc.id}" sentence ${si} hold ${hold.toFixed(2)}s < floor ${floor.toFixed(2)}s (${units} units) — cut on-screen words or lengthen speech`,
      );
    }
  }

  // Soft craft: multiple spoken sentences but every tween locked to sentence 0.
  if (sents.length >= 2) {
    const locked = tweens
      .map((t) => (t?.sentence != null && Number.isFinite(Number(t.sentence)) ? Math.trunc(Number(t.sentence)) : null))
      .filter((n) => n != null);
    if (locked.length && locked.every((n) => n === 0)) {
      warnings.push(
        `craft: scene "${sc.id}" has ${sents.length} sentences but tweens only lock sentence 0 — add ≥1 tween per spoken sentence`,
      );
    }
  }

  return warnings;
}

/**
 * Scan all free-form scenes; return unique warning lines (capped).
 */
export function collectProjectReadingHoldWarnings(timeline, scenes, { limit = 24 } = {}) {
  const out = [];
  const list = Array.isArray(timeline?.scenes) ? timeline.scenes : [];
  for (const sc of list) {
    const scene = scenes?.[sc.id];
    if (!scene || !Array.isArray(scene.tweens) || !scene.html) continue;
    for (const w of collectReadingHoldWarnings(sc, scene)) {
      out.push(w);
      if (out.length >= limit) return out;
    }
  }
  return out;
}
