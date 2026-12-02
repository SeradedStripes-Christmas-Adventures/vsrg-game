#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { songIdFromFile } from '../lib/song-id.js';
import { loadStore, saveStore } from '../lib/store.js';
import { songInfoFromName } from '../lib/songs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SONGS_DIR = path.join(PUBLIC_DIR, 'songs');
const ART_DIR = path.join(PUBLIC_DIR, 'art');
const CHART_DIR = path.join(PUBLIC_DIR, 'charts');
const SCORES_FILE = path.join(ROOT, 'data', 'scores.json');
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.opus']);
const WAV_EXTENSION = '.wav';
const DIFFICULTIES = ['easy', 'normal', 'hard', 'expert'];

function log(message) {
  console.log(message);
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function runCapture(command, args) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function runVerbose(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  if (result.status !== 0) {
    const detail = result.stderr?.trim();
    if (detail) console.warn(detail);
  }
  return result;
}

function requireCommand(command) {
  const result = spawnSync(command, ['-version'], { stdio: 'ignore' });
  if (result.error) {
    console.error(`${command} is required but was not found on PATH.`);
    process.exit(1);
  }
}

function probeMetadata(file) {
  const result = runCapture('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration:format_tags=title,artist',
    '-of', 'json',
    file,
  ]);

  if (result.status !== 0) return {};

  try {
    const data = JSON.parse(result.stdout);
    const tags = {};
    for (const [key, value] of Object.entries(data.format?.tags || {})) {
      tags[key.toLowerCase()] = String(value).trim();
    }
    const duration = Number(data.format?.duration);
    return {
      duration: Number.isFinite(duration) ? duration : null,
      title: tags.title || '',
      artist: tags.artist || '',
    };
  } catch {
    return {};
  }
}

function hasCoverArt(file) {
  const result = runCapture('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name',
    '-of', 'csv=p=0',
    file,
  ]);
  return result.status === 0 && result.stdout.trim().length > 0;
}

async function extractCoverArt(source, artPath) {
  if (await fileExists(artPath)) return true;
  if (!hasCoverArt(source)) return false;

  const tempPath = `${artPath}.${process.pid}.tmp.png`;
  const result = runVerbose('ffmpeg', [
    '-y',
    '-i', source,
    '-map', '0:v:0',
    '-frames:v', '1',
    '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x101018',
    tempPath,
  ]);

  if (result.status !== 0) {
    await fs.rm(tempPath, { force: true });
    return false;
  }

  await fs.rename(tempPath, artPath);
  return true;
}

async function convertToWav(source, target) {
  if (source === target) return true;

  if (await fileExists(target)) {
    const sourceDuration = probeMetadata(source).duration;
    const targetDuration = probeMetadata(target).duration;
    if (Number.isFinite(sourceDuration) && Number.isFinite(targetDuration) && Math.abs(sourceDuration - targetDuration) <= 1) {
      await fs.unlink(source);
      log(`  Removed duplicate source: ${path.basename(source)}`);
      return true;
    }
    console.warn(`Target already exists, leaving ${path.basename(source)} untouched: ${path.basename(target)}`);
    return false;
  }

  if (path.extname(source).toLowerCase() === WAV_EXTENSION) {
    await fs.rename(source, target);
    return true;
  }

  const tempPath = `${target}.${process.pid}.tmp.wav`;
  const result = runVerbose('ffmpeg', [
    '-y',
    '-i', source,
    '-vn',
    '-acodec', 'pcm_s16le',
    '-ar', '44100',
    '-ac', '2',
    tempPath,
  ]);

  if (result.status !== 0) {
    await fs.rm(tempPath, { force: true });
    return false;
  }

  await fs.rename(tempPath, target);
  await fs.unlink(source);
  return true;
}

async function findCharter() {
  const candidates = [
    process.env.CHARTER_BIN,
    '../charter/target/release/charter',
    '../charter/target/debug/charter',
    '../charter/target/release/chart_cli',
    '../charter/target/debug/chart_cli',
    '../charter/charter',
    '../charter/chart_cli',
  ].filter(Boolean);

  for (const candidate of candidates) {
    const resolved = path.isAbsolute(candidate) ? candidate : path.join(ROOT, candidate);
    try {
      await fs.access(resolved, fsConstants.X_OK);
      return resolved;
    } catch {
      continue;
    }
  }

  return null;
}

async function generateCharts(charter, wavPath, id) {
  const chartPaths = Object.fromEntries(
    DIFFICULTIES.map((difficulty) => [difficulty, path.join(CHART_DIR, `${id}-${difficulty}.json`)])
  );
  const legacyPath = path.join(CHART_DIR, `${id}.json`);
  const ready = {};

  for (const difficulty of DIFFICULTIES) {
    if (await fileExists(chartPaths[difficulty])) {
      ready[difficulty] = `/charts/${encodeURIComponent(id)}-${difficulty}.json`;
    }
  }

  if (!ready.normal && (await fileExists(legacyPath))) {
    ready.normal = `/charts/${encodeURIComponent(id)}.json`;
  }

  const missing = DIFFICULTIES.filter((difficulty) => !ready[difficulty]);
  if (missing.length === 0 || !charter) return ready;

  const charterLabel = path.relative(ROOT, charter);
  log(`  Charting with ${charterLabel.startsWith('..') ? charter : charterLabel}`);
  const basePath = path.join(CHART_DIR, `${id}.json`);
  const result = spawnSync(charter, [wavPath, '-o', basePath, '--all'], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    console.warn(`  Charter failed with exit code ${result.status}`);
    return ready;
  }

  for (const difficulty of DIFFICULTIES) {
    if (await fileExists(chartPaths[difficulty])) {
      ready[difficulty] = `/charts/${encodeURIComponent(id)}-${difficulty}.json`;
    }
  }
  return ready;
}

async function main() {
  requireCommand('ffmpeg');
  requireCommand('ffprobe');

  await fs.mkdir(SONGS_DIR, { recursive: true });
  await fs.mkdir(ART_DIR, { recursive: true });
  await fs.mkdir(CHART_DIR, { recursive: true });

  const entries = await fs.readdir(SONGS_DIR, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => AUDIO_EXTENSIONS.has(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b));

  if (files.length === 0) {
    log(`No audio files found in ${path.relative(ROOT, SONGS_DIR)}.`);
    return;
  }

  const charter = await findCharter();
  if (!charter) {
    console.warn('No charter binary found. Charts will be skipped until charter/ is built.');
  }

  for (const [index, filename] of files.entries()) {
    const source = path.join(SONGS_DIR, filename);
    const id = songIdFromFile(filename);
    const target = path.join(SONGS_DIR, `${id}${WAV_EXTENSION}`);
    const artPath = path.join(ART_DIR, `${id}.png`);
    const fallback = songInfoFromName(filename);

    log(`\n[${index + 1}/${files.length}] ${filename}`);
    log(`  Song id: ${id}`);

    const sourceMetadata = probeMetadata(source);

    if (await fileExists(artPath)) {
      log('  Cover art already present.');
    } else if (await extractCoverArt(source, artPath)) {
      log(`  Cover art: ${path.relative(ROOT, artPath)}`);
    } else {
      log('  No embedded cover art found.');
    }

    if (!(await convertToWav(source, target))) {
      console.warn('  Conversion skipped.');
      continue;
    }

    log(`  Audio: ${path.relative(ROOT, target)}`);

    const targetMetadata = probeMetadata(target);
    const charts = await generateCharts(charter, target, id);
    const chartList = DIFFICULTIES.filter((difficulty) => charts[difficulty]);
    log(chartList.length ? `  Charts: ${chartList.join(', ')}` : '  Chart not generated.');

    const artReady = await fileExists(artPath);
    const duration = sourceMetadata.duration ?? targetMetadata.duration ?? null;
    const store = await loadStore(SCORES_FILE);
    const previous = store.songs[id] || {};
    const primaryChart = charts.normal || charts.hard || charts.easy || charts.expert || null;

    store.songs[id] = {
      id,
      title: sourceMetadata.title || previous.title || fallback.title,
      artist: sourceMetadata.artist || previous.artist || fallback.artist,
      source: previous.source || filename,
      audio: `/songs/${encodeURIComponent(path.basename(target))}`,
      art: artReady ? `/art/${encodeURIComponent(id)}.png` : null,
      chart: primaryChart,
      charts,
      duration,
      updatedAt: Date.now(),
    };

    await saveStore(SCORES_FILE, store);
  }

  log('\nSong processing complete.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
