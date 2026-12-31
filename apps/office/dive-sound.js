import { noise, play, sample, tau } from "./sound-sample.js";
import { wash } from "./sound-spatial.js";

const { exp, min, random, sin } = Math;

// A breathy low vowel that breaks up an octave, then sinks back into
// the chest. Integrate the contours so even the quick swoops stay smooth.
function call(ctx, length, start, peak, end, turn) {
  let phase = 0,
    rasp = 0;
  return sample(ctx, length, (t) => {
    const u = t / length;
    const rising = u < turn;
    const progress = rising ? u / turn : (u - turn) / (1 - turn);
    const bend = progress * progress * (3 - 2 * progress);
    const hz = rising ? start + (peak - start) * bend : peak + (end - peak) * bend;
    rasp += 0.06 * (noise() - rasp);
    phase += (tau / 24000) * hz * (1 + 0.009 * sin(26 * t) + 0.024 * sin(7 * t) + 0.031 * rasp);
    const high = exp(-24 * (u - turn) ** 2);
    const throat = sin(phase + 0.48 * sin(phase + 0.5)) + 0.17 * sin(3 * phase);
    const whistle = sin(phase * 2 + 0.18 * sin(11 * t));
    return sin(Math.PI * u) ** 1.4 * (throat * (0.61 - 0.39 * high) + 0.43 * high * whistle + 0.16 * rasp);
  });
}

function whales(output, { low, arch, fall, tail }) {
  const ctx = output.context;
  const voice = ctx.createGain();
  const distance = ctx.createConvolver();
  distance.normalize = false;
  distance.buffer = tail;
  voice.connect(distance).connect(output);
  voice.connect(output);
  let answer = false;
  return (now) => {
    const pan = answer ? 0.42 : -0.31;
    const pitch = noise() * 1.7;
    play(voice, answer ? arch : low, now, answer ? 0.049 : 0.085, pitch, pan);
    play(voice, answer ? fall : arch, now + (answer ? 2.85 : 4.2), 0.042, pitch - 1.5, pan);
    answer = !answer;
    return now + (answer ? 9 : 17) + 6 * random();
  };
}

// Tiny pressure pulses. A bubble's pitch rises as its radius shrinks;
// a cluster of different sizes tumbles up past one ear on the out-breath.
function bubbles(output) {
  const ping = sample(output.context, 0.059, (t) => sin(tau * 615 * t * (1 + 6 * t)) * exp(-91 * t));
  return (now, speed) => {
    const side = noise() * 0.64;
    const count = 9 + 13 * speed;
    for (let i = 0; i < count; i++) {
      const u = (i + random()) / count;
      play(
        output,
        ping,
        now + u ** 1.7,
        (0.038 + 0.026 * speed) * (1 - u),
        noise() * 10 + 10 * u,
        side + noise() * 0.23,
      );
    }
    return now + 4.7 - 1.9 * speed + random() * 1.6;
  };
}

// Synthesize once on the first audible dive. Each subsequent visit gets
// a fresh bus, so queued calls can never leak out of an earlier session.
export function ocean(room) {
  const ctx = room.context;
  const scale = Math.sqrt(11 / ctx.sampleRate);
  const bank = {
    low: call(ctx, 3.7, 78, 189, 62, 0.67),
    arch: call(ctx, 2.6, 141, 343, 118, 0.31),
    fall: call(ctx, 1.4, 254, 273, 75, 0.24),
    tail: sample(ctx, 2.3, (t) => scale * noise() * exp(-2.65 * t), 2, ctx.sampleRate),
    water: sample(ctx, 4.1, noise, 2),
  };
  return () => dive(room, bank);
}

function dive(room, bank) {
  const ctx = room.context;
  const output = ctx.createGain();
  output.gain.value = 0.72;
  output.connect(room);
  const deep = wash(output, bank.water, 0.63, 134);
  const foam = wash(output, bank.water, 1.1, 470);
  const sing = whales(output, bank);
  const exhale = bubbles(output);
  const snap = sample(ctx, 0.013, (t) => noise() * exp(-480 * t));
  let nextCall = ctx.currentTime + 1.2,
    breath = 0,
    last,
    previous;
  return {
    mix(now, { x, y, z }) {
      const dt = now - previous;
      const speed = dt > 0 && dt < 0.6 ? min(1, Math.hypot(x - last.x, y - last.y, z - last.z) / dt / 3) : 0;
      previous = now;
      last = { x, y, z };
      const surface = min(1, exp(y / 4));
      const swell = 1 + 0.29 * sin(now * 1.43) + 0.21 * sin(now * 0.85);
      deep(0.38 + 0.12 * swell + 0.19 * speed, 125 + 63 * speed + 39 * swell);
      foam(0.035 + 0.096 * surface * swell, 340 + 1180 * surface + speed * 270, 0.32 * sin(now * 0.69));
      if (now >= nextCall) nextCall = sing(now);
      if (now >= breath) breath = exhale(now, speed);
      if (random() < 0.41) play(output, snap, now + 0.15 * random(), 0.011 + random() * 0.016, noise() * 10, noise());
    },
    stop() {
      output.gain.setTargetAtTime(0, ctx.currentTime, 0.025);
      deep.stop();
      foam.stop();
    },
  };
}
