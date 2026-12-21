#!/bin/bash
# Doppelklick im Finder: baut PT3SNG für macOS (Apple Silicon)
cd "$(dirname "$0")"
chmod +x build-macos.sh
./build-macos.sh
echo
read -n 1 -s -r -p "Fertig – beliebige Taste zum Schließen"
