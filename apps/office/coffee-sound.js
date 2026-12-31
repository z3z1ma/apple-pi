import { noise, play, sample, tau } from "./sound-sample.js";
const { sin, exp, random, min, max } = Math;

// Draw the impacts into a single voice per gesture. A trapped air pocket
// rises as it collapses; the cup and burrs ring at fixed frequencies.
function ring(buffer, start, hz, level, decay, rise = 0) {
  const data = buffer.getChannelData(0);
  const rate = buffer.sampleRate;
  const offset = Math.floor(start * rate);
  const fade = exp(-decay / rate);
  for (let i = offset; i < data.length && level > 0.00005; i++) {
    const t = (i - offset) / rate;
    data[i] += level * sin(tau * hz * t * (1 + rise * t));
    level *= fade;
  }
}

function grind(ctx) {
  // The teeth speed up in the middle of a turn. Each catches a
  // different handful of beans; a few hard cracks break through.
  let rough = 0;
  const burr = sample(ctx, 0.36, (t) => {
    rough += 0.37 * (noise() - rough);
    const tooth = 0.44 + 0.56 * sin(tau * 24 * t - 1.7 * sin(17 * t)) ** 4;
    return rough * tooth * min(1, t * 24, (0.36 - t) * 15);
  });
  for (let i = 0; i < 70; i++) {
    const t = random() * 0.31;
    const crack = 0.1 + 0.62 * random() ** 4;
    ring(burr, t, 310 + random() * 310, crack, 168);
    ring(burr, t, 1100 + random() * 2700, crack * 0.85, 446);
  }
  return burr;
}

function pull(ctx) {
  // The pump settles under load. Once it cuts out, the last few
  // drops land in the smaller, brighter air space above the shot.
  let spray = 0;
  const shot = sample(ctx, 2, (t) => {
    const phase = tau * (97 * t - 2.4 * exp(-10 * t));
    const pump = sin(phase) + 0.38 * sin(phase * 3) + 0.23 * sin(phase * 6) + 0.22 * noise();
    const load = max(0, min(1, (t - 0.028) * 30, (1.57 - t) * 17));
    spray += 0.44 * (noise() - spray);
    const stream = max(0, min(1, (t - 0.17) * 4, (1.69 - t) * 5));
    return 0.23 * pump * load + 0.36 * spray * stream;
  });
  ring(shot, 0, 645, 0.98, 84);
  ring(shot, 0.018, 203, 0.86, 48);
  for (let i = 0; i < 220; i++) {
    const t = 0.19 + random() * 1.46;
    ring(shot, t, 285 + t * 335 + random() ** 2 * 1540, 0.11 + 0.28 * random(), 131, 10);
  }
  ring(shot, 1.56, 386, 0.57, 72);
  ring(shot, 1.73, 812, 0.55, 70, 12);
  ring(shot, 1.91, 1092, 0.33, 94, 14);
  return shot;
}

function froth(ctx) {
  let milk = 0;
  const foam = sample(ctx, 0.5, (t) => {
    const steam = noise();
    milk += 0.16 * (steam - milk);
    const flow = 0.8 + 0.12 * sin(53 * t) + 0.08 * sin(129 * t);
    return (milk + 0.44 * steam) * flow * min(1, t * 31, (0.5 - t) * 18);
  });
  for (let i = 0; i < 110; i++) {
    ring(foam, 0.02 + random() * 0.42, 506 + random() ** 2 * 2200, 0.32 * random(), 216, 16);
  }
  return foam;
}

function china(ctx) {
  const cup = sample(ctx, 0.4, (t) => noise() * exp(-184 * t));
  ring(cup, 0, 215, 1, 41);
  ring(cup, 0, 1243, 0.65, 32);
  for (const t of [0.013, 0.068 + random() * 0.018]) {
    ring(cup, t, 1869, 1 - 9 * t, 21);
    ring(cup, t, 4120, 0.42 - 4 * t, 46);
  }
  return cup;
}

const gestures = {
  grind: { render: grind, gap: 0.14, gain: 0.096, pan: -0.15 },
  pull: { render: pull, gap: 1.95, gain: 0.067, pan: 0 },
  froth: { render: froth, gap: 0.18, gain: 0.061, pan: 0.13 },
  china: { render: china, gap: 0.16, gain: 0.074, pan: 0 },
};

export function coffee(output) {
  const ctx = output.context;
  const next = new Map();
  let bus;
  function stop() {
    // Retire this batch: unmuting a suspended context must not
    // resume a half-finished extraction in another room.
    bus?.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
    bus = undefined;
    next.clear();
  }
  return {
    stop,
    play(id) {
      if (id === "coffee-stop") {
        stop();
        return true;
      }
      if (!Object.hasOwn(gestures, id)) return false;
      if (ctx.currentTime < next.get(id)) return true;
      const { render, gap, gain, pan } = gestures[id];
      if (!bus) {
        bus = ctx.createGain();
        bus.connect(output);
      }
      const buffer = render(ctx);
      next.set(id, ctx.currentTime + gap);
      play(bus, buffer, ctx.currentTime, gain, noise() * 0.42, pan + noise() * 0.04);
      return true;
    },
  };
}
