#!/bin/sh
# Build a native sidecar for this host, then bundle the macOS app using Tauri CLI 2.
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" != Darwin ]; then
  echo 'Desktop bundling currently targets macOS only.' >&2
  exit 1
fi
BUN=${BUN:-bun}
"$BUN" scripts/build-native.ts
triple=$(rustc -vV | sed -n 's/^host: //p')
mkdir -p src-tauri/binaries
install -m 755 dist/native/apple-pi "src-tauri/binaries/apple-pi-$triple"
npx --yes --package @tauri-apps/cli@2.13.0 tauri build --bundles app --target "$triple"
