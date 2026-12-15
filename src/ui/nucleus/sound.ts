import { useLayoutEffect, useRef, useState } from "react";
import type { Lens, Scene, SceneEvent } from "./model-data.ts";

// Quiet sine plucks in a shared D major palette. Birth opens upward; return
// settles on the lower tonic. Frequent message traffic gets just one droplet.
type Note = [hz: number, offset: number, length: number, peak: number];
const phrases = {
  message: [[587.33, 0, 0.14, 0.014]],
  done: [
    [440, 0, 0.21, 0.019],
    [293.66, 0.08, 0.34, 0.025],
  ],
  birth: [
    [293.66, 0, 0.26, 0.023],
    [440, 0.065, 0.3, 0.019],
  ],
  needs: [
    [659.26, 0, 0.26, 0.024],
    [880, 0.14, 0.36, 0.02],
  ],
} satisfies Record<string, Note[]>;
const priority = ["message", "done", "birth", "needs"] as const;

function pluck(audio: AudioContext, bus: GainNode, start: number, [hz, offset, length, peak]: Note) {
  const tone = audio.createOscillator();
  const envelope = audio.createGain();
  const at = start + offset;
  tone.frequency.value = hz;
  envelope.gain.setValueAtTime(0, at);
  envelope.gain.linearRampToValueAtTime(peak, at + 0.014);
  envelope.gain.exponentialRampToValueAtTime(0.00001, at + length);
  tone.connect(envelope).connect(bus);
  tone.start(at);
  tone.stop(at + length);
}

// Consume a burst once, even if it lands during a cooldown. Never queue sound.
export function soundtrack(audio: AudioContext) {
  const seen = new Map<string, number>();
  let bus: GainNode | undefined;
  let view: string | undefined;
  let since = 0;
  let next = 0;
  function silence() {
    bus?.disconnect();
    bus = undefined;
    view = undefined;
  }
  function consume(events: SceneEvent[], now: number) {
    since = Math.max(since, now - 2000);
    for (const [id, at] of seen) if (at <= since) seen.delete(id);
    let best = -1;
    for (const { id, kind, at } of events) {
      if (!(at > since) || seen.has(id)) continue;
      seen.set(id, at);
      if (at > now) continue; // Do not replay clock-skewed entries when the client catches up.
      const cue = kind === "spawn" || kind === "fork" ? "birth" : kind;
      best = Math.max(
        best,
        priority.findIndex((name) => name === cue),
      );
    }
    return priority[best];
  }
  function update(events: SceneEvent[], scope: string, now: number) {
    if (scope !== view) {
      silence();
      view = scope;
      since = now;
      consume(events, now);
      return;
    }
    const cue = consume(events, now);
    if (!cue || audio.state !== "running" || audio.currentTime < next) return;
    if (!bus) {
      bus = audio.createGain();
      bus.connect(audio.destination);
    }
    const start = audio.currentTime + 0.005;
    for (const note of phrases[cue]) pluck(audio, bus, start, note);
    next = start + 0.55;
  }
  return { audio, update, silence };
}

export function useNucleusSound(scene: Scene, lens: Lens, replay: boolean) {
  const [enabled, setEnabled] = useState(false);
  const current = useRef<ReturnType<typeof soundtrack> | null>(null);
  function close() {
    const track = current.current;
    current.current = null;
    track?.silence();
    void track?.audio.close().catch(() => {});
  }
  function disable() {
    close();
    setEnabled(false);
  }
  function toggle() {
    if (current.current) return disable();
    try {
      const audio = new AudioContext();
      current.current = soundtrack(audio);
      setEnabled(true);
      void audio.resume().catch(() => {
        if (current.current?.audio === audio) disable();
      });
    } catch {
      disable();
    }
  }
  useLayoutEffect(() => {
    const hide = () => current.current?.silence();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      close();
    };
  }, []);
  useLayoutEffect(() => {
    const track = current.current;
    if (!track) return;
    if (replay || document.hidden) return track.silence();
    try {
      track.update(scene.events, `${lens}:${scene.focus.id}`, Date.now());
    } catch {
      disable();
    }
  }, [enabled, scene, lens, replay]);
  return { enabled, toggle, available: typeof AudioContext === "function" };
}
