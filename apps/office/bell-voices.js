import { sample, noise, tau } from "./sound-sample.js";

const { sin, exp } = Math;
// The first second includes the mallet/bow/breath. Every sustained
// partial and modulation then closes on a two second seam at A440.
function bell(t) {
  const x = tau * 440 * t;
  const rim = sin(x) + 0.29 * sin(x + tau * 1.5 * t) + 0.23 * sin(0.5 * x);
  const lip = 0.33 * sin(3 * x + tau * t) + 0.24 * sin(2.71 * x) * exp(-7 * t);
  const strike = (0.18 * sin(5.43 * x) + 0.1 * noise()) * exp(-36 * t);
  return (rim * (0.23 + 0.77 * exp(-2.9 * t)) + lip * exp(-5 * t) + strike) * (1 - exp(-700 * t));
}

function bow(x) {
  return sin(x) + 0.49 * sin(2 * x) + 0.28 * sin(3 * x) + 0.18 * sin(4 * x) + 0.12 * sin(6 * x);
}

function strings(t) {
  const x = tau * t;
  const vibrato = 0.34 * sin(4 * x);
  const left = bow(439 * x + vibrato);
  const right = bow(441.5 * x + 0.23 * sin(4.5 * x));
  const low = bow(220 * x + 0.11 * sin(3 * x));
  return (0.47 * left + 0.46 * right + 0.72 * low + 0.032 * noise()) * (1 - exp(-12 * t));
}

function reed() {
  let air = 0;
  return (t) => {
    air += 0.58 * (noise() - air);
    const x = tau * t;
    const lip = 440 * x + 0.33 * sin(4.5 * x) * (1 - exp(-6 * t)) + 0.82 * exp(-40 * t);
    const body = sin(lip) + 0.26 * sin(2 * lip) + 0.1 * sin(3 * lip);
    const breath = air * (0.074 + 0.42 * exp(-48 * t));
    return body * (1 - exp(-37 * t)) * (0.94 + 0.06 * sin(4.5 * x)) + breath;
  };
}

// Only the four immutable buffers survive a visit. Reconnect with
// fresh delay lines and no ringing notes when the player comes back.
export function instruments(ctx) {
  return {
    bell: sample(ctx, 3.02, bell),
    strings: sample(ctx, 3.02, strings),
    flute: sample(ctx, 3.02, reed()),
    impulse: sample(ctx, 1.96, (t) => noise() * (1 - exp(-72 * t)) * exp(-3.15 * t), 2, ctx.sampleRate),
  };
}

// Two stone walls reflect the strike a dotted eighth apart. Unlike
// feedback, these taps have a bounded tail even at full send.
function reflections(input, output, impulse) {
  const ctx = input.context;
  const echo = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.frequency.value = 3050;
  input.connect(filter).connect(echo);
  const delays = [-0.6, 0.6].map((pan, i) => {
    const delay = ctx.createDelay(2);
    const position = ctx.createStereoPanner();
    position.pan.value = pan;
    const tap = ctx.createGain();
    tap.gain.value = i ? 0.31 : 0.62;
    echo.connect(delay).connect(position).connect(tap).connect(output);
    return delay;
  });
  const room = ctx.createConvolver();
  room.buffer = impulse;
  const space = ctx.createGain();
  input.connect(space).connect(room).connect(output);
  return ({ bpm, echo: repeats, space: size }, set) => {
    set(echo.gain, repeats);
    set(space.gain, size * 1.75);
    delays.forEach((delay, i) => set(delay.delayTime, (45 * (i + 1)) / bpm, 0.042));
  };
}

function rack(ctx, kit) {
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 8;
  limiter.ratio.value = 10;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.16;
  // Leave headroom for the sea and the compressor’s automatic makeup.
  const output = ctx.createGain();
  output.gain.value = 0.54;
  limiter.connect(output).connect(ctx.destination);
  const input = ctx.createGain();
  input.connect(limiter);
  const effects = reflections(input, limiter, kit.impulse);
  const voices = {
    bell: { buffer: kit.bell, gain: 0.19, release: 0.15, pan: 0 },
    strings: { buffer: kit.strings, gain: 0.095, release: 0.093, pan: -0.23 },
    flute: { buffer: kit.flute, gain: 0.126, release: 0.047, pan: 0.25 },
  };
  for (const voice of Object.values(voices)) {
    voice.bus = ctx.createGain();
    voice.bus.connect(input);
  }
  function mix(score, first = false) {
    function set(param, value, glide = 0.012) {
      if (first) param.value = value;
      else param.setTargetAtTime(value, ctx.currentTime, glide);
    }
    effects(score, set);
    for (const { id, mute, volume } of score.tracks) {
      const voice = voices[id];
      voice.level = mute ? 0 : volume;
      set(voice.bus.gain, voice.level, 0.008);
    }
  }
  return { voices, mix, disconnect: () => output.disconnect() };
}

function strike(instrument, pitch, start, earliest) {
  const { buffer, bus, gain, pan, release } = instrument;
  const ctx = bus.context;
  const source = ctx.createBufferSource();
  const rate = 2 ** ((pitch - 69) / 12);
  source.buffer = buffer;
  source.playbackRate.value = rate;
  source.loop = true;
  source.loopStart = 1;
  source.loopEnd = 3;
  const position = ctx.createStereoPanner();
  position.pan.value = pan + (pitch - 72) / 38;
  const amp = ctx.createGain();
  source.connect(amp).connect(position).connect(bus);
  const at = Math.max(earliest, start);
  const offset = (at - start) * rate;
  amp.gain.value = 0;
  amp.gain.setTargetAtTime(gain, at, offset > 0 ? 0.008 : 0.001);
  source.start(at, offset < 3 ? offset : 1 + ((offset - 1) % 2));
  return {
    source,
    start,
    release,
    at,
    hold(end) {
      if (this.end === end) return;
      if (this.end !== undefined) amp.gain.cancelScheduledValues(this.end);
      this.end = end;
      amp.gain.setTargetAtTime(0, end, release);
      source.stop(end + release * 7);
    },
    cut(now) {
      amp.gain.cancelScheduledValues(now);
      amp.gain.setTargetAtTime(0, now, 0.005);
      source.stop(now + 0.03);
    },
  };
}

export function orchestra(ctx, song, kit) {
  const desk = rack(ctx, kit);
  desk.mix(song, true);
  const active = new Set();
  function note(id, pitch, start, end, earliest) {
    const voice = strike(desk.voices[id], pitch, start, earliest);
    voice.id = id;
    voice.pitch = pitch;
    voice.hold(end);
    active.add(voice);
    voice.source.onended = () => active.delete(voice);
    return voice;
  }
  function cut(voice) {
    if (active.delete(voice)) voice.cut(ctx.currentTime);
  }
  function animate(frame) {
    const now = ctx.currentTime;
    for (const { id, pitch, start, at, end, release } of active) {
      if (now < at) continue;
      const age = now - start;
      const tail = exp(-Math.max(0, now - end) / release);
      const shape = id === "bell" ? 0.23 + 0.77 * exp(-3 * age) : 0.64 + 0.36 * exp(-4 * age);
      const level = desk.voices[id].level * shape * tail;
      if (level < 0.006) continue;
      frame[id] = Math.max(frame[id], level);
      frame.level = Math.max(frame.level, level);
      frame.notes.push({ id, pitch, age, level });
    }
  }
  return { ...desk, note, cut, animate, silence: () => active.forEach(cut) };
}
