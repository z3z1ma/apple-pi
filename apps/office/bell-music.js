import { defaultSong, pitches, validateSong } from "./bell-score.js";
import { instruments, orchestra } from "./bell-voices.js";

export { defaultSong, pitches, validateSong };

function snapshot(song) {
  const score = validateSong(song);
  for (const part of score.tracks) {
    part.notes.forEach(Object.freeze);
    Object.freeze(part.notes);
    Object.freeze(part);
  }
  Object.freeze(score.tracks);
  return Object.freeze(score);
}

// Reconcile a moving window on the audio clock. A note is identified by
// its absolute attack, part and key: editing a neighbour doesn't re-bow
// a held string. After a stall or seek, join sustains at their real age.
function scheduler(ctx, desk) {
  let scheduled = new Map();
  function schedule(song, anchor, offset) {
    const unit = 30 / song.bpm;
    const now = ctx.currentTime;
    const earliest = Math.max(anchor, now);
    const position = offset + (earliest - anchor) / unit;
    const base = Math.floor(position / song.steps) * song.steps;
    const next = new Map();
    function queue(id, step, pitch, length) {
      const start = anchor + (step - offset) * unit;
      // Compute both boundaries from the same origin. On a seek the
      // previous note must end exactly where its successor begins.
      const end = anchor + (step + length - offset) * unit;
      if (start > now + 0.38 || end <= earliest) return;
      const key = `${step}/${id}/${pitch}`;
      const old = scheduled.get(key);
      if (old?.end > now && (old.start === start || (old.start <= now && start <= now))) {
        old.hold(end);
        scheduled.delete(key);
        next.set(key, old);
      } else next.set(key, desk.note(id, pitch, start, end, earliest));
    }
    for (const { id, mute, volume, notes } of song.tracks) {
      if (mute || !volume) continue;
      for (const { step, pitch, length } of notes) {
        queue(id, base + step, pitch, length);
        queue(id, base + song.steps + step, pitch, length);
      }
    }
    for (const voice of scheduled.values()) {
      if (voice.end > now) desk.cut(voice);
    }
    scheduled = next;
  }
  return { schedule, clear: () => scheduled.clear() };
}

export function music({ notice } = {}) {
  let song = snapshot(defaultSong());
  let ctx, kit, desk, queue, timer, idle;
  let previewEnd = 0,
    offset = 0,
    anchor = 0,
    destroyed = false;
  const position = () => (timer ? offset + (Math.max(0, ctx.currentTime - anchor) * song.bpm) / 30 : offset);
  const step = () => position() % song.steps;
  const schedule = () => queue.schedule(song, anchor, offset);

  function silence() {
    previewEnd = 0;
    queue?.clear();
    desk?.silence();
  }
  // Let both echoes and the room empty. Idling the device must not
  // rewind a paused score or cut an earlier, longer preview short.
  function sleep() {
    clearTimeout(idle);
    if (ctx && ctx.state !== "closed")
      void ctx.suspend().catch((error) => {
        if (!destroyed) throw error;
      });
  }
  function rest() {
    if (timer || !desk) return;
    clearTimeout(idle);
    idle = setTimeout(sleep, (Math.max(0, previewEnd - ctx.currentTime) + 2.7) * 1000);
  }
  function pause() {
    offset = step();
    clearInterval(timer);
    timer = undefined;
    silence();
    rest();
  }
  function stop() {
    pause();
    offset = 0;
  }
  function suspend() {
    stop();
    desk?.disconnect();
    desk = queue = undefined;
    sleep();
  }
  function unavailable() {
    if (destroyed) return;
    suspend();
    notice?.("Audio unavailable. Check sound permissions and try again.");
  }
  function wake() {
    if (destroyed || document.hidden) return false;
    try {
      if (!desk) {
        if (navigator.userActivation?.isActive === false) return false;
        ctx ??= new AudioContext();
        kit ??= instruments(ctx);
        desk = orchestra(ctx, song, kit);
        queue = scheduler(ctx, desk);
      }
      void ctx.resume().catch(unavailable);
      clearTimeout(idle);
      return true;
    } catch {
      unavailable();
      return false;
    }
  }
  function seek(target) {
    if (!Number.isFinite(target)) return;
    offset = Math.max(0, target) % song.steps;
    silence();
    if (timer) {
      anchor = ctx.currentTime + 0.025;
      schedule();
    }
  }
  function play() {
    if (!wake() || timer) return;
    anchor = ctx.currentTime + 0.025;
    timer = setInterval(schedule, 70);
    schedule();
  }
  function note(id, pitch, length = 1) {
    const part = song.tracks.find((track) => track.id === id);
    if (!part || part.mute || !part.volume || !pitches.includes(pitch)) return;
    if (!Number.isFinite(length) || length <= 0 || !wake()) return;
    const span = (Math.min(length, song.steps) * 30) / song.bpm;
    const start = ctx.currentTime + 0.012;
    desk.note(id, pitch, start, start + span, start);
    previewEnd = Math.max(previewEnd, start + span);
    rest();
  }
  function set(next) {
    const updated = snapshot(next);
    if (timer && updated.bpm !== song.bpm) {
      offset = position();
      anchor = Math.max(ctx.currentTime, anchor);
    }
    song = updated;
    desk?.mix(song);
    if (timer) schedule();
  }
  function frame() {
    const running = ctx?.state === "running";
    const view = { playing: !!timer && running, step: step(), level: 0, bell: 0, strings: 0, flute: 0, notes: [] };
    if (running) desk?.animate(view);
    return view;
  }
  function visibility() {
    if (document.hidden) suspend();
  }
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("pagehide", suspend);
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("pagehide", suspend);
    suspend();
    kit = undefined;
    void ctx?.close();
  }
  return { song: () => song, set, play, pause, stop, seek, note, frame, suspend, destroy };
}
