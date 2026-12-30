// The Sunward Sea · 6/8, dotted quarter = 80. Each row is a bar:
// bass (including inversions), close upper voicing, then melody in eighths.
// A dash continues the note; a dot leaves air for the answering instrument.
const horizon = [
  [43, [55, 62, 66, 71], "74 - 73 71 - 69"],
  [43, [57, 61, 64, 69], "76 - - - . 73"],
  [42, [57, 61, 64, 69], "69 - 71 73 - 69"],
  [35, [54, 62, 69, 73], "66 - - - . ."],
  [40, [55, 62, 66, 71], ". 66 67 71 - 74"],
  [42, [57, 62, 66, 69], "73 - 74 69 - -"],
  [43, [55, 62, 66, 71], "67 - 69 71 - 66"],
  [45, [57, 62, 64, 69], "64 - - . 69 73"],
];
const flight = [
  [38, [54, 61, 64, 69], "74 - - 78 - 76"],
  [37, [57, 61, 64, 69], "73 - 69 76 - -"],
  [35, [54, 62, 69, 73], "74 - - . 73 71"],
  [45, [54, 61, 64, 69], "69 - - - 66 69"],
  [43, [55, 62, 66, 71], "71 - 74 78 - 81"],
  [42, [57, 62, 66, 69], "81 - 78 76 - 74"],
  [40, [55, 62, 66, 71], "71 - - 74 - 71"],
  [45, [57, 61, 64, 69], "73 - - - . ."],
];
const shadow = [
  [35, [54, 62, 66, 73], "66 - - 62 - 61"],
  [43, [55, 62, 66, 71], "62 - - . 66 67"],
  [42, [57, 62, 66, 69], "69 - 73 74 - 69"],
  [45, [57, 61, 64, 69], "64 - - - . ."],
  [36, [55, 60, 64, 71], "67 - - 71 - 74"],
  [35, [55, 62, 67, 71], "74 - 71 67 - -"],
  [33, [52, 59, 62, 69], "66 - 67 69 - 74"],
  [33, [52, 57, 61, 67], "73 - - . 69 76"],
];
const returnHome = [
  [40, [55, 62, 66, 71], "79 - - 78 - 74"],
  [42, [57, 61, 64, 69], "76 - - . 73 69"],
  [43, [55, 62, 67, 71], "74 - 78 79 - 83"],
  [45, [57, 61, 64, 69], "81 - - - 76 73"],
  [35, [54, 62, 66, 73], "74 - 73 71 - 69"],
  [45, [57, 61, 64, 69], "76 - - . 73 69"],
  [43, [55, 62, 66, 71], "71 - - 73 - 76"],
  [38, [54, 62, 64, 69], "74 - - - - ."],
];
const phrases = [horizon, flight, shadow, horizon, flight, returnHome, shadow, returnHome];
const timbres = {
  flute: [1, 0.23, 0.13, 0.038, 0.02, 0.01],
  string: [0.78, 0.52, 0.39, 0.27, 0.23, 0.11, 0.06, 0.08, 0.047, 0.026, 0.02, 0.018],
  horn: [0.75, 0.78, 0.61, 0.37, 0.18, 0.08, 0.035],
  harp: [1, 0.37, 0.13, 0.19, 0.08, 0.025],
  wood: [0.85, 0.03, 0.56, 0.02, 0.21, 0.04, 0.1],
};
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const rand = (min, max) => min + Math.random() * (max - min);
const clamp = (x) => Math.min(1, Math.max(0, x));

export function audio() {
  let ctx, master, effects, music, calm, battle, wind, noise, timer;
  let muted = false,
    enabled = false,
    intensity = 0,
    bar = 0,
    next = 0;
  const waves = {},
    last = new Map();

  function gain(parent, value) {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(parent);
    return node;
  }

  function buffer(seconds, channels, sample) {
    const b = ctx.createBuffer(channels, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
    for (let c = 0; c < channels; c++) {
      const data = b.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] = sample(i / ctx.sampleRate);
    }
    return b;
  }

  function init() {
    ctx = new AudioContext();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -13;
    limiter.knee.value = 10;
    limiter.ratio.value = 6;
    limiter.connect(ctx.destination);
    master = gain(limiter, 0);
    music = gain(master, 1);
    calm = gain(music, 1 - 0.6 * intensity);
    battle = gain(music, intensity);
    wind = gain(master, 1 - 0.6 * intensity);
    for (const [name, partials] of Object.entries(timbres)) {
      waves[name] = ctx.createPeriodicWave(new Float32Array(partials.length + 1), [0, ...partials]);
    }
    // A short, diffuse stereo tail with a gap for the dry attack.
    const room = ctx.createConvolver();
    effects = gain(master, 1);
    effects.connect(gain(room, 0.52));
    music.connect(gain(room, 0.95));
    room.buffer = buffer(2.1, 2, (t) => (t < 0.027 ? 0 : rand(-1, 1) * Math.exp(-3.25 * t)));
    const damp = ctx.createBiquadFilter();
    damp.frequency.value = 3700;
    room.connect(damp).connect(gain(master, 0.38));
    noise = buffer(3, 1, () => rand(-1, 1));
    // Independent slow swells: deep surf far below, air hissing in the sails.
    for (const [pan, freq, sweep, period, level] of [
      [-0.55, 180, 85, 8, 0.148],
      [0.48, 280, 115, 11, 0.092],
      [0.15, 1500, 670, 6.6, 0.014],
    ]) {
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      source.playbackRate.value = rand(0.8, 1.2);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = freq;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 1 / period;
      lfo.connect(gain(filter.frequency, sweep));
      lfo.start();
      source.connect(filter).connect(out(wind, pan, level));
      source.start(0, rand(0, 3));
    }
    document.addEventListener("visibilitychange", sync);
  }

  function out(parent, pan, amount = 1) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(parent);
    return gain(panner, amount);
  }

  // Sources stop on the audio clock. The reverb taps the mix after the fades.
  function envelope(dest, t, level, attack, hold, tail) {
    const node = gain(dest, 0);
    const g = node.gain;
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(level, t + attack);
    if (hold) g.linearRampToValueAtTime(level * 0.82, t + attack + hold);
    g.exponentialRampToValueAtTime(0.00001, t + attack + hold + tail);
    return node;
  }

  function tone(dest, t, type, freq, level, tail, end = freq, attack = 0.004, hold = 0) {
    const osc = ctx.createOscillator();
    if (waves[type]) osc.setPeriodicWave(waves[type]);
    else osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (end !== freq) osc.frequency.exponentialRampToValueAtTime(end, t + attack + hold + tail * 0.6);
    osc.connect(envelope(dest, t, level, attack, hold, tail));
    osc.start(t);
    osc.stop(t + attack + hold + tail);
    return osc;
  }

  function rush(dest, t, from, to, level, tail, attack = 0.003, q = 0.75) {
    const s = ctx.createBufferSource(),
      f = ctx.createBiquadFilter();
    s.buffer = noise;
    s.loop = true;
    f.type = "bandpass";
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + attack + tail * 0.7);
    s.connect(f).connect(envelope(dest, t, level, attack, 0, tail));
    s.start(t, rand(0, 3));
    s.stop(t + attack + tail);
  }

  function bell(dest, t, note, level, tail) {
    const f = hz(note);
    tone(dest, t, "sine", f, level, tail);
    tone(dest, t, "sine", f * 2.008, level * 0.35, tail * 0.66);
    tone(dest, t, "sine", f * 3.97, level * 0.16, tail * 0.28);
  }

  function sing(dest, t, type, note, level, length) {
    const attack = Math.min(0.115, length / 3);
    const f = hz(note) * rand(0.998, 1.002);
    const voice = tone(dest, t, type, f, level, 0.48, f, attack, length - attack);
    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = rand(4.6, 5.4);
    const depth = gain(voice.detune, 0);
    depth.gain.setTargetAtTime(11, t + 0.1, 0.22);
    vibrato.connect(depth);
    vibrato.start(t);
    vibrato.stop(t + length + 0.48);
  }

  const step = 0.25;

  function orchestrate(t, index) {
    const section = Math.floor(index / 8),
      i = index % 8;
    const [bass, chord, line] = phrases[section][i];
    const quiet = section === 2 || section === 6;
    const swell = section === 4 || section === 5 || section === 7;
    const bassHz = hz(bass);
    tone(music, t, "harp", bassHz, 0.078, 1.25, bassHz, 0.08, 0.95);
    // Divisi strings. Small independent pitch and onset differences across desks.
    chord.forEach((n, j) => {
      if (quiet && j === 2) return;
      const f = hz(n);
      for (const side of [-1, 1]) {
        const pitch = f * (1 + side * rand(0.001, 0.004));
        tone(
          out(music, side * 0.55),
          t + rand(0, 0.06),
          "string",
          pitch,
          (swell ? 0.023 : 0.016) * (1 - j * 0.09),
          1.35,
          pitch * rand(0.997, 1.003),
          0.36,
          1.02,
        );
      }
    });
    const pattern = [
      [0, 1, 3, 2, 1, 2],
      [0, 2, 3, 1, 2, 3],
      [1, 2, 1, 3, 2, 0],
    ][section % 3];
    pattern.forEach((j, k) => {
      if ((quiet && k % 3 === 2) || (i === 7 && k > 2)) return;
      tone(
        out(calm, -0.4 + j * 0.18),
        t + k * step + rand(0.003, 0.018),
        "harp",
        hz(chord[j] + 12),
        k % 3 ? 0.024 : 0.038,
        1.35,
        undefined,
        0.008,
      );
    });
    melody(t, section, i, line, quiet, swell);
    if (i % 4 === 3) rush(calm, t + 0.48, 2400, 7200, 0.036, 1.65, 1.03);

    warDrums(t, i, bassHz, chord);
    if (index % 7 === 1) rigging(t + rand(0.1, 0.8));
    if (index % 9 === 3) gull(t + rand(0.1, 0.9));
  }

  function melody(t, section, i, line, quiet, swell) {
    const lead = quiet ? "wood" : section === 3 ? "string" : "flute";
    const accent = i % 4 === 0 && !quiet;
    const brass = swell || section === 3;
    const notes = line.split(" ");
    notes.forEach((token, k) => {
      if (!Number(token)) return;
      let span = 1;
      while (notes[k + span] === "-") span++;
      const at = t + k * step + 0.012;
      const n = Number(token),
        length = step * span - 0.034;
      if (section === 6) {
        if (span >= 2) bell(calm, at, n + 12, 0.028, 2.2);
      } else {
        sing(out(music, 0.17), at, lead, n, (span > 1 ? 0.063 : 0.048) * (n >= 78 ? 0.75 : 1), length);
      }
      if (brass) sing(out(music, -0.25), at, "horn", n - 12, 0.043, length);
      if (k === 0 && accent) bell(calm, at, n + 12, 0.018, 2.4);
    });
  }

  function warDrums(t, i, bassHz, chord) {
    // War ostinato stays phase-locked even when the camera leaves the fight.
    for (const k of [0, 1.5, 2, 3, 4, 5, 5.5]) {
      const f = k === 3 ? hz(chord[0]) : bassHz * (k % 3 ? 2 : 1);
      tone(out(battle, k % 3 ? -0.32 : 0.26), t + k * step, "string", f, k % 3 ? 0.064 : 0.099, 0.39, f, 0.019, 0.045);
    }
    for (const k of i % 4 === 3 ? [0, 2, 3, 4, 5, 5.5] : [0, 2.5, 3, 5]) {
      const at = t + k * step,
        accent = k % 3 === 0;
      const [strike, level, pitch, noiseHz] = accent ? [105, 0.19, 49, 850] : [163, 0.078, 92, 2600];
      tone(battle, at, "sine", strike, level, 0.64, pitch);
      rush(battle, at, noiseHz, 160, 0.19, 0.42);
    }
  }

  function rigging(t) {
    const side = out(wind, rand(-0.8, 0.8));
    rush(side, t, 470, 850, 0.09, 1.25, 0.23, 3);
    for (let i = 0; i < 11; i++) {
      tone(side, t + 0.016 * i + 0.004 * i * i, "wood", 210 + i * 6, 0.012, 0.14, 135 + i * 9);
    }
    bell(side, t + 0.9, 90, 0.006, 1.1);
  }

  function gull(t) {
    const side = out(wind, rand(-0.9, 0.9)),
      pitch = rand(820, 1150);
    for (const k of [0, 1]) {
      const at = t + k * 0.6,
        f = pitch * (1 - 0.1 * k);
      const call = tone(side, at, "flute", f * 0.67, 0.009, 0.48, f * 0.62, 0.08, 0.09);
      call.frequency.exponentialRampToValueAtTime(f, at + 0.072);
      call.frequency.exponentialRampToValueAtTime(f * 0.97, at + 0.15);
    }
  }

  function tick() {
    const now = ctx.currentTime;
    if (next < now) next = now + 0.035; // don't replay missed bars after a stall
    while (next < now + 0.48) {
      orchestrate(next, bar);
      bar = (bar + 1) % (phrases.length * 8);
      next += 1.5;
    }
  }

  function sync() {
    if (!ctx) return;
    if (muted || document.hidden) {
      clearInterval(timer);
      timer = undefined;
      ctx.suspend().catch(() => {});
    } else {
      ctx.resume().catch(() => {});
      if (!timer) {
        master.gain.setTargetAtTime(0.85, ctx.currentTime, 0.008);
        tick();
        timer = setInterval(tick, 130);
      }
    }
  }

  function enable() {
    enabled = true;
    if (muted || typeof AudioContext === "undefined") return;
    if (!ctx) init();
    if (ctx?.state !== "running" || !timer) sync();
  }

  function mute(value) {
    muted = value;
    if (enabled && !muted) enable();
    else sync();
  }

  function mix(value) {
    const v = clamp(value);
    if ((Math.abs(intensity - v) < 0.01 && v !== 0 && v !== 1) || intensity === v) return;
    intensity = v;
    if (!ctx) return;
    const now = ctx.currentTime;
    battle.gain.setTargetAtTime(v, now, v > battle.gain.value ? 0.4 : 1.3);
    for (const bus of [calm, wind]) bus.gain.setTargetAtTime(1 - 0.6 * v, now, 0.6);
  }

  function fanfare(dest, t, won) {
    const line = won ? [62, 69, 74, 78, 76, 81] : [59, 57, 54, 50, 49, 47];
    const chord = won ? [38, 57, 62, 66, 74] : [35, 54, 59, 62, 66];
    music.gain.cancelScheduledValues(t);
    music.gain.setTargetAtTime(0.1, t, 0.09);
    music.gain.setTargetAtTime(1, t + 4.2, 1.3);
    rush(dest, t, 1500, 3500, 0.09, 1.7, 0.49);
    tone(dest, t, "sine", 124, 0.16, 1.6, 49);
    line.forEach((n, i) => {
      const at = t + (won ? [0, 0.24, 0.48, 0.96, 1.27, 1.45][i] : i * 0.43);
      sing(dest, at, won ? "horn" : "string", n, 0.09, i === 5 ? 1.2 : 0.34);
      bell(dest, at, n + 12, 0.039, 2.1);
    });
    chord.forEach((n, i) => {
      sing(out(effects, i * 0.29 - 0.58), t + (won ? 1.45 : 2.15), "string", n, 0.058, 1.7);
    });
  }

  function cannon(dest, t, heavy) {
    const speed = rand(0.9, 1.14) * (heavy ? 0.62 : 1);
    rush(dest, t, 3600 * speed, 380, 0.32, 0.33 / speed);
    tone(dest, t, "sine", 246 * speed, 0.16, 0.33 / speed, 64 * speed);
    tone(dest, t, "harp", 930 * speed, 0.042, 0.25, 230 * speed);
    if (heavy) {
      rush(dest, t + 0.07, 880, 100, 0.49, 1.05);
      tone(dest, t + 0.02, "sine", 83, 0.19, 0.92, 39);
    }
  }

  function knock(dest, t, f) {
    rush(dest, t, f * 3, f, 0.175, 0.093);
    tone(dest, t, "wood", f, 0.084, 0.15, f * 0.79);
    tone(dest, t, "sine", f * 2.7, 0.031, 0.18);
  }

  function chime(dest, t, notes, delay, level, tail) {
    notes.forEach((n, i) => bell(dest, t + delay * i, n, level, tail));
  }

  const cues = {
    select(d, t) {
      knock(d, t, rand(500, 555));
      bell(d, t + 0.017, 86, 0.072, 0.39);
    },
    order(d, t) {
      knock(d, t, 340);
      chime(d, t, [74, 81], 0.063, 0.076, 0.44);
    },
    error(d, t) {
      tone(d, t, "wood", 270, 0.129, 0.26, 205);
      tone(d, t + 0.083, "wood", 211, 0.102, 0.31, 161);
    },
    build(d, t) {
      knock(d, t, 180);
      knock(d, t + 0.105, 277);
      rush(d, t, 450, 1600, 0.11, 0.54, 0.08);
      bell(d, t + 0.12, 78, 0.048, 0.74);
    },
    complete(d, t) {
      chime(d, t, [69, 74, 78, 81], 0.105, 0.063, 1.3);
      rush(d, t, 1150, 3600, 0.059, 0.8, 0.25);
    },
    train(d, t) {
      knock(d, t, 410);
      tone(d, t, "horn", 294, 0.1, 0.42);
      tone(d, t + 0.115, "horn", 440, 0.091, 0.63);
    },
    research(d, t) {
      chime(d, t, [71, 78, 81, 85, 90], 0.09, 0.061, 1.12);
      tone(d, t, "flute", 246, 0.036, 0.65, 494, 0.17);
    },
    capture(d, t) {
      chime(d, t, [62, 69, 74, 81, 86], 0.119, 0.066, 1.7);
      sing(d, t, "horn", 62, 0.074, 0.28);
      sing(d, t + 0.32, "horn", 69, 0.074, 0.59);
      rush(d, t, 550, 2900, 0.085, 1.2, 0.29);
    },
    alert(d, t) {
      for (const delay of [0, 0.26]) {
        tone(d, t + delay, "horn", 494, 0.112, 0.47, 466);
        bell(d, t + delay, 83, 0.063, 0.6);
      }
    },
    shot: (d, t) => cannon(d, t, false),
    heavy: (d, t) => cannon(d, t, true),
    hit(d, t) {
      const f = rand(440, 720);
      rush(d, t, 4400, 870, 0.25, 0.21);
      tone(d, t, "harp", f, 0.053, 0.2, f * 0.91);
      tone(d, t, "sine", 160, 0.106, 0.28, 72);
    },
    boom(d, t) {
      rush(d, t, 1900, 110, 0.57, 1.72);
      rush(d, t + 0.11, 510, 94, 0.68, 2.15, 0.13);
      tone(d, t, "sine", 119, 0.21, 1.5, 31);
      for (let i = 0; i < 5; i++) knock(d, t + rand(0.12, 0.62), rand(140, 500));
    },
    heal(d, t) {
      chime(d, t, [81, 86, 90], 0.072, 0.024, 0.81);
      tone(d, t, "sine", 330, 0.024, 0.49, 660, 0.07);
    },
    win: (d, t) => fanfare(d, t, true),
    lose: (d, t) => fanfare(d, t, false),
    open(d, t) {
      rush(d, t, 720, 2400, 0.102, 0.31, 0.04);
      chime(d, t, [74, 78], 0.047, 0.037, 0.49);
    },
  };

  const cooldown = { shot: 0.084, heavy: 0.19, hit: 0.088, boom: 0.26, heal: 0.52, alert: 2, win: 4, lose: 4 };
  function play(name, pan = 0) {
    if (!ctx || muted || document.hidden || !Object.hasOwn(cues, name)) return;
    const now = ctx.currentTime;
    if (now - last.get(name) < (cooldown[name] ?? 0.043)) return;
    last.set(name, now);
    cues[name](out(effects, Math.max(-1, Math.min(1, pan))), now + 0.006);
  }

  return { enable, mute, mix, play };
}
