import fs from 'node:fs/promises';
import path from 'node:path';
import { songIdFromFile } from './song-id.js';

const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.opus']);
const DIFFICULTIES = ['easy', 'normal', 'hard', 'expert'];

export function songInfoFromName(filename) {
  const stem = filename.replace(/\.[^.]+$/, '');
  const divider = stem.indexOf(' - ');
  if (divider === -1) return { title: stem.trim(), artist: '' };
  return {
    title: stem.slice(0, divider).trim(),
    artist: stem.slice(divider + 3).trim(),
  };
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function listSongs(publicDir, store) {
  const songsDir = path.join(publicDir, 'songs');
  let entries = [];

  try {
    entries = await fs.readdir(songsDir, { withFileTypes: true });
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const grouped = new Map();
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(extension)) continue;

    const id = songIdFromFile(entry.name);
    const current = grouped.get(id);
    if (!current || extension === '.wav') {
      grouped.set(id, entry.name);
    }
  }

  const songs = [];
  for (const [id, filename] of grouped) {
    const meta = store.songs[id] || {};
    const fallback = songInfoFromName(filename);
    const artPath = path.join(publicDir, 'art', `${id}.png`);
    const legacyChartPath = path.join(publicDir, 'charts', `${id}.json`);
    const charts = {};

    for (const difficulty of DIFFICULTIES) {
      const chartPath = path.join(publicDir, 'charts', `${id}-${difficulty}.json`);
      if (await fileExists(chartPath)) {
        charts[difficulty] = `/charts/${encodeURIComponent(id)}-${difficulty}.json`;
      }
    }

    if (!charts.normal && (await fileExists(legacyChartPath))) {
      charts.normal = `/charts/${encodeURIComponent(id)}.json`;
    }

    const best = store.scores
      .filter((entry) => entry.songId === id)
      .reduce((top, entry) => (!top || entry.score > top.score ? entry : top), null);

    songs.push({
      id,
      title: meta.title || fallback.title,
      artist: meta.artist || fallback.artist,
      duration: Number.isFinite(meta.duration) ? meta.duration : null,
      audio: `/songs/${encodeURIComponent(filename)}`,
      art: (await fileExists(artPath)) ? `/art/${encodeURIComponent(id)}.png` : '/art/default.svg',
      chart: charts.normal || charts.hard || charts.easy || charts.expert || null,
      charts,
      best: best
        ? { score: best.score, difficulty: best.difficulty || null, at: best.at || null }
        : null,
    });
  }

  songs.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  return songs;
}
