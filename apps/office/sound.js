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
  const counter = coffee(room);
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
    if (state.ambient && now - updated < 0.5) world.tick(now, state);
  }

  function mix(next) {
    if (state?.ambient && !next.ambient) {
      counter.stop();
      world.mute();
    }
    state = next;
    updated = ctx.currentTime;
    music.gain.setTargetAtTime(state.music, updated, 0.036);
    room.gain.setTargetAtTime(state.ambient, updated, 0.036);
    if (state.music) song ??= player(music);
    song?.mix(state);
    if (state.ambient) {
      world ??= campus(room);
      world.ambience(updated, state);
    }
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
      if (!state.ambient) return;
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
