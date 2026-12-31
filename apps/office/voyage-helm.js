import { MathUtils } from "./graphics.js";
import { waveHeight } from "./ocean-wave.js";
import { islands, berth, banks } from "./voyage-plan.js";
import { move, passage, range } from "./voyage-helm-chart.js";
export { passage } from "./voyage-helm-chart.js";

const { clamp, damp, smoothstep } = MathUtils;
const pi = Math.PI;
function angle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
function breeze(b, t) {
  b.wind = pi / 2 + 0.06 * Math.sin(0.092 * t + 0.009 * b.z) + 0.025 * Math.sin(0.27 * t - 0.015 * b.x);
  b.windSpeed = 8.3 + 1.08 * Math.sin(0.38 * t + 0.016 * b.x) + 0.72 * Math.sin(0.18 * t - 0.022 * b.z);
}

// Trim to the wind felt on deck. As the hull accelerates the apparent
// wind draws forward and a reaching sail needs sheeting in again.
function drive(b, dt, trim, brake) {
  const from = angle(b.wind - b.yaw);
  const side = Math.sin(from),
    ahead = Math.cos(from);
  const apparent = Math.atan2(Math.abs(side) * b.windSpeed, ahead * b.windSpeed + b.speed);
  b.optimal = clamp((0.63 * apparent - 0.24) / 1.36, 0, 1);
  b.trim = b.auto ? damp(b.trim, b.optimal, 2.2, dt) : clamp(b.trim + trim * 0.46 * dt, 0, 1);
  // Keep the boom on its tack dead downwind; swing it across on a gybe.
  const tack = Math.abs(side) < 0.06 ? Math.sign(b.sail) : Math.sign(side);
  b.sail = damp(b.sail, tack * (0.07 + 1.36 * b.trim), 2.9, dt);
  const draw = smoothstep(Math.abs(from), 0.49, 0.76);
  const polar = 0.71 + 0.29 * Math.sin(Math.abs(from) - 0.22);
  const set = 1 / (1 + 6 * (b.trim - b.optimal) ** 2);
  b.adrift = Math.abs(from) < 0.61;
  b.power = brake ? 0 : draw * polar * set;
  const speed = Math.min(7, b.power * b.windSpeed * 0.78);
  b.speed = damp(b.speed, speed, brake ? 2.4 : 0.52, dt);
  b.heel = damp(b.heel, (-0.25 * b.power * side * b.windSpeed) / 9 + (0.038 * b.rudder * b.speed) / 7, 2.6, dt);
}

function ride(b, t) {
  const s = Math.sin(b.yaw),
    c = Math.cos(b.yaw);
  const bow = waveHeight(b.x - 2.25 * s, b.z - 2.25 * c, t),
    stern = waveHeight(b.x + 2.25 * s, b.z + 2.25 * c, t);
  const port = waveHeight(b.x - c, b.z + s, t),
    starboard = waveHeight(b.x + c, b.z - s, t);
  b.y = (bow + stern + port + starboard) * 0.25;
  b.pitch = (bow - stern) / 4.5;
  b.roll = b.heel + (starboard - port) * 0.32;
}

function nearest(b) {
  return islands.filter((h) => range(h, b) > h.r + 28).sort((a, c) => range(a, b) - range(c, b))[0];
}

// Lie with the destination just off the weather bow, clear of the mast
// and mainsail, even when the last tack pointed out to sea.
function mooring(b) {
  const point = islands.find((h) => range(b.target, h) <= h.r) ?? banks.find((h) => range(b.target, h) === 0);
  if (!point) return null;
  const anchor = b.route.at(-1);
  const heading = Math.atan2(anchor.x - point.x, anchor.z - point.z);
  return heading - 0.28 * Math.sign(Math.sin(b.wind - heading));
}

function pilot(b) {
  const mark = b.route[0],
    distance = range(mark, b);
  if (distance < 4.5) {
    b.route.shift();
    if (b.route.length) return pilot(b);
    b.auto = false;
    b.arrived = true;
    return { steer: 0, brake: true };
  }
  const heading = Math.atan2(b.x - mark.x, b.z - mark.z);
  const error = angle(b.yaw - heading);
  return { steer: clamp(error * 2.7, -1, 1), brake: Math.abs(error) > 1.05 };
}

export function helm() {
  const boat = {};
  let impact = 0,
    outlook = null;
  function reset() {
    impact = 0;
    Object.assign(boat, berth, {
      speed: 0,
      rudder: 0,
      trim: 0.39,
      sail: -0.6,
      heel: 0,
      contact: false,
      target: null,
      route: [],
      auto: false,
      arrived: false,
    });
    breeze(boat, 0);
    drive(boat, 0, 0, false);
    ride(boat, 0);
  }
  function course(x, z) {
    boat.target = { x, z };
    boat.route = passage(boat, boat.target);
    outlook = mooring(boat);
    boat.auto = true;
    boat.arrived = false;
  }
  function auto(on) {
    if (on && !boat.auto) {
      const { x, z } = nearest(boat);
      course(x, z);
    } else if (!on) {
      boat.target = null;
      boat.route = [];
      boat.auto = false;
      boat.arrived = false;
    }
  }
  function step(dt, controls, t) {
    const b = boat;
    breeze(b, t);
    let { steer = 0, brake = false } = b.auto ? pilot(b) : controls;
    if (b.arrived && outlook !== null) steer = clamp(angle(b.yaw - outlook) * 1.85, -0.76, 0.76);
    b.rudder = damp(b.rudder, steer, 7, dt);
    b.yaw -= b.rudder * (0.75 + 0.047 * b.speed) * dt;
    drive(b, dt, controls.trim ?? 0, brake || b.arrived);
    impact = move(b, dt) ? impact - dt : 0.72;
    b.contact = impact > 0;
  }
  function tick(dt, controls, time) {
    if ((boat.auto || boat.arrived) && (controls.steer || controls.trim || controls.brake)) auto(false);
    // Bound both the swept distance and the rudder lag on slow frames.
    const count = Math.ceil(dt * 40);
    for (let i = 0; i < count; i++) step(dt / count, controls, time - (dt * (count - 1 - i)) / count);
    ride(boat, time);
    return boat;
  }
  reset();
  return { boat, tick, reset, course, auto };
}
