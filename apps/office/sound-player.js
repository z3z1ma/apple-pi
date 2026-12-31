import { arrange, trackFor } from "./sound-score.js";
import { instruments } from "./sound-instruments.js";
import { play, noise, sample } from "./sound-sample.js";
import { source } from "./sound-spatial.js";
import { absolute, place } from "./places.js";

// The meters tap the actual stereo signal before volume and room position.
function meter(ctx, split, channel) {
  const tap = ctx.createAnalyser();
  tap.fftSize = 1024;
  const samples = new Float32Array(tap.fftSize);
  split.connect(tap, channel);
  let last = ctx.currentTime,
    needle = 0;
  return () => {
    const now = ctx.currentTime;
    const dt = now - last;
    if (dt < 1 / 90) return needle;
    last = now;
    tap.getFloatTimeDomainData(samples);
    let power = 0;
    for (const x of samples) power += x * x;
    const target = Math.min(1, Math.max(0, (10 * Math.log10(power / samples.length) + 50) / 37));
    needle += (target - needle) * (1 - Math.exp(-dt / (target > needle ? 0.045 : 0.14)));
    return needle;
  };
}

// In the café, hear some of each channel from its actual cabinet. Keep
// the rest in clean stereo: the radio can go with you when you leave.
function cabinet(ctx, split, output, index, x) {
  const point = absolute(place("cafe"), x, -2.5);
  const level = ctx.createGain(),
    pan = ctx.createStereoPanner();
  level.gain.value = 0;
  split.connect(level, index).connect(pan).connect(output);
  return (state, send) => {
    const origin = source(state, point.x, point.z, 9);
    level.gain.setTargetAtTime(send * (0.42 + 0.35 * origin.gain), ctx.currentTime, 0.11);
    pan.pan.setTargetAtTime(origin.pan, ctx.currentTime, 0.072);
  };
}

function hiFi(output) {
  const ctx = output.context;
  const tape = ctx.createBiquadFilter();
  const dry = ctx.createGain();
  tape.connect(dry).connect(output);
  const split = ctx.createChannelSplitter(2);
  tape.connect(split);
  const left = cabinet(ctx, split, output, 0, 5.485),
    right = cabinet(ctx, split, output, 1, 7.315);
  const meters = [meter(ctx, split, 0), meter(ctx, split, 1)];
  const room = ctx.createConvolver();
  room.buffer = sample(ctx, 1.6, (t) => noise() * Math.exp(-4 * t), 2, ctx.sampleRate);
  const wet = ctx.createGain();
  wet.gain.value = 0.22;
  tape.connect(room).connect(wet).connect(output);
  return {
    tape,
    levels: () => meters.map((read) => read()),
    mix(state) {
      const here = state.zone === "cafe";
      const send = here ? 0.47 : 0;
      left(state, send);
      right(state, send);
      dry.gain.setTargetAtTime(1 - send, ctx.currentTime, 0.11);
      wet.gain.setTargetAtTime(here ? 0.48 : 0.22, ctx.currentTime, 0.2);
      tape.frequency.setTargetAtTime((here ? 6550 : 4850) - 1800 * state.night, ctx.currentTime, 0.4);
    },
  };
}

function status(track, elapsed, playing, levels = [0, 0]) {
  const { id, duration, beat } = track;
  return { id, duration, elapsed, progress: elapsed / duration, beat: elapsed / beat, playing, levels };
}
export const silent = (id) => status(trackFor(id), 0, false);

// One placement of the stylus owns every note it schedules. On a lift
// fade together and cancel even the strikes that haven't sounded yet.
function placement(tape, track, kit, offset) {
  const ctx = tape.context,
    gate = ctx.createGain();
  gate.gain.value = 0;
  gate.connect(tape);
  const voices = new Set();
  const start = ctx.currentTime + 0.023;
  const origin = start - offset;
  // On a seek the very first sample can be the crest of a bass wave.
  // Fade *from* the audible start, not while waiting for the buffer.
  gate.gain.setTargetAtTime(1, start, 0.003);
  let next = 0;
  function schedule(state) {
    const now = ctx.currentTime;
    // Seek into the decay of an already ringing chord. The previous
    // bar can contribute a tail; never replay a backlog after a stall.
    next = Math.max(next, Math.floor((now - origin) / track.measure) - 1);
    // A background tab can batch timers at one second intervals. Keep
    // the next downbeat on the audio thread before that gap opens.
    while (origin + next * track.measure < now + 1.25) {
      const at = origin + next * track.measure;
      const strike = (buffer, time, volume, pitch, pan) => {
        const voice = play(gate, buffer, at + time, volume, pitch, pan, Math.max(start, now));
        if (!voice) return;
        voices.add(voice);
        voice.onended = () => voices.delete(voice);
      };
      arrange(track, strike, kit, next++, state);
    }
  }
  return {
    schedule,
    elapsed: () => (Math.max(start, ctx.currentTime) - origin) % track.duration,
    lift() {
      const now = ctx.currentTime;
      gate.gain.cancelScheduledValues(now);
      gate.gain.setTargetAtTime(0, now, 0.006);
      for (const voice of voices) voice.stop(now + 0.04);
    },
  };
}

export function player(output) {
  const amp = hiFi(output);
  const kitFor = instruments(output.context);
  let state,
    take,
    track = trackFor(),
    offset = 0;
  function cue(seconds) {
    take?.lift();
    offset = seconds;
    take = state.music ? placement(amp.tape, track, kitFor(track.id), offset) : null;
    take?.schedule(state);
  }
  return {
    mix(next) {
      state = next;
      const side = trackFor(state.track);
      if (track !== side) {
        track = side;
        cue(0);
      } else if (!!take !== !!state.music) cue(take?.elapsed() ?? offset);
      if (take) amp.mix(state);
    },
    schedule: () => take?.schedule(state),
    transport() {
      const playing = !!take && output.context.state === "running";
      return status(track, take?.elapsed() ?? offset, playing, playing ? amp.levels() : undefined);
    },
    seek(progress) {
      if (!take || !Number.isFinite(progress) || progress < 0 || progress > 1) return false;
      cue((progress % 1) * track.duration);
      return true;
    },
  };
}
