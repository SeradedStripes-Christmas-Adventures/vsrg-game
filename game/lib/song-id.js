const APOSTROPHES = /['\u2018\u2019\u0060]/g;
const NON_SLUG = /[^\p{L}\p{N}]+/gu;
const EDGE_HYPHENS = /^-+|-+$/g;
const REPEATED_HYPHENS = /-+/g;

function hashString(value) {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function songIdFromFile(filename) {
  const stem = filename.replace(/\.[^.]+$/, '');
  const slug = stem
    .normalize('NFKC')
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(NON_SLUG, '-')
    .replace(EDGE_HYPHENS, '')
    .replace(REPEATED_HYPHENS, '-');

  if (slug) return slug;
  return `song-${hashString(stem)}`;
}
