import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getSoundPreferences,
  installSoundUnlock,
  playNotificationSound,
  previewNotificationSound,
  setSoundPreferences,
  SOUND_OPTIONS,
} from "../src/ui/notification-sounds.ts";

const KEY = "apple-pi-notification-sound";

// Exercise browser boundaries without requiring a real audio output device.
test("notification preferences, gesture unlock, mute, selection and preview", async () => {
  const storage = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  });
  const frequency: number[] = [];
  let currentTime = 10;
  const param = {
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  };
  class FakeAudioContext {
    state = "suspended";
    get currentTime() {
      return currentTime;
    }
    destination = {};
    async resume() {
      this.state = "running";
    }
    createGain() {
      return { gain: param, connect() {}, disconnect() {} };
    }
    createOscillator() {
      return {
        frequency: { ...param, setValueAtTime: (hz: number) => frequency.push(hz) },
        connect: (gain: unknown) => gain,
        disconnect() {},
        start() {},
        stop() {},
      };
    }
  }
  assert.equal(await previewNotificationSound(), false, "unsupported audio is harmless");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: FakeAudioContext });
  try {
    assert.deepEqual(getSoundPreferences(), { muted: false, sound: "chime" });
    storage.set(KEY, '{"sound":"bogus"}');
    assert.deepEqual(getSoundPreferences(), { muted: false, sound: "chime" });
    assert.equal(storage.get(KEY), '{"sound":"bogus"}', "invalid storage is not rewritten on read");
    storage.set(KEY, '{"muted":true,"sound":"removed-sound"}');
    assert.deepEqual(getSoundPreferences(), { muted: true, sound: "chime" }, "unknown sound does not undo mute");
    storage.delete(KEY);
    let changed = 0;
    browser.addEventListener(KEY, () => changed++);
    setSoundPreferences({ sound: "bubble" });
    assert.deepEqual(JSON.parse(storage.get(KEY)!), { sound: "bubble", muted: false });
    assert.equal(await playNotificationSound(), false, "no playback before a gesture");
    const cleanup = installSoundUnlock();
    browser.dispatchEvent(new Event("click"));
    assert.equal(await playNotificationSound(), true);
    assert.deepEqual(frequency, [280, 440]);
    assert.equal(await playNotificationSound(), false, "bursts cannot stack sounds");
    setSoundPreferences({ muted: true });
    currentTime += 1;
    assert.equal(await playNotificationSound(), false);
    assert.deepEqual(getSoundPreferences(), { muted: true, sound: "bubble" });
    assert.equal(changed, 2);
    const firstNotes = new Set<number>();
    for (const { id } of SOUND_OPTIONS) {
      const start = frequency.length;
      assert.equal(await previewNotificationSound(id), true, "preview works while muted");
      firstNotes.add(frequency[start]!);
    }
    assert.equal(firstNotes.size, SOUND_OPTIONS.length, "each option has its own tune");
    assert.deepEqual(getSoundPreferences(), { muted: true, sound: "bubble" }, "preview is not a preference write");
    cleanup();
  } finally {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "AudioContext");
  }
});
