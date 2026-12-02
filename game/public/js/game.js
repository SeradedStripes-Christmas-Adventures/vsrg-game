// #region Elements //
const timerEl = document.getElementById('timer');
const scoreEl = document.getElementById('score');
const startBtn = document.getElementById('start');
const resetBtn = document.getElementById('reset');
const playfield = document.getElementById('playfield');
const gamePanel = document.getElementById('game');
const noticeEl = document.getElementById('notice');
const comboEl = document.getElementById('combo');
const multEl = document.getElementById('mult');
const difficultyDisplay = document.getElementById('difficultyDisplay');
const songListContainer = document.getElementById('songListContainer');
const songSearch = document.getElementById('songSearch');
const songCount = document.getElementById('songCount');
const songStatus = document.getElementById('songStatus');
const reactionStatsEl = document.getElementById('reactionStats');
const volumeInput = document.getElementById('volumeInput');
const reactionBtn = document.getElementById('reaction-btn');
const difficultyButtons = [...document.querySelectorAll('.difficulty-btn')];
const settingsOpenBtn = document.getElementById('settings-open');
const settingsOverlay = document.getElementById('settings-overlay');
const settingsCloseBtn = document.getElementById('settings-close');
const settingsResetBtn = document.getElementById('settings-reset');
const keyBindingsContainer = document.getElementById('key-bindings');
const settingsStatus = document.getElementById('settings-status');
// #endregion //

// #region State //
const MISS_WINDOW = 48;
const DIFFICULTY_WEIGHTS = { Easy: 0.75, Normal: 1, Hard: 1.25, Expert: 1.5 };
const DIFFICULTY_LANES = { Easy: 4, Normal: 4, Hard: 4, Expert: 5 };
const DIFFICULTY_SCORE_MULTIPLIERS = { Easy: 1, Normal: 1.5, Hard: 3, Expert: 5 };
const BASE_SPEED = 1000;
const DEFAULT_GAMEPAD_BINDINGS = {
  4: [14, 2, 0, 1],
  5: [14, 12, 2, 1, 3],
};
const GAMEPAD_BINDINGS_STORAGE = 'vsrg.gamepadBindings';
const DEFAULT_KEY_BINDINGS = {
  4: ['KeyA', 'KeyS', 'KeyK', 'KeyL'],
  5: ['KeyA', 'KeyS', 'KeyD', 'KeyK', 'KeyL'],
};
const KEY_BINDINGS_STORAGE = 'vsrg.keyBindings';
const KEY_LABELS = {
  Escape: 'Esc',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  ArrowLeft: '←',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowRight: '→',
  ShiftLeft: 'L Shift',
  ShiftRight: 'R Shift',
  ControlLeft: 'L Ctrl',
  ControlRight: 'R Ctrl',
  AltLeft: 'L Alt',
  AltRight: 'R Alt',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
};
const GAMEPAD_BUTTON_LABELS = {
  0: 'A / Cross',
  1: 'B / Circle',
  2: 'X / Square',
  3: 'Y / Triangle',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'Back / Select',
  9: 'Start',
  10: 'L3',
  11: 'R3',
  12: 'D-pad Up',
  13: 'D-pad Down',
  14: 'D-pad Left',
  15: 'D-pad Right',
  16: 'Home',
};
// Four-lane charts are expanded across five lanes without leaving the centre lane empty.
const EXPERT_COLUMN_MAP = [[0], [1, 2], [2, 3], [4]];

let keyBindings = loadKeyBindings();
let gamepadBindings = loadGamepadBindings();
let bindingTarget = null;
let songs = [];
let songCards = new Map();
let selectedSong = null;
let selectedCard = null;
let chart = null;
let chartSource = null;
let chartCache = new Map();
let chartRun = 0;
let audio = null;
let difficulty = 'Normal';
let noteSpeed = 1000;
let activeLanes = 0;
let running = false;
let countdownRun = 0;
let loadRun = 0;
let audioStarted = false;
let audioStartPerf = 0;
let duration = 30;
let timeLeft = 30;
let score = 0;
let combo = 0;
let multiplier = 1;
let gameTimer = null;
let scheduledNoteTimeouts = [];
let reactionStats = emptyReactionStats();
let rating = 0;
// #endregion //

// #region Key Bindings //
function cloneDefaultKeyBindings() {
  return {
    4: [...DEFAULT_KEY_BINDINGS[4]],
    5: [...DEFAULT_KEY_BINDINGS[5]],
  };
}

function loadKeyBindings() {
  const bindings = cloneDefaultKeyBindings();
  try {
    const stored = JSON.parse(localStorage.getItem(KEY_BINDINGS_STORAGE) || 'null');
    if (!stored || typeof stored !== 'object') return bindings;

    for (const lanes of [4, 5]) {
      const candidates = Array.isArray(stored[lanes]) ? stored[lanes] : [];
      const used = new Set();
      bindings[lanes] = bindings[lanes].map((defaultCode, index) => {
        let code = typeof candidates[index] === 'string' && candidates[index] ? candidates[index] : defaultCode;
        if (used.has(code)) {
          code = DEFAULT_KEY_BINDINGS[lanes].find((candidate) => !used.has(candidate)) || defaultCode;
        }
        used.add(code);
        return code;
      });
    }
  } catch (err) {
    console.warn('Could not load key bindings:', err);
    return cloneDefaultKeyBindings();
  }
  return bindings;
}

function saveKeyBindings() {
  try {
    localStorage.setItem(KEY_BINDINGS_STORAGE, JSON.stringify(keyBindings));
  } catch (err) {
    console.warn('Could not save key bindings:', err);
  }
}

function cloneDefaultGamepadBindings() {
  return {
    4: [...DEFAULT_GAMEPAD_BINDINGS[4]],
    5: [...DEFAULT_GAMEPAD_BINDINGS[5]],
  };
}

function loadGamepadBindings() {
  const bindings = cloneDefaultGamepadBindings();
  try {
    const stored = JSON.parse(localStorage.getItem(GAMEPAD_BINDINGS_STORAGE) || 'null');
    if (!stored || typeof stored !== 'object') return bindings;

    for (const lanes of [4, 5]) {
      const candidates = Array.isArray(stored[lanes]) ? stored[lanes] : [];
      const used = new Set();
      bindings[lanes] = bindings[lanes].map((defaultButton, index) => {
        let button = Number.isInteger(candidates[index]) && candidates[index] >= 0 ? candidates[index] : defaultButton;
        if (used.has(button)) {
          button = DEFAULT_GAMEPAD_BINDINGS[lanes].find((candidate) => !used.has(candidate));
          if (button === undefined) button = defaultButton;
        }
        used.add(button);
        return button;
      });
    }
  } catch (err) {
    console.warn('Could not load gamepad bindings:', err);
    return cloneDefaultGamepadBindings();
  }
  return bindings;
}

function saveGamepadBindings() {
  try {
    localStorage.setItem(GAMEPAD_BINDINGS_STORAGE, JSON.stringify(gamepadBindings));
  } catch (err) {
    console.warn('Could not save gamepad bindings:', err);
  }
}

function displayKey(code) {
  if (!code) return '?';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

function displayGamepadButton(index) {
  if (!Number.isInteger(index)) return '?';
  return GAMEPAD_BUTTON_LABELS[index] || `Button ${index}`;
}

function laneKeyMap(lanes) {
  const map = {};
  if (lanes === 4) {
    Object.assign(map, { ArrowLeft: 0, ArrowUp: 1, ArrowDown: 2, ArrowRight: 3 });
  }

  const bindings = keyBindings[lanes] || DEFAULT_KEY_BINDINGS[lanes];
  bindings.forEach((code, lane) => {
    if (code) map[code] = lane;
  });
  return map;
}

function laneGamepadMap(lanes) {
  const map = {};
  const bindings = gamepadBindings[lanes] || DEFAULT_GAMEPAD_BINDINGS[lanes];
  bindings.forEach((button, lane) => {
    if (Number.isInteger(button)) map[button] = lane;
  });
  return map;
}

function selectedLaneCount() {
  return DIFFICULTY_LANES[difficulty] || 4;
}

function activeLaneLayout() {
  const lanes = activeLanes || selectedLaneCount();
  return {
    keys: laneKeyMap(lanes),
    gamepad: laneGamepadMap(lanes),
  };
}

function updateLaneLabels() {
  const lanes = activeLanes || selectedLaneCount();
  const bindings = keyBindings[lanes] || DEFAULT_KEY_BINDINGS[lanes];
  playfield.querySelectorAll('.column').forEach((column, lane) => {
    const hitZone = column.querySelector('.hit-zone');
    if (hitZone) hitZone.textContent = displayKey(bindings[lane]);
  });
}

function renderLanes() {
  const count = selectedLaneCount();
  if (activeLanes === count && playfield.children.length === count) {
    updateLaneLabels();
    return;
  }

  const bindings = keyBindings[count] || DEFAULT_KEY_BINDINGS[count];
  playfield.innerHTML = '';

  bindings.forEach((code, index) => {
    const column = document.createElement('div');
    column.className = 'column';
    column.dataset.col = String(index);

    const hitZone = document.createElement('div');
    hitZone.className = 'hit-zone';
    hitZone.textContent = displayKey(code);

    column.append(hitZone);
    playfield.append(column);
  });

  activeLanes = count;
  setupTouchControls();
}
// #endregion //

// #region Song Browser //
async function loadSongs() {
  try {
    const response = await fetch('/api/songs');
    if (!response.ok) throw new Error(`Request failed: ${response.status}`);
    const data = await response.json();
    songs = Array.isArray(data.songs) ? data.songs : [];
    renderSongList();
  } catch (err) {
    console.error('Failed to load songs:', err);
    renderEmptyState('Could not load songs. Is the server running?');
  }
}

function renderSongList() {
  songListContainer.innerHTML = '';
  songCards = new Map();

  if (songs.length === 0) {
    renderEmptyState(
      'No songs yet. Add audio files to <code>public/songs/</code> and run <code>public/process-songs.sh</code>.'
    );
    songCount.textContent = '0';
    return;
  }

  songs.forEach((song, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'song-card';
    card.dataset.id = song.id;
    card.dataset.order = String(index);
    card.dataset.title = song.title;
    card.dataset.search = `${song.title} ${song.artist}`.toLowerCase();

    const art = document.createElement('img');
    art.src = song.art;
    art.alt = '';
    art.loading = 'lazy';
    art.addEventListener('error', () => {
      art.src = '/art/default.svg';
    }, { once: true });

    const meta = document.createElement('span');
    meta.className = 'song-meta';

    const title = document.createElement('strong');
    title.className = 'song-title';
    title.textContent = song.title;

    const subtitle = document.createElement('small');
    subtitle.className = 'song-subtitle';
    subtitle.textContent = songSubtitle(song);

    meta.append(title, subtitle);

    const load = document.createElement('span');
    load.className = 'song-load';
    load.textContent = 'Load';

    card.append(art, meta, load);
    card.addEventListener('click', () => selectSong(song, card));

    if (selectedSong && selectedSong.id === song.id) {
      card.classList.add('selected');
      selectedCard = card;
    }

    songCards.set(song.id, card);
    songListContainer.append(card);
  });

  songCount.textContent = String(songs.length);
  applySearch();
}

function renderEmptyState(message) {
  songListContainer.innerHTML = '';
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.innerHTML = message;
  songListContainer.append(empty);
}

function songSubtitle(song) {
  const parts = [];
  if (song.artist) parts.push(song.artist);
  if (song.best) parts.push(`best ${Number(song.best.score).toLocaleString()}`);
  if (!song.chart && !Object.keys(song.charts || {}).length) parts.push('no chart');
  return parts.join(' · ') || 'No metadata';
}

function updateCardBest(song) {
  const card = songCards.get(song.id);
  if (!card) return;
  const subtitle = card.querySelector('.song-subtitle');
  if (subtitle) subtitle.textContent = songSubtitle(song);
}

function selectSong(song, card) {
  if (selectedCard) selectedCard.classList.remove('selected');
  selectedCard = card;
  card.classList.add('selected');
  if (window.innerWidth < 980) gamePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  loadSelectedSong(song);
}

function applySearch() {
  const query = songSearch.value.trim().toLowerCase();
  const ordered = [...songCards.values()];

  for (const card of ordered) {
    const haystack = card.dataset.search || '';
    let relevance = 0;
    if (query && haystack.startsWith(query)) relevance = 2;
    else if (query && haystack.includes(query)) relevance = 1;

    card.dataset.relevance = String(relevance);
    card.style.display = !query || relevance ? '' : 'none';

    const title = card.querySelector('.song-title');
    if (title) setHighlightedText(title, card.dataset.title || '', query);
  }

  ordered.sort((a, b) => {
    const relevance = Number(b.dataset.relevance) - Number(a.dataset.relevance);
    if (query && relevance !== 0) return relevance;
    return Number(a.dataset.order) - Number(b.dataset.order);
  });

  for (const card of ordered) songListContainer.append(card);
}

function setHighlightedText(element, text, query) {
  element.textContent = '';
  if (!query) {
    element.textContent = text;
    return;
  }

  const lower = text.toLowerCase();
  let cursor = 0;
  let index = lower.indexOf(query);

  while (index !== -1) {
    if (index > cursor) element.append(text.slice(cursor, index));
    const mark = document.createElement('mark');
    mark.textContent = text.slice(index, index + query.length);
    element.append(mark);
    cursor = index + query.length;
    index = lower.indexOf(query, cursor);
  }

  if (cursor < text.length) element.append(text.slice(cursor));
}

songSearch.addEventListener('input', applySearch);
// #endregion //

// #region Loading //
function chartUrlForDifficulty(song, difficultyName) {
  if (!song) return null;
  const key = String(difficultyName || 'Normal').toLowerCase();
  return song.charts?.[key] || song.chart || null;
}

async function loadChartForSong(song, difficultyName) {
  const url = chartUrlForDifficulty(song, difficultyName);
  if (!url) return null;

  const cacheKey = `${song.id}:${url}`;
  if (chartCache.has(cacheKey)) return chartCache.get(cacheKey);

  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = await response.json();
    chartCache.set(cacheKey, data);
    return data;
  } catch (err) {
    console.warn('Could not load chart:', err);
    return null;
  }
}

function updateSongStatus() {
  if (!selectedSong || !audio) return;
  const label = selectedSong.artist ? `${selectedSong.title} - ${selectedSong.artist}` : selectedSong.title;
  const chartLabel = chart && Array.isArray(chart.notes) && chart.notes.length ? '' : ' (fallback chart)';
  songStatus.textContent = `Ready: ${label}${chartLabel}`;
}

async function refreshChartForDifficulty() {
  if (!selectedSong) return;

  const song = selectedSong;
  const requestedDifficulty = difficulty;
  const runId = ++chartRun;
  const loaded = await loadChartForSong(song, requestedDifficulty);

  if (runId !== chartRun || selectedSong !== song) return;
  chart = loaded;
  chartSource = loaded ? 'loaded' : null;
  updateSongStatus();
}

async function loadSelectedSong(song) {
  selectedSong = song;
  const runId = ++loadRun;
  chartRun += 1;
  resetGame();
  chart = null;
  chartSource = null;

  score = 0;
  setScore(score);
  resetCombo();
  setResults('');
  duration = song.duration ? Math.max(1, Math.ceil(song.duration)) : 30;
  setTimer(duration);
  songStatus.textContent = `Loading ${song.title}...`;
  startBtn.disabled = true;
  resetBtn.disabled = true;

  const loadedChart = await loadChartForSong(song, difficulty);
  if (runId !== loadRun) return;
  chart = loadedChart;
  chartSource = loadedChart ? 'loaded' : null;

  if (audio) {
    audio.pause();
    audio.src = '';
    audio = null;
  }

  audio = new Audio();
  audio.preload = 'metadata';
  audio.volume = readVolume();

  const applyMetadata = () => {
    if (runId !== loadRun || !audio) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      duration = Math.max(1, Math.ceil(audio.duration));
      setTimer(duration);
    }
    updateSongStatus();
    startBtn.disabled = false;
  };

  audio.addEventListener('loadedmetadata', applyMetadata, { once: true });
  audio.addEventListener('error', () => {
    if (runId !== loadRun) return;
    songStatus.textContent = `Could not load ${song.title}.`;
    startBtn.disabled = true;
  }, { once: true });
  audio.addEventListener('ended', () => {
    if (running) stopGame();
  });

  audio.src = song.audio;
  audio.load();
}

function readVolume() {
  return Math.min(1, Math.max(0.01, (Number(volumeInput.value) || 40) / 100));
}

function ensureChart() {
  const fallbackColumns = Math.max(4, activeLanes || selectedLaneCount());
  const fallbackMatchesLanes = chartSource === 'fallback' && chart?.fallbackColumns === fallbackColumns;
  if (chart && Array.isArray(chart.notes) && chart.notes.length > 0 && (chartSource !== 'fallback' || fallbackMatchesLanes)) {
    return chart;
  }

  const notes = [];
  const end = Math.max(6, duration - 2);
  let column = 0;
  for (let time = 2; time <= end; time += 0.5) {
    notes.push({ time: Math.round(time * 1000) / 1000, col: column });
    column = (column + 1) % fallbackColumns;
  }
  chart = { notes, fallbackColumns };
  chartSource = 'fallback';
  return chart;
}
// #endregion //

// #region Song Play //
async function beginCountdown() {
  if (running || !selectedSong || !audio) return;

  renderLanes();
  const runId = ++countdownRun;
  startBtn.disabled = true;
  resetBtn.disabled = true;

  const overlay = document.getElementById('countdown');
  const text = overlay.querySelector('.countdown-text');
  overlay.style.display = 'flex';

  for (let count = 5; count >= 1; count -= 1) {
    if (runId !== countdownRun) return;
    text.textContent = String(count);
    showNotice(String(count));
    await delay(700);
  }

  if (runId !== countdownRun) return;
  overlay.style.display = 'none';
  await startGame();
  if (!running) {
    startBtn.disabled = false;
    resetBtn.disabled = true;
  }
}

async function startGame() {
  if (!audio || !selectedSong) return;

  if (!Number.isFinite(audio.duration)) {
    await waitForMetadata(audio);
  }

  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    duration = Math.max(1, Math.ceil(audio.duration));
  }
  setTimer(duration);

  score = 0;
  setScore(score);
  resetCombo();
  resetReactionStats();
  setResults('');
  await refreshChartForDifficulty();
  ensureChart();
  clearNotes();
  clearScheduledNotes();

  running = true;
  startBtn.disabled = true;
  resetBtn.disabled = false;

  try {
    audio.currentTime = 0;
    await audio.play();
  } catch (err) {
    console.warn('Playback failed:', err);
    running = false;
    startBtn.disabled = false;
    resetBtn.disabled = true;
    showNotice('Playback failed.', 'miss');
    return;
  }

  if (!running) {
    audio.pause();
    return;
  }

  audioStarted = true;
  audioStartPerf = performance.now();
  scheduleChartNotes();
  startTimer();
}

function waitForMetadata(target) {
  if (target.readyState >= 1 || Number.isFinite(target.duration)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      target.removeEventListener('loadedmetadata', done);
      target.removeEventListener('error', done);
      resolve();
    };
    target.addEventListener('loadedmetadata', done, { once: true });
    target.addEventListener('error', done, { once: true });
  });
}

function startTimer() {
  clearInterval(gameTimer);
  timeLeft = Math.max(1, Math.ceil(audio?.duration || duration));
  setTimer(timeLeft);
  gameTimer = setInterval(() => {
    if (!running) return;
    timeLeft = Math.max(0, timeLeft - 1);
    setTimer(timeLeft);
    if (timeLeft <= 0) stopGame();
  }, 1000);
}

function stopGame() {
  if (!running) return;
  running = false;
  clearInterval(gameTimer);
  gameTimer = null;
  clearScheduledNotes();
  clearNotes();
  audioStarted = false;

  if (audio) {
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (err) {
      console.warn('Could not stop audio:', err);
    }
  }

  startBtn.disabled = false;
  resetBtn.disabled = true;
  finishGame();
}

function resetGame() {
  countdownRun += 1;
  running = false;
  clearInterval(gameTimer);
  gameTimer = null;
  clearScheduledNotes();
  clearNotes();
  renderLanes();
  audioStarted = false;

  if (audio) {
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (err) {
      console.warn('Could not reset audio:', err);
    }
  }

  const overlay = document.getElementById('countdown');
  if (overlay) overlay.style.display = 'none';

  score = 0;
  setScore(score);
  resetCombo();
  setTimer(duration);
  resetReactionStats();
  setResults('');
  startBtn.disabled = !(selectedSong && audio);
  resetBtn.disabled = true;
}

function finishGame() {
  const stats = calculateResults({
    godly: reactionStats.godly,
    demonic: reactionStats.demonic,
    perfect: reactionStats.perfect,
    good: reactionStats.good,
    miss: reactionStats.miss,
    totalNotes: reactionStats.totalNotes,
    totalDist: reactionStats.totalDist,
  }, difficulty);

  showSongResults(stats, selectedSong?.best || null);
  submitScore(stats);
}

async function submitScore(stats) {
  if (!selectedSong) return;

  try {
    const response = await fetch('/api/scores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        songId: selectedSong.id,
        score,
        difficulty,
        accuracy: stats.accuracy,
        rating: stats.rating,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || 'Save failed');

    if (data.best) {
      selectedSong.best = data.best;
      updateCardBest(selectedSong);
      showSongResults(stats, data.best);
    }
  } catch (err) {
    console.warn('Could not save score:', err);
    showNotice('Score not saved.', 'miss');
  }
}
// #endregion //

// #region Notes //
function notesForActiveLanes(notes) {
  const columns = Math.max(1, activeLanes || selectedLaneCount());
  const hasFifthLane = notes.some((note) => Number.isFinite(note.col) && note.col >= 4);
  const cursors = [0, 0, 0, 0];

  return notes.map((note) => {
    if (!note || !Number.isFinite(note.col)) return note;

    const sourceColumn = Math.max(0, Math.min(3, Math.floor(note.col)));
    if (columns === 4) return { ...note, col: sourceColumn };
    if (hasFifthLane) return { ...note, col: Math.max(0, Math.min(4, Math.floor(note.col))) };

    const options = EXPERT_COLUMN_MAP[sourceColumn];
    const column = options[cursors[sourceColumn] % options.length];
    cursors[sourceColumn] += 1;
    return { ...note, col: column };
  });
}

function scheduleChartNotes() {
  clearScheduledNotes();
  if (!chart || !Array.isArray(chart.notes) || !audioStarted) return;

  const columns = Math.max(1, activeLanes || selectedLaneCount());
  for (const note of notesForActiveLanes(chart.notes)) {
    if (!note || !Number.isFinite(note.time) || !Number.isFinite(note.col)) continue;
    const column = Math.max(0, Math.min(columns - 1, Math.floor(note.col)));
    const spawnAt = audioStartPerf + note.time * 1000 - noteSpeed;
    const delayMs = Math.max(0, spawnAt - performance.now());
    scheduledNoteTimeouts.push(setTimeout(() => createNote(column), delayMs));
  }
}

function clearScheduledNotes() {
  for (const timeout of scheduledNoteTimeouts) clearTimeout(timeout);
  scheduledNoteTimeouts = [];
}

function createNote(column) {
  if (!running) return;

  const columnEl = playfield.querySelector(`.column[data-col="${column}"]`);
  if (!columnEl) return;

  const note = document.createElement('div');
  note.className = `note note${column}`;
  columnEl.append(note);

  // Cross the hit line at noteSpeed, then keep moving so late hits still register as late.
  const noteHeight = note.offsetHeight || 36;
  const startTop = -noteHeight;
  const hitTop = Math.max(0, columnEl.clientHeight - 63);
  const endTop = hitTop + 100;
  const hitDistance = Math.max(1, hitTop - startTop);
  const travelDistance = endTop - startTop;
  const travelTime = Math.max(60, Math.round((noteSpeed * travelDistance) / hitDistance));

  void note.offsetWidth;
  requestAnimationFrame(() => {
    if (!note.isConnected) return;
    note.style.transition = `transform ${travelTime}ms linear`;
    note.style.transform = `translateY(${endTop}px)`;
  });

  const removal = setTimeout(() => {
    if (!note.isConnected) return;
    reactionStats.miss += 1;
    reactionStats.totalNotes += 1;
    resetCombo();
    showHit(columnEl, 'miss', 'Miss');
    note.remove();
  }, noteSpeed + 140);

  note.dataset.removal = String(removal);
  return note;
}

function clearNotes() {
  for (const note of playfield.querySelectorAll('.note')) {
    if (note.dataset.removal) clearTimeout(Number(note.dataset.removal));
    note.remove();
  }
}

function handleHit(column) {
  if (!running) return;

  const columnEl = playfield.querySelector(`.column[data-col="${column}"]`);
  if (!columnEl) return;

  const note = columnEl.querySelector('.note');
  if (!note) {
    resetCombo();
    showHit(columnEl, 'miss', 'Miss');
    return;
  }

  const hitZone = columnEl.querySelector('.hit-zone');
  if (!hitZone) return;

  const noteRect = note.getBoundingClientRect();
  const zoneRect = hitZone.getBoundingClientRect();
  const distance = Math.abs(
    noteRect.top + noteRect.height / 2 - (zoneRect.top + zoneRect.height / 2)
  );

  if (distance >= MISS_WINDOW) {
    clearNoteRemoval(note);
    note.remove();
    reactionStats.miss += 1;
    reactionStats.totalNotes += 1;
    resetCombo();
    showHit(columnEl, 'miss', 'Miss');
    return;
  }

  let points;
  let hitClass;
  let label;

  if (distance < 3) {
    points = 2000;
    hitClass = 'godly';
    label = 'Godly!';
    reactionStats.godly += 1;
  } else if (distance < 6) {
    points = 1200;
    hitClass = 'demonic';
    label = 'Demonic!';
    reactionStats.demonic += 1;
  } else if (distance < 24) {
    points = 1000;
    hitClass = 'perfect';
    label = 'Perfect!';
    reactionStats.perfect += 1;
  } else {
    points = 600;
    hitClass = 'good';
    label = 'Good!';
    reactionStats.good += 1;
  }

  increaseCombo();
  score += points * difficultyMultiplier() * multiplier;
  reactionStats.totalNotes += 1;
  reactionStats.totalDist += distance;
  setScore(score);
  clearNoteRemoval(note);
  note.remove();
  showHit(columnEl, hitClass, label);
}

function clearNoteRemoval(note) {
  if (note.dataset.removal) {
    clearTimeout(Number(note.dataset.removal));
    delete note.dataset.removal;
  }
}

function difficultyMultiplier() {
  return DIFFICULTY_SCORE_MULTIPLIERS[difficulty] || 1;
}

function showHit(columnEl, className, text) {
  const effect = document.createElement('div');
  effect.className = `hit ${className}`;
  effect.textContent = text;
  columnEl.append(effect);
  setTimeout(() => effect.remove(), 300);
  showNotice(text, className);
}
// #endregion //

// #region HUD //
function setTimer(value) {
  timerEl.textContent = String(Math.max(0, Math.ceil(value)));
}

function setScore(value) {
  scoreEl.textContent = Number(value).toLocaleString();
}

function setCombo(value) {
  combo = value;
  comboEl.textContent = String(combo);
  multiplier = Math.min(6, 1 + Math.floor(combo / 10));
  if (combo >= 100) multiplier = 7;
  if (combo >= 200) multiplier = 8;
  if (combo >= 300) multiplier = 9;
  if (combo >= 400) multiplier = 10;
  multEl.textContent = `x${multiplier}`;
}

function increaseCombo() {
  setCombo(combo + 1);
}

function resetCombo() {
  setCombo(0);
}

function setDifficultyLabel(label) {
  difficultyDisplay.textContent = label;
}

function showNotice(text, className = '') {
  noticeEl.textContent = text;
  noticeEl.className = `notice ${className}`;
  void noticeEl.offsetWidth;
  noticeEl.classList.add('visible');
  clearTimeout(noticeEl.hideTimeout);
  noticeEl.hideTimeout = setTimeout(() => {
    noticeEl.classList.remove('visible');
  }, 700);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
// #endregion //

// #region Settings //
function openSettings() {
  bindingTarget = null;
  settingsStatus.textContent = '';
  renderBindings();
  settingsOverlay.hidden = false;
  settingsCloseBtn.focus();
}

function closeSettings() {
  if (settingsOverlay.hidden) return;
  bindingTarget = null;
  settingsStatus.textContent = '';
  settingsOverlay.hidden = true;
  renderBindings();
  settingsOpenBtn.focus();
}

function renderBindings() {
  keyBindingsContainer.innerHTML = '';

  for (const lanes of [4, 5]) {
    const group = document.createElement('section');
    group.className = 'settings-group';

    const heading = document.createElement('h3');
    heading.textContent = `${lanes} lanes`;
    group.append(heading);

    const list = document.createElement('div');
    list.className = 'binding-list';

    const header = document.createElement('div');
    header.className = 'binding-header';
    for (const text of ['Lane', 'Keyboard', 'Gamepad']) {
      const column = document.createElement('span');
      column.textContent = text;
      header.append(column);
    }
    list.append(header);

    for (let lane = 0; lane < lanes; lane += 1) {
      const row = document.createElement('div');
      row.className = 'binding-row';

      const label = document.createElement('span');
      label.className = 'binding-lane';
      label.textContent = `Lane ${lane + 1}`;

      const listeningKey = bindingTarget?.type === 'keyboard' && bindingTarget?.lanes === lanes && bindingTarget?.lane === lane;
      const keyButton = document.createElement('button');
      keyButton.type = 'button';
      keyButton.className = `binding-key${listeningKey ? ' listening' : ''}`;
      keyButton.title = `Rebind keyboard key for lane ${lane + 1}`;
      keyButton.textContent = listeningKey ? 'Press a key...' : displayKey(keyBindings[lanes][lane]);
      keyButton.addEventListener('click', () => beginRebind(lanes, lane, 'keyboard'));

      const listeningPad = bindingTarget?.type === 'gamepad' && bindingTarget?.lanes === lanes && bindingTarget?.lane === lane;
      const padButton = document.createElement('button');
      padButton.type = 'button';
      padButton.className = `binding-key${listeningPad ? ' listening' : ''}`;
      padButton.title = `Rebind gamepad button for lane ${lane + 1}`;
      padButton.textContent = listeningPad ? 'Press a button...' : displayGamepadButton(gamepadBindings[lanes][lane]);
      padButton.addEventListener('click', () => beginRebind(lanes, lane, 'gamepad'));

      row.append(label, keyButton, padButton);
      list.append(row);
    }

    group.append(list);
    keyBindingsContainer.append(group);
  }
}

function beginRebind(lanes, lane, type) {
  bindingTarget = { lanes, lane, type };

  if (type === 'gamepad') {
    const gamepad = getActiveGamepad();
    previousButtons = gamepad ? gamepad.buttons.map((button) => button.pressed) : [];
    settingsStatus.textContent = gamepad
      ? `Press a gamepad button for lane ${lane + 1} (${lanes} lanes). Esc cancels.`
      : 'Connect a gamepad, then press a button. Esc cancels.';
  } else {
    settingsStatus.textContent = `Press a key for lane ${lane + 1} (${lanes} lanes). Esc cancels.`;
  }

  renderBindings();
}

function handleSettingsKey(event) {
  if (settingsOverlay.hidden) return;

  if (!bindingTarget) {
    if (event.code === 'Escape') {
      event.preventDefault();
      closeSettings();
    }
    return;
  }

  if (event.code === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    bindingTarget = null;
    settingsStatus.textContent = '';
    renderBindings();
    return;
  }

  if (bindingTarget.type !== 'keyboard') return;

  event.preventDefault();
  event.stopPropagation();

  const { lanes, lane } = bindingTarget;
  const duplicateLane = keyBindings[lanes].findIndex((code, index) => index !== lane && code === event.code);
  if (duplicateLane !== -1) {
    settingsStatus.textContent = `${displayKey(event.code)} is already bound to lane ${duplicateLane + 1}.`;
    return;
  }

  keyBindings[lanes][lane] = event.code;
  bindingTarget = null;
  saveKeyBindings();
  updateLaneLabels();
  renderBindings();
  settingsStatus.textContent = `Lane ${lane + 1} bound to ${displayKey(event.code)}.`;
}

function bindGamepadButton(index) {
  if (!bindingTarget || bindingTarget.type !== 'gamepad') return;

  const { lanes, lane } = bindingTarget;
  const duplicateLane = gamepadBindings[lanes].findIndex((button, otherLane) => otherLane !== lane && button === index);
  if (duplicateLane !== -1) {
    settingsStatus.textContent = `${displayGamepadButton(index)} is already bound to lane ${duplicateLane + 1}.`;
    return;
  }

  gamepadBindings[lanes][lane] = index;
  bindingTarget = null;
  saveGamepadBindings();
  renderBindings();
  settingsStatus.textContent = `Lane ${lane + 1} gamepad bound to ${displayGamepadButton(index)}.`;
}

settingsOpenBtn.addEventListener('click', openSettings);
settingsCloseBtn.addEventListener('click', closeSettings);
settingsOverlay.addEventListener('click', (event) => {
  if (event.target === settingsOverlay) closeSettings();
});
settingsResetBtn.addEventListener('click', () => {
  keyBindings = cloneDefaultKeyBindings();
  gamepadBindings = cloneDefaultGamepadBindings();
  bindingTarget = null;
  saveKeyBindings();
  saveGamepadBindings();
  updateLaneLabels();
  renderBindings();
  settingsStatus.textContent = 'Bindings reset to defaults.';
});
window.addEventListener('keydown', handleSettingsKey, true);
// #endregion //

// #region Results //
function emptyReactionStats() {
  return {
    godly: 0,
    demonic: 0,
    perfect: 0,
    good: 0,
    miss: 0,
    totalNotes: 0,
    totalDist: 0,
  };
}

function resetReactionStats() {
  reactionStats = emptyReactionStats();
}

function getSkillLevel(avgOffset) {
  if (avgOffset <= 1) return 'God';
  if (avgOffset <= 5) return 'Esport Pro';
  if (avgOffset <= 10) return 'Professional';
  if (avgOffset <= 15) return 'Semi-Professional';
  if (avgOffset <= 20) return 'Advanced';
  if (avgOffset <= 25) return 'Skilled Intermediate';
  if (avgOffset <= 30) return 'Intermediate';
  if (avgOffset <= 35) return 'Casual Intermediate';
  if (avgOffset <= 50) return 'Novice';
  return 'Beginner';
}

function calculateRating(accuracy, avgOffset, weight) {
  const performance = accuracy * 100 - avgOffset;
  const gain = (performance * weight) / 10;
  const scaling = 1 - Math.pow(rating / 1000, 1.2);
  rating = Math.round(Math.max(0, Math.min(1000, rating + gain * scaling)));
  return rating;
}

function calculateResults(results, difficultyName) {
  const totalNotes = results.totalNotes;
  const totalHits = results.godly + results.demonic + results.perfect + results.good;
  const accuracy = totalNotes > 0 ? totalHits / totalNotes : 0;
  const avgOffset = totalNotes > 0 ? results.totalDist / totalNotes : 0;
  const level = totalNotes > 0 ? getSkillLevel(avgOffset) : 'Unplayed';
  const weight = DIFFICULTY_WEIGHTS[difficultyName] || 1;
  const newRating = calculateRating(accuracy, avgOffset, weight);

  return { accuracy, avgOffset, level, rating: newRating, totalNotes, totalHits };
}

function showSongResults(stats, best) {
  const divider = '<span class="divider">|</span>';
  const bestLine = best
    ? `<br>Best: ${Number(best.score).toLocaleString()}${best.difficulty ? ` · ${best.difficulty}` : ''}`
    : '';

  reactionStatsEl.innerHTML = `
    <b>Results</b> ${divider}
    Godly: ${reactionStats.godly} ${divider}
    Demonic: ${reactionStats.demonic} ${divider}
    Perfect: ${reactionStats.perfect} ${divider}
    Good: ${reactionStats.good} ${divider}
    Miss: ${reactionStats.miss}<br>
    Accuracy: ${(stats.accuracy * 100).toFixed(1)}% ${divider}
    Avg offset: ${stats.avgOffset.toFixed(2)} ${divider}
    Level: ${stats.level} ${divider}
    Rating: ${stats.rating}
    ${bestLine}
  `;
}

function setResults(value) {
  reactionStatsEl.innerHTML = value;
}
// #endregion //

// #region Controls //
let gamepadIndex = null;
let previousButtons = [];

function getActiveGamepad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  if (gamepadIndex !== null && pads[gamepadIndex]) return pads[gamepadIndex];

  for (const pad of pads) {
    if (pad) {
      gamepadIndex = pad.index;
      return pad;
    }
  }
  return null;
}

function pollGamepad() {
  const gamepad = getActiveGamepad();
  if (!gamepad) {
    previousButtons = [];
    return;
  }

  const binding = bindingTarget?.type === 'gamepad' && !settingsOverlay.hidden ? bindingTarget : null;
  const buttonMap = settingsOverlay.hidden ? activeLaneLayout().gamepad : null;

  gamepad.buttons.forEach((button, index) => {
    const pressed = button.pressed;
    if (pressed && !previousButtons[index]) {
      if (binding) bindGamepadButton(index);
      else if (buttonMap[index] !== undefined) handleHit(buttonMap[index]);
    }
    previousButtons[index] = pressed;
  });
}

window.addEventListener('gamepadconnected', (event) => {
  gamepadIndex = event.gamepad.index;
  previousButtons = [];
  if (settingsOverlay && !settingsOverlay.hidden) renderBindings();
});

window.addEventListener('gamepaddisconnected', () => {
  gamepadIndex = null;
  previousButtons = [];
});

function handleKey(event) {
  if (!settingsOverlay.hidden) return;

  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  const keyName = event.key.startsWith('Arrow') ? event.key : event.code;
  const column = activeLaneLayout().keys[keyName];
  if (column === undefined) return;

  event.preventDefault();
  handleHit(column);
}

function setupTouchControls() {
  playfield.querySelectorAll('.column').forEach((columnEl, index) => {
    columnEl.addEventListener('touchstart', (event) => {
      event.preventDefault();
      handleHit(index);
      columnEl.classList.add('tapped');
    }, { passive: false });

    columnEl.addEventListener('touchend', () => {
      columnEl.classList.remove('tapped');
    });
  });
}

startBtn.addEventListener('click', beginCountdown);
resetBtn.addEventListener('click', resetGame);

for (const button of difficultyButtons) {
  button.addEventListener('click', () => {
    // data-speed uses 1000 for 1x; convert it to note travel time in milliseconds.
    const speed = Number(button.dataset.speed) || BASE_SPEED;
    noteSpeed = Math.round((BASE_SPEED * BASE_SPEED) / speed);
    difficulty = button.dataset.difficulty || 'Normal';
    setDifficultyLabel(difficulty);
    for (const other of difficultyButtons) other.classList.toggle('active', other === button);
    if (running) {
      showNotice('Difficulty applies on restart.');
    } else {
      renderLanes();
      refreshChartForDifficulty();
    }
  });
}

volumeInput.addEventListener('input', () => {
  if (audio) audio.volume = readVolume();
});

window.addEventListener('keydown', handleKey);

function gameLoop() {
  pollGamepad();
  requestAnimationFrame(gameLoop);
}
// #endregion //

// #region Reaction Test //
let testCount = 0;
let reactionStartTime = 0;
let reactionTimeout = null;
const reactionTimes = [];

if (reactionBtn) reactionBtn.addEventListener('click', startReactionMode);

function startReactionMode() {
  if (testCount >= 5) return;

  resetGame();
  document.body.innerHTML = `
    <div id="reaction-screen" class="reaction-container">
      <p id="reaction-text">Wait for green...</p>
      <button id="reaction-click" disabled>...</button>
      <p id="reaction-result"></p>
      <button id="reaction-back">Back</button>
    </div>
  `;

  const clickBtn = document.getElementById('reaction-click');
  const resultEl = document.getElementById('reaction-result');
  const backBtn = document.getElementById('reaction-back');
  const textEl = document.getElementById('reaction-text');

  backBtn.addEventListener('click', () => location.reload());

  const waitTime = Math.random() * 3000 + 2000;
  reactionTimeout = setTimeout(() => {
    textEl.textContent = 'CLICK NOW!';
    clickBtn.disabled = false;
    clickBtn.textContent = 'Click!';
    reactionStartTime = Date.now();
  }, waitTime);

  clickBtn.addEventListener('click', () => {
    if (clickBtn.disabled) {
      resultEl.textContent = 'Too early!';
      clearTimeout(reactionTimeout);
      setTimeout(startReactionMode, 1500);
      return;
    }

    const reactionTime = Date.now() - reactionStartTime;
    reactionTimes.push(reactionTime);
    testCount += 1;

    const best = Math.min(...reactionTimes);
    resultEl.textContent = `${reactionTime.toFixed(0)} ms (best ${best.toFixed(0)} ms)`;

    clickBtn.disabled = true;
    clickBtn.textContent = 'Done!';

    if (testCount < 5) {
      setTimeout(startReactionMode, 1500);
    } else {
      setTimeout(showReactionAverage, 1500);
    }
  });
}

function showReactionAverage() {
  const average = reactionTimes.reduce((sum, time) => sum + time, 0) / reactionTimes.length;
  document.body.innerHTML = `
    <div class="reaction-container">
      <h2>Test complete</h2>
      <p>Average reaction time: ${average.toFixed(0)} ms</p>
      <button id="reaction-restart">Restart tests</button>
    </div>
  `;
  document.getElementById('reaction-restart').addEventListener('click', () => {
    testCount = 0;
    reactionTimes.length = 0;
    startReactionMode();
  });
}
// #endregion //

// #region Boot //
startBtn.disabled = true;
resetBtn.disabled = true;
loadSongs();
renderLanes();
gameLoop();
// #endregion //
