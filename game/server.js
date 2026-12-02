import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bestScore, ensureStore, loadStore, saveStore } from './lib/store.js';
import { listSongs } from './lib/songs.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const scoresFile = path.join(__dirname, 'data', 'scores.json');

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(publicDir));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.get('/', (req, res) => {
  res.render('index');
});

app.get('/api/songs', async (req, res) => {
  try {
    const store = await loadStore(scoresFile);
    const songs = await listSongs(publicDir, store);
    res.send({ songs });
  } catch (err) {
    console.error('Failed to list songs:', err);
    res.status(500).send({ error: 'Failed to list songs' });
  }
});

app.get('/api/scores', async (req, res) => {
  try {
    const store = await loadStore(scoresFile);
    res.send({ scores: store.scores.slice(-100).reverse() });
  } catch (err) {
    console.error('Failed to load scores:', err);
    res.status(500).send({ error: 'Failed to load scores' });
  }
});

app.post('/api/scores', async (req, res) => {
  const body = req.body || {};
  const songId = typeof body.songId === 'string' ? body.songId.trim() : '';
  const score = Number(body.score);

  if (!songId || !Number.isFinite(score) || score < 0) {
    return res.status(400).send({ error: 'songId and a non-negative score are required' });
  }

  const difficulty =
    typeof body.difficulty === 'string' && body.difficulty.trim()
      ? body.difficulty.trim().slice(0, 32)
      : 'Normal';
  const accuracy = Math.min(1, Math.max(0, Number(body.accuracy) || 0));
  const rating = Math.max(0, Math.round(Number(body.rating) || 0));

  try {
    const store = await loadStore(scoresFile);
    const entry = {
      songId,
      score: Math.round(score),
      difficulty,
      accuracy,
      rating,
      at: Date.now(),
    };
    store.scores.push(entry);
    if (store.scores.length > 5000) store.scores.splice(0, store.scores.length - 5000);
    await saveStore(scoresFile, store);
    res.send({ success: true, entry, best: bestScore(store, songId) });
  } catch (err) {
    console.error('Failed to save score:', err);
    res.status(500).send({ error: 'Failed to save score' });
  }
});

await ensureStore(scoresFile);

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`VSRG running on http://localhost:${port}`);
});
