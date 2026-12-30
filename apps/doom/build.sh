#!/bin/sh
# Rebuild the embedded JavaScript engine with Emscripten 4.0.20 (no wasm-eval).
set -eu
cd "$(dirname "$0")"
app=$PWD
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT
tar -xzf doomgeneric.tar.gz -C "$src"
cd "$src/doomgeneric"
sources=$(sed -n 's/^SRC_DOOM = //p' Makefile | sed 's/doomgeneric_xlib.o//;s/\.o/.c/g')
# shellcheck disable=SC2086
emcc -O3 -I. -DDOOMGENERIC_RESX=320 -DDOOMGENERIC_RESY=200 $sources "$app/browser.c" \
  -Wl,--wrap=I_Quit,--wrap=I_StartSound,--wrap=I_StopSound,--wrap=I_SoundIsPlaying \
  -sWASM=0 -sENVIRONMENT=web -sMODULARIZE -sEXPORT_NAME=createEngine \
  -sEXPORTED_RUNTIME_METHODS=FS,HEAPU8 -sINITIAL_MEMORY=100663296 -sEXIT_RUNTIME=1 \
  -o "$src/engine.js"
cd "$app"
gzip -9nc "$src/engine.js" > engine.js.gz
