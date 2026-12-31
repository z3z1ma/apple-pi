import { Euler, Vector3, MathUtils } from "./graphics.js";
import { seaY } from "./shore-plan.js";
import { islands } from "./voyage-plan.js";

const { clamp, damp, smoothstep, degToRad, radToDeg } = MathUtils;
const { sin, cos } = Math;
const views = ["Chase", "Deck", "Survey"];
const headlands = [
  ...islands,
  { x: -33, z: 104, r: 3 }, // lighthouse
  { x: -8.1, z: 91.5, r: 4 }, // moored cutter
];

// Round both limits outward. Hard max(0, dot) at grazing angles and
// acos near horizontal otherwise turn one degree of pan into a sudden climb.
function approach(dot) {
  return (dot + Math.hypot(dot, 0.5)) / 2;
}
function clearAngle(angle, obstruction) {
  const slope = 1 / cos(angle);
  const blend = Math.max(0, 0.18 - Math.abs(slope - obstruction));
  return Math.acos(1 / (Math.max(slope, obstruction) + (blend * blend) / 0.72));
}

// Stay on the seaward side of the tangent at the nearest point of
// each island. Swing the camera up, not in through the sails. Leave
// room for the waterfront shops behind the departing boat too.
function elevation(boat, yaw, radius, angle) {
  const s = sin(yaw),
    c = cos(yaw);
  const bluff = smoothstep(Math.max(Math.abs(boat.x), Math.abs(boat.x + radius * s)), 44, 69);
  let reach = (boat.z - 80 - 14 * bluff) / approach(-c);
  for (const island of headlands) {
    const x = island.x - boat.x,
      z = island.z - boat.z;
    const d = Math.hypot(x, z),
      toward = (s * x + c * z) / d;
    reach = Math.min(reach, (d - island.r - 0.8) / approach(toward));
  }
  return clearAngle(angle, radius / Math.max(0.01, reach));
}

// The pilot moors about 19m off the coast, with the landmark beside the mast.
// Frame the summit over the stern without sacrificing the deck in the foreground.
const neutral = { headroom: 0, offset: 0 };
function vista(boat, fov, pan, aspect) {
  if (!boat.arrived) return neutral;
  const isle = islands.find((p) => Math.hypot(boat.target.x - p.x, boat.target.z - p.z) <= p.r);
  if (!isle) return neutral;
  const peak = Math.atan2(isle.peak - 7, isle.r + 31);
  const space = degToRad(fov / 2) - 0.19;
  const fade = smoothstep(cos(pan), 0.4, 1);
  const bearing = Math.atan2(boat.x - isle.x, boat.z - isle.z);
  const portrait = 1 - smoothstep(aspect, 0.46, 0.8);
  // Leave the summit below the stacked instruments on narrow screens.
  const margin = 0.16 + 0.12 * (1 - smoothstep(aspect, 0.68, 1.2));
  return {
    headroom: Math.max(0, peak + margin - space) * fade,
    offset: clamp(0.4 * sin(bearing - boat.yaw), -0.085, 0.085) * portrait * fade,
  };
}

function deck(boat, pan, tilt, lens, extra, reduced) {
  const attitude = new Euler(boat.pitch, boat.yaw, boat.roll, "YXZ");
  const eye = new Vector3(0.4, 2.1, 3.1).applyEuler(attitude).add(boat);
  return {
    x: eye.x,
    y: eye.y,
    z: eye.z,
    yaw: boat.yaw + pan,
    pitch: tilt - 0.21,
    roll: reduced ? 0 : boat.roll * 0.27 * cos(pan),
    fov: (77 + extra) * lens,
  };
}

export function voyageCamera(boat) {
  let view = 0,
    pan,
    tilt,
    lens,
    angle,
    framing,
    bias,
    yaw;
  function reset() {
    pan = tilt = 0;
    lens = 1;
    yaw = boat.yaw;
    angle = framing = bias = 0;
  }
  reset();
  function orbit(dt, extra, reduced, aspect) {
    const difference = boat.yaw - yaw;
    yaw += reduced ? difference : damp(0, Math.atan2(sin(difference), cos(difference)), 7, dt);
    const heading = yaw + pan,
      survey = view === 2;
    const radius = (survey ? 38 : 16.5) * lens;
    const target = elevation(boat, heading, radius, (survey ? 1.03 : 0.19) - tilt);
    angle = reduced ? target : Math.max(target, damp(angle, target, 7, dt));
    const reach = radius * cos(angle);
    const fov = (survey ? 59 : 56) + extra;
    const { headroom, offset } = survey ? neutral : vista(boat, fov, pan, aspect);
    bias = reduced ? offset : damp(bias, offset, 2.5, dt);
    framing = reduced ? headroom : damp(framing, headroom, 2.5, dt);
    const lift = Math.min(0.23, framing * 0.63);
    return {
      x: boat.x + sin(heading) * reach,
      y: seaY + 3.8 + sin(angle) * radius + (reduced ? 0 : (boat.y - seaY) * 0.28),
      z: boat.z + cos(heading) * reach,
      yaw: heading + bias,
      pitch: lift - angle,
      roll: 0,
      fov: fov + 2 * radToDeg(framing - lift),
    };
  }
  return {
    reset,
    get view() {
      return views[view];
    },
    next() {
      view = (view + 1) % views.length;
      reset();
    },
    look(x, y) {
      pan -= x * 0.006;
      const [min, max] = [
        [-1.29, 0.21],
        [-1.23, 1.56],
        [-0.45, 1.05],
      ][view];
      tilt = clamp(tilt - y * 0.005, min, max);
    },
    zoom(scale) {
      lens = view === 1 ? clamp(lens * scale, 0.39, 1.1) : clamp(lens * scale, 0.61, 1.62);
    },
    pose(dt, aspect, reduced) {
      const extra = clamp((1.1 - aspect) * 37, 0, 27);
      return view === 1 ? deck(boat, pan, tilt, lens, extra, reduced) : orbit(dt, extra, reduced, aspect);
    },
  };
}
