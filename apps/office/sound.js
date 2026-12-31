import { ocean } from "./dive-sound.js";
import { coffee } from "./coffee-sound.js";
import { locate } from "./places.js";
import { campus } from "./sound-scene.js";
import { player, silent } from "./sound-player.js";

function channel(ctx) {
  const bus = ctx.createGain();
  bus.gain.value = 0;
  bus.connect(ctx.destination);
  return bus;
}

function studio(ctx, onClose) {
  const room = channel(ctx);
  const music = channel(ctx);
  const land = ctx.createGain();
  land.connect(room);
  const counter = coffee(land);
  let dive, sea;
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
    song?.schedule();
    // The walking controller can stop ticking when the view is hidden.
    if (!sea && state.ambient && now - updated < 0.5) world.tick(now, state);
  }

  function leave(next, diving) {
    if (state?.ambient && !sea && (!next.ambient || diving)) {
      counter.stop();
      world.mute();
    }
    if (sea && (!next.ambient || !diving)) {
      sea.stop();
      sea = undefined;
    }
  }

  function surroundings(now, next) {
    const diving = next.activity === "dive";
    leave(next, diving);
    if (!next.ambient) return;
    land.gain.setTargetAtTime(diving ? 0 : 1, now, 0.036);
    if (diving) {
      dive ??= ocean(room);
      sea ??= dive();
      sea.mix(now, next);
    } else {
      world ??= campus(land);
      world.ambience(now, next);
    }
  }

  function mix(next) {
    surroundings(ctx.currentTime, next);
    state = next;
    updated = ctx.currentTime;
    music.gain.setTargetAtTime(state.music, updated, 0.036);
    room.gain.setTargetAtTime(state.ambient, updated, 0.036);
    if (state.music) song ??= player(music);
    song?.mix(state);
    run(state.music || state.ambient);
  }

  // pagehide may close the device before a pending transition settles.
  function transitionError(error) {
    if (ctx.state !== "closed") throw error;
  }

  function run(enabled) {
    if (enabled) {
      clearTimeout(pause);
      if (ctx.state !== "running" && (!interval || navigator.userActivation.isActive))
        void ctx.resume().catch(transitionError);
      if (!interval) {
        schedule();
        interval = setInterval(schedule, 125);
      }
    } else if (interval) {
      clearInterval(interval);
      interval = undefined;
      pause = setTimeout(() => ctx.suspend().catch(transitionError), 300);
    }
  }
  return {
    mix,
    transport: () => song?.transport() ?? silent(state.track),
    seek: (progress) => song?.seek(progress) ?? false,
    play(id, pose) {
      if (!state.ambient || sea) return;
      if (counter.play(id)) return;
      if (!pose) return world.play(id, state);
      // Foot contacts run between ambient updates. Use the position at
      // impact, especially for a sprint across a material boundary.
      const zone = locate(pose).id;
      world.play(id, { ...state, ...pose, zone, indoors: zone !== "garden" });
    },
  };
}

export function sound() {
  let audio, track;
  return {
    transport: () => audio?.transport() ?? silent(track),
    seek: (progress) => audio?.seek(progress) ?? false,
    mix(state) {
      track = state.track;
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
