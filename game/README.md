# VSRG Game

A vertical scrolling rhythm game.
Charts are generated from local audio files by the charter in `../charter/`.

## Setup

```bash
bun install
bun run start
```

The server runs on `http://localhost:3000` by default.
Set `PORT` to use a different port.

You can also use `npm install` and `npm start`.

## Adding Songs

1. Put audio files in `public/songs/`.
2. Run `bash public/process-songs.sh` or `bun run process-songs`.

The processing script requires `ffmpeg` and `ffprobe`.
The processing script does the following for each song:

- Derives a filesystem-safe song id from the filename.
- Extracts embedded cover art to `public/art/<song-id>.png`.
- Converts the audio to `public/songs/<song-id>.wav` and deletes the original file.
- Runs the charter and writes `public/charts/<song-id>-<difficulty>.json` for Easy, Normal, Hard, and Expert.
- Records song metadata in `data/scores.json`.

Existing audio and art are skipped.
If any difficulty chart is missing, the charter regenerates all four charts for that song.

## Difficulties

- Easy - four lanes with fewer notes.
- Normal - four lanes with the baseline note density.
- Hard - four lanes with a higher note density.
- Expert - five lanes with the Hard note density.

## Charter

Build the charter from the repository root with `just charter-build`, which runs `cargo build --release --manifest-path charter/Cargo.toml`.

The script looks for a charter binary in this order:

1. `CHARTER_BIN` environment variable.
2. `../charter/target/release/charter`.
3. `../charter/target/debug/charter`.
4. `../charter/target/release/chart_cli`.
5. `../charter/target/debug/chart_cli`.
6. `../charter/charter`.

If no binary exists, songs are still imported and the game uses a fallback chart.

## Data

The server stores local scores and song metadata in `data/scores.json`.

## Layout

- `server.js` - Express server and JSON API.
- `data/scores.json` - local song metadata and score history.
- `public/songs/` - uploaded audio files.
- `public/art/` - extracted cover art.
- `public/charts/` - generated chart JSON.
- `public/process-songs.sh` - song import entry point.
- `scripts/process-songs.js` - import, art, audio conversion, and charter pipeline.
- `views/index.ejs` - game page.
- `public/js/game.js` - browser game logic.
- `public/css/style.css` - game styles.
