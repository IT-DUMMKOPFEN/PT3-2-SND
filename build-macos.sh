#!/bin/bash
# Build PT3SNG for macOS Apple Silicon (unsigned .app + .dmg)
set -e
cd "$(dirname "$0")"
if ! command -v cargo >/dev/null; then
  echo "Rust fehlt – installieren mit: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"; exit 1
fi
if ! command -v npm >/dev/null; then
  echo "Node.js fehlt – installieren mit: brew install node"; exit 1
fi
rustup target add aarch64-apple-darwin >/dev/null 2>&1 || true
npm install --no-audit --no-fund
npx tauri build --target aarch64-apple-darwin --bundles app,dmg
echo
echo "Fertig:"
ls -1 src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/*.dmg 2>/dev/null || true
ls -1d src-tauri/target/aarch64-apple-darwin/release/bundle/macos/*.app 2>/dev/null || true
