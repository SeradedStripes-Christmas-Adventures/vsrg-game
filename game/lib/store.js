import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_SCORES = 5000;

function emptyStore() {
  return { songs: {}, scores: [] };
}

function normalizeStore(raw) {
  if (!raw || typeof raw !== 'object') return emptyStore();
  return {
    songs: raw.songs && typeof raw.songs === 'object' ? raw.songs : {},
    scores: Array.isArray(raw.scores) ? raw.scores : [],
  };
}

let writeQueue = Promise.resolve();

export async function loadStore(file) {
  try {
    const raw = await fs.readFile(file, 'utf8');
    return normalizeStore(JSON.parse(raw));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`Could not read ${file}:`, err.message);
    }
    return emptyStore();
  }
}

export function saveStore(file, store) {
  const normalized = normalizeStore(store);
  if (normalized.scores.length > MAX_SCORES) {
    normalized.scores.splice(0, normalized.scores.length - MAX_SCORES);
  }
  const body = `${JSON.stringify(normalized, null, 2)}\n`;

  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tempFile = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tempFile, body, 'utf8');
    await fs.rename(tempFile, file);
  });

  return writeQueue;
}

export async function ensureStore(file) {
  try {
    await fs.access(file);
  } catch {
    await saveStore(file, emptyStore());
  }
}

export function bestScore(store, songId) {
  let best = null;
  for (const entry of store.scores) {
    if (entry.songId !== songId) continue;
    if (!best || entry.score > best.score) best = entry;
  }
  return best;
}
