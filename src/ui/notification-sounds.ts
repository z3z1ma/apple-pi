import { personalKey } from "./identity.ts";
// Presentation notification preferences and short synthesized chimes. Audio is
// unlocked on a user gesture; an event arriving before unlock is never queued.
import { useEffect, useState } from "react";
import { z } from "zod";
import { soundId } from "../core/desktop-preferences.ts";
import { decodePreference, preferenceChanged, savePreference } from "./preferences.ts";

export type SoundId = z.infer<typeof soundId>;
export const SOUND_OPTIONS: readonly { id: SoundId; label: string }[] = [
  { id: "chime", label: "Gentle chime" },
  { id: "bubble", label: "Bubble pop" },
  { id: "arcade", label: "Arcade coin" },
  { id: "sparkle", label: "Stardust" },
];
const schema = z.object({ muted: z.boolean().catch(false), sound: soundId.catch("chime") });
export type NotificationSoundPreferences = z.infer<typeof schema>;
const KEY = "apple-pi-notification-sound";
const defaults: NotificationSoundPreferences = { muted: false, sound: "chime" };
let fallback: NotificationSoundPreferences | undefined;

function getSoundPreferences(): NotificationSoundPreferences {
  if (fallback) return fallback;
  try {
    return decodePreference(window.localStorage.getItem(personalKey(KEY)), schema, defaults);
  } catch {
    return defaults;
  }
}

export function setSoundPreferences(partial: Partial<NotificationSoundPreferences>) {
  const value = schema.parse({ ...getSoundPreferences(), ...partial });
  try {
    savePreference(KEY, value);
    fallback = undefined;
  } catch {
    // Preferences still work in memory when browser storage is unavailable.
    fallback = value;
  }
  if (partial.muted === false) void unlock();
  window.dispatchEvent(new Event(KEY));
}

export function useSoundPreferences() {
  const [value, setValue] = useState(getSoundPreferences);
  useEffect(() => {
    const update = () => setValue(getSoundPreferences());
    const changed = (event: StorageEvent) => {
      if (preferenceChanged(event, KEY)) update();
    };
    window.addEventListener(KEY, update);
    window.addEventListener("storage", changed);
    update();
    return () => {
      window.removeEventListener(KEY, update);
      window.removeEventListener("storage", changed);
    };
  }, []);
  return value;
}

// [from Hz, to Hz, offset seconds, duration seconds, waveform, amplitude].
type Note = readonly [number, number, number, number, OscillatorType, number];
const melodies: Record<SoundId, readonly Note[]> = {
  chime: [
    [523.25, 523.25, 0, 0.27, "sine", 0.12],
    [783.99, 783.99, 0.12, 0.36, "sine", 0.1],
  ],
  bubble: [
    [280, 660, 0, 0.13, "sine", 0.12],
    [440, 1046, 0.12, 0.15, "sine", 0.12],
  ],
  arcade: [
    [987.77, 987.77, 0, 0.08, "triangle", 0.09],
    [1318.51, 1318.51, 0.08, 0.09, "triangle", 0.09],
    [1975.53, 1975.53, 0.17, 0.17, "triangle", 0.07],
  ],
  sparkle: [
    [659.25, 659.25, 0, 0.2, "sine", 0.08],
    [1046.5, 1046.5, 0.09, 0.25, "sine", 0.08],
    [1318.51, 1318.51, 0.18, 0.32, "sine", 0.07],
    [1567.98, 1567.98, 0.25, 0.32, "sine", 0.04],
  ],
};
let context: AudioContext | undefined;
let endOfChime = 0;
const voices = new Set<OscillatorNode>();
function audioContext() {
  if (!context || context.state === "closed") {
    context = new AudioContext();
    endOfChime = 0;
    voices.clear();
  }
  return context;
}

async function unlock(): Promise<boolean> {
  try {
    const audio = audioContext();
    if (audio.state !== "running") await audio.resume();
    return audio.state === "running";
  } catch {
    return false; // Unsupported browser or blocked autoplay.
  }
}

// A cold AudioContext can block the first click or keystroke for over 100ms.
// Chromium accepts sticky activation: wait for a real alert before opening
// the device. Keep synchronous unlock on engines that require the gesture.
let onDemand = false;
export function installSoundUnlock(): () => void {
  const gesture = (event: Event) => {
    if (!event.isTrusted || context?.state === "running") return;
    if (!context && navigator.userActivation?.hasBeenActive && navigator.userAgent.includes("Chrome/")) {
      onDemand = true;
      return;
    }
    if (!getSoundPreferences().muted) void unlock();
  };
  // Keep listening: mobile audio sessions can be suspended again after backgrounding.
  window.addEventListener("click", gesture, true);
  window.addEventListener("keydown", gesture, true);
  return () => {
    onDemand = false;
    window.removeEventListener("click", gesture, true);
    window.removeEventListener("keydown", gesture, true);
  };
}

function playNote(audio: AudioContext, start: number, [from, to, offset, length, type, volume]: Note) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const at = start + offset;
  const end = at + length;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(from, at);
  oscillator.frequency.exponentialRampToValueAtTime(to, end);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(volume, at + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  oscillator.connect(gain).connect(audio.destination);
  voices.add(oscillator);
  oscillator.onended = () => {
    voices.delete(oscillator);
    oscillator.disconnect();
    gain.disconnect();
  };
  oscillator.start(at);
  oscillator.stop(end);
}

function play(sound: SoundId, preview: boolean): boolean {
  try {
    const audio = onDemand ? audioContext() : context;
    if (!audio || audio.state !== "running") return false;
    // Coalesce bursts so multiple simultaneous notices cannot produce loud stacks.
    if (!preview && audio.currentTime < endOfChime) return false;
    if (preview) for (const voice of voices) voice.stop();
    const start = audio.currentTime + 0.01;
    for (const note of melodies[sound]) playNote(audio, start, note);
    endOfChime = start + Math.max(...melodies[sound].map((note) => note[2] + note[3]));
    return true;
  } catch {
    return false;
  }
}

export function playNotificationSound(): Promise<boolean> {
  const { muted, sound } = getSoundPreferences();
  return Promise.resolve(!muted && play(sound, false));
}

// Explicit preview is a user gesture and is available even while event sounds are muted.
export async function previewNotificationSound(sound = getSoundPreferences().sound): Promise<boolean> {
  return (await unlock()) && play(sound, true);
}
