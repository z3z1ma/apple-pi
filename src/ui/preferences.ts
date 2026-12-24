import { personalKey } from "./identity.ts";
// Browser presentation preferences only. Bad or stale JSON falls back without
// repairing storage on read; a later explicit preference write may replace it.
// Never use this decoder for credentials, unsent drafts or host records.
import { z } from "zod";
import { useSyncExternalStore } from "react";
import type { SpellLanguage } from "../core/spellbook.ts";
import { desktopPreferences, spellLanguageId, type DesktopPreferences } from "../core/desktop-preferences.ts";
export { layoutPreference } from "../core/desktop-preferences.ts";

export function decodePreference<T>(raw: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (raw === null) return fallback;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export const numberMap = z.record(z.string(), z.number());
export const booleanMap = z.record(z.string(), z.boolean());
export const stringList = z.array(z.string());
export const nullableNumberMap = z.record(z.string(), z.number().nullable());
export const readingPlace = z.object({ seq: z.number(), offset: z.number(), follow: z.boolean() });

const DESKTOP = "apple-pi-desktop";
let mirror: ((patch: DesktopPreferences) => Promise<void>) | undefined;
let pending: DesktopPreferences | undefined;
let writing = Promise.resolve();

function store(key: string, value: unknown, peer?: string) {
  if (key !== "apple-pi-theme") window.localStorage.setItem(personalKey(key, peer), JSON.stringify(value));
  else if (value === "system") window.localStorage.removeItem(personalKey(key, peer));
  else window.localStorage.setItem(personalKey(key, peer), String(value));
}

// The desktop webview's origin and private storage last only for this launch.
// Reloads keep the hydrated storage and resume mirroring explicit control changes.
export function connectPreferences(initial: DesktopPreferences | undefined, send: typeof mirror) {
  if (initial) {
    sessionStorage.setItem(personalKey(DESKTOP), "1");
    for (const [key, value] of Object.entries(desktopPreferences.parse(initial))) store(key, value);
  }
  if (sessionStorage.getItem(personalKey(DESKTOP))) mirror = send;
}

export function savePreference<K extends keyof DesktopPreferences>(
  key: K,
  value: DesktopPreferences[K],
  peer?: string,
) {
  store(key, value, peer);
  // The shell’s desktop mirror is for its own workspace only, never peer data.
  if (peer) return;
  const send = mirror;
  if (!send) return;
  if (!pending) {
    pending = {};
    // One ordered request for changes made together (e.g. read and seen),
    // coalescing further updates while an earlier write is in flight.
    writing = writing
      .then(() => {
        const patch = pending!;
        pending = undefined;
        return send(patch);
      })
      .catch((error: unknown) => {
        console.warn("Failed to save desktop preferences", error);
      });
  }
  pending[key] = value;
}

// Presentation-only identity: no file paths, titles or service names in desktop preferences.
export function preferenceId(source: string) {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < source.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(source.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

const SPELL_LANGUAGE = "apple-pi-spell-language";

function readSpellLanguage(): SpellLanguage {
  return decodePreference(localStorage.getItem(personalKey(SPELL_LANGUAGE)), spellLanguageId, "verbs");
}

// Other workspace panes share storage, including a draft write on each edit.
// A clear (null key) invalidates all preferences.
export function preferenceChanged(event: StorageEvent, ...keys: string[]) {
  return event.key === null || keys.some((key) => event.key === personalKey(key));
}

function subscribePreference(key: keyof DesktopPreferences) {
  return (update: () => void) => {
    const changed = (event: StorageEvent) => {
      if (preferenceChanged(event, key)) update();
    };
    window.addEventListener(key, update);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener(key, update);
      window.removeEventListener("storage", changed);
    };
  };
}

const CHAT_BACKGROUND = "apple-pi-chat-background";
const subscribeChatBackground = subscribePreference(CHAT_BACKGROUND);
const readChatBackground = () => localStorage.getItem(personalKey(CHAT_BACKGROUND)) !== "false";

export function useChatBackground() {
  return useSyncExternalStore(subscribeChatBackground, readChatBackground);
}

export function setChatBackground(enabled: boolean) {
  savePreference(CHAT_BACKGROUND, enabled);
  window.dispatchEvent(new Event(CHAT_BACKGROUND));
}

const subscribeSpellLanguage = subscribePreference(SPELL_LANGUAGE);

export function useSpellLanguage(): SpellLanguage {
  return useSyncExternalStore(subscribeSpellLanguage, readSpellLanguage);
}

export function setSpellLanguage(language: SpellLanguage) {
  savePreference(SPELL_LANGUAGE, language);
  window.dispatchEvent(new Event(SPELL_LANGUAGE));
}
