# Doom · Freedoom: Phase 1

The library app launches [doomgeneric](https://github.com/ozkl/doomgeneric) with the complete [Freedoom: Phase 1](https://freedoom.github.io/) IWAD. No id Software game data, download, account, host command or external asset server is required. Saves live in the engine's memory filesystem for this session. Sound effects come from the WAD; there is no music synthesizer.

Move with WASD, turn with left/right, run with Shift, fire with F or click, use doors with Space, switch weapons with 1–7, and toggle the map with M. Escape opens the engine menu; use arrows and Enter to select. Focus leaving the frame pauses the simulation.

## Distribution and rebuilding

`npm run build` assembles `Doom.html` from `index.html`, the precompiled JavaScript engine, licenses and engine sources. It needs no compiler or network. The two `.b64` files are data, not scripts. The library installs them beside the apps directory in `doom/` so each file fits the 8 MiB limit.

- **Engine and adapter:** GPL-2.0-or-later, see `LICENSE` and the notices in the source. `doomgeneric.tar.gz` is `git archive e257a09527062bfb986b6e5e0780839b6cbd5b71 LICENSE doomgeneric/Makefile 'doomgeneric/*.h' 'doomgeneric/*.c' | gzip -9` from the upstream repository. `browser.c` binds input, timing, audio and the framebuffer. To regenerate `engine.js.gz`, activate Emscripten 4.0.20 and run `sh apps/doom/build.sh` from the repository root, then `node scripts/build-doom.mjs`. This targets JavaScript rather than requiring WebAssembly compilation in a sandbox. The installed page includes the archive, C adapter and compiler script as base64 text in script elements named after each file with `.base64` appended.
- **Game data:** [Freedoom v0.13.0](https://github.com/freedoom/freedoom/releases/download/v0.13.0/freedoom-0.13.0.zip), see `COPYING.txt`. `phase1-0.b64` and `phase1-1.b64` are the two equal halves of the base64 encoding of `gzip.compress(freedoom1_bytes, mtime=0)` (Python, level 9). The page verifies the decompressed IWAD against its SHA-256 before starting the engine.
