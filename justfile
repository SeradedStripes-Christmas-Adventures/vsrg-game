set shell := ["bash", "-uc"]

game_dir := "game"

# List available recipes.
default:
    @just --list

# Install game dependencies.
install:
    cd {{game_dir}} && bun install

# Start the game server.
start:
    cd {{game_dir}} && bun run start

# Start the game server with file watching.
dev:
    cd {{game_dir}} && bun run dev

# Import new songs, extract art, convert audio, and generate charts.
process-songs:
    cd {{game_dir}} && bash public/process-songs.sh

# Syntax-check the server, scripts, and browser game code.
check:
    cd {{game_dir}} && for file in server.js lib/*.js scripts/*.js public/js/game.js; do node --check "$file"; done

# Build the Rust charter in release mode.
charter-build:
    cargo build --release --manifest-path charter/Cargo.toml

# Type-check the Rust charter.
charter-check:
    cargo check --manifest-path charter/Cargo.toml

# Run the Rust charter tests.
charter-test:
    cargo test --manifest-path charter/Cargo.toml
