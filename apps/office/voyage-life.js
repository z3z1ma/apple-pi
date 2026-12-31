import { MathUtils } from "./graphics.js";
import { waveHeight } from "./ocean-wave.js";
import { banks, islands } from "./voyage-plan.js";
import { pod } from "./voyage-life-form.js";
import { spindrift } from "./voyage-life-spray.js";

const { smoothstep } = MathUtils;
const { sin, cos, hypot } = Math;

// Long backs roll over first. The narrower tail stock follows through
// after the head is submerged, exposing the white undersides of the flukes.
function dive(t) {
  const rise = smoothstep(t, 0, 2.55),
    turn = smoothstep(t, 5.7, 9.7),
    sink = smoothstep(t, 8.9, 12.2);
  return {
    y: -4.1 + 3.64 * rise - 1.46 * turn - 6.6 * sink,
    pitch: 0.2 * (1 - rise) - 1.05 * turn,
    roll: 0.075 * sin(t),
    bend: -0.18 + 0.08 * sin(t * 1.8) + 0.58 * turn - 0.95 * sink,
  };
}
function breach(t) {
  const u = t - 7.25;
  return {
    y: 3.42 - 3.84 * u * u,
    pitch: 0.47 - 0.68 * u,
    roll: 2.04 * smoothstep(u, -1.28, 1.28),
    bend: -0.6 * cos(u * 1.73),
  };
}
function splash(frame, emit, animal, t, previous) {
  const { x, z, yaw, scale, leap } = animal;
  function burst(at, along, r, kind) {
    if (previous >= at || t < at) return;
    const u = x + sin(yaw) * scale * along,
      v = z + cos(yaw) * scale * along;
    const y = waveHeight(u, v, frame.time) + (kind === "breath" ? scale * 0.91 : 0);
    emit(frame, u, y, v, r * scale, kind);
  }
  if (leap) {
    burst(5.78, 4, 1.6);
    burst(7.98, 3, 3.35, "tail");
    burst(8.13, -1, 2.72);
    burst(8.41, -4, 2);
  } else {
    burst(1.6, 3, 1.4, "foam");
    burst(2.45, 2.95, 1, "breath");
    burst(3.65, 2, 1.66, "foam");
    burst(5.14, 1.5, 1.65, "foam");
    burst(6.55, 0.25, 1.31, "foam");
    burst(8, -1, 1.2, "foam");
    burst(9.18, -1.37, 1.1, "foam");
    burst(10.66, -3.2, 1.68, "tail");
  }
}
function humpback(bank, index, whales, emit, calf = false) {
  let previous = Infinity,
    scared = 0;
  const scale = calf ? 0.59 : 1 + 0.07 * sin(index * 12),
    period = 18.2 + index * 1.37;
  const radius = calf ? 11 : 20,
    lag = calf ? 1.33 : 0,
    offset = calf ? 0.24 : 0;
  function approach(boat, x, z, t) {
    const d = boat ? hypot(boat.x - x, boat.z - z) : 100;
    // Don't resurface backwards as the boat passes. Wait until the next dive.
    const plunge = 1 - smoothstep(d, 11, 18);
    scared = Math.max(t < previous ? 0 : scared, plunge);
    return scared;
  }
  return (frame) => {
    const { eye, time } = frame;
    const clock = time + index * 7.13 + 3.2 - lag,
      t = clock % period;
    const a = time * (0.116 - index * 0.004) + index * 1.8 - offset,
      yaw = a + Math.PI / 2;
    const x = bank.x + radius * sin(a),
      z = bank.z + radius * cos(a);
    const depth = 11 * (approach(frame.voyage, x, z, t) + smoothstep(hypot(eye.x - x, eye.z - z), 148, 198));
    const last = previous;
    previous = t;
    if (t > 12.3 || depth > 11) return;
    const leap = !frame.reduced && !calf && Math.floor(clock / period) % 3 === 2;
    const pose = leap ? breach(t) : dive(t);
    if (pose.y * scale - depth < -8) return;
    const y = waveHeight(x, z, time) + pose.y * scale - depth;
    whales.place(x, y, z, yaw, pose.pitch, pose.roll, scale, pose.bend);
    if (depth < 0.46 && t - last < 0.6) splash(frame, emit, { x, z, yaw, scale, leap }, t, last);
  };
}

// Take a bearing once, underwater. A tack or a stopped boat must never
// turn a dolphin in mid-air. Test the whole flight corridor against land.
function flight(boat, i, round, time) {
  const bearing = boat.yaw + Math.PI,
    side = round % 2 ? 1 : -1;
  const across = round % 3 === 0,
    lag = 0.42 * i;
  const yaw = bearing - side * (across ? 1.08 : 0.23 * sin(round * 6.7));
  const beam = side * (across ? 6.5 + i * 2.4 : 7 + i * 3.4);
  const lead = (across ? 21 + i * 1.6 : 11 + i + 3 * sin(round)) + boat.speed * lag;
  const x = boat.x + cos(bearing) * beam + sin(bearing) * lead;
  const z = boat.z - sin(bearing) * beam + cos(bearing) * lead;
  if (z < 119 || islands.some((h) => hypot(h.x - x, h.z - z) < h.r + 11)) return null;
  if (banks.some((h) => hypot(h.x - x, h.z - z) < 32)) return null;
  return {
    x,
    z,
    yaw,
    scale: i === 1 ? 0.22 : 0.265,
    avoid: 0,
    peak: time + 1.15 + lag,
    phase: (round + 1) * 2 + i,
    previous: -2,
  };
}
function arc(frame, dolphins, emit, jump) {
  const { time, voyage: boat, reduced } = frame;
  const t = time - jump.peak;
  if (t > 1.2 || t < -1.15) return;
  const { scale, yaw, previous, phase } = jump,
    x = jump.x + 6 * t * sin(yaw),
    z = jump.z + 6 * t * cos(yaw);
  const y = waveHeight(x, z, time);
  const gain = reduced ? 0.54 : 1;
  const height = (1.91 + 1.7 * (scale - 0.25) + 0.39 * sin(phase) - 4.9 * t * t) * gain;
  const pitch = -Math.atan(t * 1.67 * gain);
  jump.avoid = Math.max(jump.avoid, 1 - smoothstep(hypot(x - boat.x, z - boat.z), 5.5, 8.6));
  dolphins.place(
    x,
    y + height - 5 * jump.avoid,
    z,
    yaw,
    pitch,
    0.24 * sin(3 * t + phase),
    scale,
    -0.67 * cos(3.67 * t),
  );
  jump.previous = t;
  if (jump.avoid > 0.2 || t - previous > 0.6) return;
  if (previous < -0.55 && t >= -0.55) emit(frame, x, y, z, 0.58);
  if (previous < 0.55 && t >= 0.55) emit(frame, x, y, z, 0.84, "splash");
}
function school(dolphins, emit) {
  let next = 0,
    round = 0;
  const jumps = [];
  return (frame) => {
    const { time, voyage: boat } = frame;
    if (!boat) {
      next = 0;
      round = 0;
      jumps.length = 0;
      return;
    }
    if (!next) next = time + 1.61;
    if (time >= next && (!round || boat.speed > 2.2)) {
      jumps.length = 0;
      const count = [3, 2, 2, 3, 1][round % 5];
      for (let i = 0; i < count; i++) {
        const jump = flight(boat, i, round, time);
        if (jump) jumps.push(jump);
      }
      next = time + 12 + 2.55 * sin(round++ * 3.72);
    }
    for (const jump of jumps) arc(frame, dolphins, emit, jump);
  };
}
export function voyageLife(group) {
  const whales = pod(group, true, banks.length + 1),
    dolphins = pod(group, false, 3);
  const { emit, update } = spindrift(group);
  const swim = banks.map((b, i) => humpback(b, i, whales, emit));
  swim.push(humpback(banks[0], 0, whales, emit, true));
  swim.push(school(dolphins, emit));
  return (frame) => {
    whales.begin();
    dolphins.begin();
    for (const step of swim) step(frame);
    whales.finish();
    dolphins.finish();
    update(frame);
  };
}
