import { locate } from "./places.js";
import { campus } from "./sound-scene.js";
import { record } from "./sound-score.js";

function channel(ctx) {
  const bus = ctx.createGain();
  bus.gain.value = 0;
  bus.connect(ctx.destination);
  return bus;
}

function studio(ctx, onClose) {
  const room = channel(ctx);
  const music = channel(ctx);
  let state, world, song, interval, pause, updated;
  window.addEventListener(
    "pagehide",
    () => {
      clearInterval(interval);
      clearTimeout(pause);
      void ctx.close();
      onClose();
    },
    { once: true },
  );

  function schedule() {
    const now = ctx.currentTime;
    if (state.music) song(now, state);
    // The walking controller can stop ticking when the view is hidden.
    if (state.ambient && now - updated < 0.5) world.tick(now, state);
  }

  function mix(next) {
    state = next;
    updated = ctx.currentTime;
    music.gain.setTargetAtTime(state.music, updated, 0.036);
    room.gain.setTargetAtTime(state.ambient, updated, 0.036);
    if (state.music) song ??= record(music);
    if (state.ambient) {
      world ??= campus(room);
      world.ambience(updated, state);
    }
    transport(state.music || state.ambient);
  }

  function transport(enabled) {
    if (enabled) {
      clearTimeout(pause);
      if (ctx.state !== "running" && navigator.userActivation.isActive) void ctx.resume();
      if (!interval) {
        schedule();
        interval = setInterval(schedule, 125);
      }
    } else if (interval) {
      clearInterval(interval);
      interval = undefined;
      pause = setTimeout(() => ctx.suspend(), 300);
    }
  }
  return {
    mix,
    play(id, pose) {
      if (!state.ambient) return;
      if (!pose) return world.play(id, state);
      // Foot contacts run between ambient updates. Use the position at
      // impact, especially for a sprint across a material boundary.
      const zone = locate(pose).id;
      world.play(id, { ...state, ...pose, zone, indoors: zone !== "garden" });
    },
  };
}

export function sound() {
  let audio;
  return {
    mix(state) {
      if (!audio) {
        if (!(state.music || state.ambient) || !navigator.userActivation.isActive || !window.AudioContext) return;
        audio = studio(new AudioContext(), () => {
          audio = undefined;
        });
      }
      audio.mix(state);
    },
    play(id, pose) {
      audio?.play(id, pose);
    },
  };
}
