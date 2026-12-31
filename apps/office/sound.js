// Last Local • 76 BPM. Bass note followed by the right hand voicing.
const changes = [
  [41, 57, 60, 64, 67],
  [40, 56, 59, 62, 65],
  [33, 55, 59, 60, 64],
  [36, 55, 58, 62, 69],
  [41, 57, 60, 64, 67],
  [40, 55, 59, 62, 67],
  [38, 53, 57, 60, 64],
  [43, 53, 57, 59, 64],
  [38, 53, 57, 60, 64],
  [40, 55, 59, 62, 67],
  [41, 57, 60, 64, 69],
  [40, 55, 59, 60, 64],
  [38, 53, 57, 60, 64],
  [35, 53, 57, 62, 65],
  [40, 56, 59, 62, 65],
  [33, 55, 59, 60, 64],
];
// Swung eighths. Leave space for the answering phrases and whole bars of keys alone.
const phrases = [
  [
    [1, 76],
    [3, 79],
    [4, 81],
    [7, 76],
  ],
  [
    [0, 74],
    [3, 71],
    [6, 68],
  ],
  [
    [0, 69],
    [4, 72],
    [5, 71],
    [7, 67],
  ],
  [],
  [
    [1, 76],
    [3, 79],
    [4, 81],
    [5, 84],
  ],
  [
    [1, 83],
    [3, 79],
    [6, 76],
  ],
  [
    [0, 74],
    [3, 72],
    [5, 69],
  ],
  [
    [3, 67],
    [6, 71],
    [7, 74],
  ],
  [
    [0, 72],
    [3, 69],
    [5, 64],
  ],
  [
    [1, 67],
    [4, 71],
    [7, 74],
  ],
  [
    [0, 72],
    [2, 76],
    [3, 79],
    [6, 81],
  ],
  [],
  [
    [0, 81],
    [1, 79],
    [4, 76],
    [7, 72],
  ],
  [
    [1, 74],
    [4, 77],
  ],
  [
    [0, 76],
    [3, 74],
    [4, 71],
    [6, 68],
  ],
  [[0, 69]],
];
const beat = 60 / 76;
const { sin, exp, random } = Math;
const tau = Math.PI * 2;
const noise = () => 2 * random() - 1;

function sample(ctx, seconds, wave, channels = 1, rate = 24000) {
  const buffer = ctx.createBuffer(channels, Math.ceil(seconds * rate), rate);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      data[i] = wave(t) * Math.min(1, t * 1500, (seconds - t) * 100);
    }
  }
  return buffer;
}

function instruments(ctx) {
  const keys = sample(ctx, 4, (t) => {
    const x = tau * 261.63 * t + 0.06 * sin(tau * 4 * t);
    const tine = sin(x + 0.62 * exp(-5 * t) * sin(x * 2.01));
    return (tine + 0.2 * sin(x * 1.003)) * exp(-1.48 * t) * (1 - exp(-140 * t));
  });
  const silk = sample(ctx, 3, (t) => {
    const x = tau * 659.25 * (t + 0.00012 * (1 - exp(-60 * t)));
    const pick = 0.35 * sin(2.002 * x) + 0.24 * sin(3.005 * x) + 0.08 * noise();
    return (0.72 * sin(x) + 0.25 * sin(x * 0.996) + pick * exp(-9 * t)) * exp(-2.65 * t);
  });
  const bass = sample(ctx, 3, (t) => {
    const x = tau * 82.41 * t;
    return (sin(x) + 0.38 * sin(2 * x) + 0.18 * sin(3 * x) * exp(-4 * t)) * exp(-1.85 * t) * (1 - exp(-90 * t));
  });
  let last = 0;
  const hat = sample(ctx, 0.16, (t) => {
    const n = noise();
    const high = n - last;
    last = n;
    return high * exp(-38 * t);
  });
  const kick = sample(ctx, 0.55, (t) => sin(tau * (52 * t + 1.9 * (1 - exp(-52 * t)))) * exp(-10 * t));
  const rim = sample(ctx, 0.3, (t) => (noise() + 0.6 * sin(1240 * t) + 0.4 * sin(2540 * t)) * exp(-23 * t));
  const keycap = sample(ctx, 0.08, (t) => (noise() + sin(4600 * t) + 0.6 * sin(18200 * t)) * exp(-133 * t));
  return { keys, silk, bass, hat, kick, rim, keycap };
}

function play(bus, buffer, at, volume, semitones = 0, pan = 0) {
  const ctx = bus.context;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = 2 ** (semitones / 12);
  const gain = ctx.createGain();
  gain.gain.value = volume;
  const position = ctx.createStereoPanner();
  position.pan.value = pan;
  source.connect(gain).connect(position).connect(bus);
  source.start(at);
}

function rhythm(bus, kit, start, bar) {
  const fill = bar % 8 === 7;
  for (const step of fill ? [0, 3] : [0, 3, 5]) {
    play(bus, kit.kick, start + beat * (step / 2 + (step % 2) * 0.055), step ? 0.17 : 0.23);
  }
  for (const step of [1, 3]) play(bus, kit.rim, start + beat * step + 0.029, 0.088, noise() * 0.4, -0.1);
  for (let step = 0; step < (fill ? 5 : 8); step++) {
    const at = start + beat * (step / 2 + (step % 2) * 0.061);
    play(bus, kit.hat, at + random() * 0.013, step % 2 ? 0.023 : 0.014, noise(), 0.3);
  }
}

function score(bus, kit, start, bar) {
  const section = Math.floor(bar / 8) % 4;
  const index = (section === 2 ? 8 : 0) + (bar % 8);
  const [root, ...chord] = changes[index];
  const at = (step) => start + beat * (step / 2 + (step % 2) * 0.055);
  for (const [i, note] of chord.entries()) {
    play(bus, kit.keys, start + i * 0.017, 0.067, note - 60, (i - 2) * 0.17);
    if (i > 0) play(bus, kit.keys, at(bar % 2 ? 5 : 3) + i * 0.013, 0.035, note - 60, -0.25);
  }
  play(bus, kit.bass, start + 0.022, 0.145, root - 40);
  play(bus, kit.bass, at(5), 0.089, root - 28);
  if (bar % 32 >= 2 && bar % 32 !== 31) rhythm(bus, kit, start, bar);
  if (section === 1) return;
  for (const [step, note] of phrases[index]) {
    const time = at(step) + random() * 0.022;
    if (section === 3) play(bus, kit.keys, time, 0.08, note - 72, 0.3);
    else play(bus, kit.silk, time, 0.074, note - 76, 0.24);
  }
}

function foley(bus, kit, start, workers) {
  for (let i = 0; i < Math.min(5, workers); i++) {
    if (random() > 0.63) continue;
    const pan = noise() * 0.8;
    const pitch = noise() * 4;
    const end = start + 0.6 + random() * 1.5;
    for (let t = start + random() * 0.55; t < end; t += 0.09 + random() * 0.17) {
      const level = 0.018 + random() * 0.033;
      play(bus, kit.keycap, t, level, pitch + noise() * 2, pan);
      play(bus, kit.keycap, t + 0.05, level * 0.55, pitch + 3, pan);
    }
  }
}

function channel(output) {
  const bus = output.context.createGain();
  bus.gain.value = 0;
  bus.connect(output);
  return bus;
}

function bed(output, seconds, wave) {
  const ctx = output.context;
  const source = ctx.createBufferSource();
  source.buffer = sample(ctx, seconds, wave, 2);
  source.loop = true;
  const bus = channel(output);
  source.connect(bus);
  source.start();
  return bus;
}

function atmosphere(room) {
  let air = 0;
  const fan = bed(room, 5, (t) => {
    air += 0.025 * (noise() - air);
    return air + 0.011 * sin(120 * tau * t);
  });
  fan.gain.value = 0.14;
  let wash = 0,
    drop = 0;
  return bed(room, 11, (t) => {
    wash += 0.19 * (noise() - wash);
    drop = random() < 0.001 ? random() : drop * 0.995;
    return wash * (0.16 + 0.028 * sin(1.67 * t)) + noise() * (0.021 + drop * 0.13);
  });
}

function studio(ctx, onClose) {
  const kit = instruments(ctx);
  const room = channel(ctx.destination);
  const rain = atmosphere(room);
  const music = channel(ctx.destination);
  const tape = ctx.createBiquadFilter();
  tape.frequency.value = 4850;
  tape.connect(music);
  const reverb = ctx.createConvolver();
  reverb.buffer = sample(ctx, 1.6, (t) => noise() * exp(-4 * t), 2, ctx.sampleRate);
  const wet = channel(music);
  wet.gain.value = 0.22;
  tape.connect(reverb).connect(wet);
  let nextBar = 0,
    nextKeys = 0,
    bar = 0,
    workers = 0;
  let interval, pause;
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
    if (nextBar < now + 1.4) {
      nextBar = Math.max(now + 0.04, nextBar);
      score(tape, kit, nextBar, bar++);
      nextBar += beat * 4;
    }
    if (nextKeys < now + 0.15) {
      nextKeys = Math.max(now + 0.04, nextKeys);
      foley(room, kit, nextKeys, workers);
      nextKeys += 2.2;
    }
  }
  return (song, ambient, raining, working) => {
    workers = ambient ? working : 0;
    const now = ctx.currentTime;
    music.gain.setTargetAtTime(song, now, 0.036);
    room.gain.setTargetAtTime(ambient, now, 0.036);
    rain.gain.setTargetAtTime(Number(raining), now, 0.25);
    if (song || ambient) {
      clearTimeout(pause);
      if (ctx.state !== "running") void ctx.resume();
      if (!interval) {
        schedule();
        interval = setInterval(schedule, 250);
      }
    } else if (interval) {
      clearInterval(interval);
      interval = undefined;
      pause = setTimeout(() => ctx.suspend(), 300);
    }
  };
}

export function sound() {
  let mix;
  return (song, ambient, raining, working) => {
    if (!mix) {
      if (!(song || ambient) || !navigator.userActivation.isActive || !window.AudioContext) return;
      const ctx = new AudioContext();
      mix = studio(ctx, () => {
        mix = undefined;
      });
    }
    mix(song, ambient, raining, working);
  };
}
