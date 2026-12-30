// Browser adapter for doomgeneric, GPL-2.0-or-later.
#include <emscripten.h>
#include "doomgeneric.h"
#include "doomtype.h"
#include "i_sound.h"
#include "d_loop.h"

void DG_Init(void) {}
void DG_DrawFrame(void) {}
void DG_SetWindowTitle(const char *title) {}

// JS advances the simulation one tic at a time. Let synchronous transitions
// (e.g. the melt wipe) advance their own clock without blocking the browser.
static uint32_t clock_ms = 1;
void DG_SleepMs(uint32_t ms) { clock_ms += ms; }
uint32_t DG_GetTicksMs(void) { return clock_ms; }

EM_JS(int, next_key, (), { return Module.nextKey(); });
int DG_GetKey(int *pressed, unsigned char *key) {
    int event = next_key();
    if (!event) return 0;
    *pressed = event > 0;
    *key = abs(event);
    return 1;
}

// Send sample names to the page, which decodes DMX audio from the same IWAD.
int __wrap_I_StartSound(sfxinfo_t *sound, int channel, int volume, int sep) {
    if (sound->link) sound = sound->link;
    EM_ASM({ Module.play(UTF8ToString($0), $1, $2, $3); }, sound->name, channel, volume, sep);
    return channel;
}
boolean __wrap_I_SoundIsPlaying(int channel) {
    return EM_ASM_INT({ return Module.playing($0); }, channel);
}
void __wrap_I_StopSound(int channel) {
    EM_ASM({ Module.stop($0); }, channel);
}

EMSCRIPTEN_KEEPALIVE pixel_t *start(void) {
    static char *args[] = {"doom", "-iwad", "doom.wad", "-nomusic", "-warp", "1", "1", NULL};
    singletics = true;
    doomgeneric_Create(7, args);
    return DG_ScreenBuffer;
}

EMSCRIPTEN_KEEPALIVE void tick(void) {
    clock_ms += 29;
    doomgeneric_Tick();
}

// Upstream's non-SDL quit path returns to the loop instead of exiting.
void __wrap_I_Quit(void) { exit(0); }

EMSCRIPTEN_KEEPALIVE int inMenu(void) {
    extern boolean menuactive;
    return menuactive;
}
