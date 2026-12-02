/**
 * ASCII slug helpers shared by project names and Drama voice ids.
 */

/** Lowercase a-z0-9 hyphen slug; empty string when nothing usable remains. */
export function asciiSlug(input, max = 48) {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, max);
}
