#!/bin/sh
# Regenerate the Tauri PNG, Windows ICO and macOS ICNS from the checked-in SVG (macOS only).
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/icon.iconset"
sips -s format png icon.svg --out "$tmp/master.png" >/dev/null
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$tmp/master.png" --out "$tmp/icon.iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$tmp/master.png" --out "$tmp/icon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
cp "$tmp/icon.iconset/icon_128x128.png" icon.png
iconutil -c icns "$tmp/icon.iconset" -o icon.icns
sips -s format ico icon.png --out icon.ico >/dev/null
