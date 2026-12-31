import { coast, shops, stallRows } from "./shore-plan.js";
import { pier } from "./harbor-plan.js";
import { walks } from "./highland.js";
import { inside, glassSpace } from "./sound-glasshouse.js";
import { ground, landing, nearWalk } from "./garden-plan.js";
import { onDeck, runner } from "./promenade-plan.js";
import { place, places, relative } from "./places.js";

const { abs, hypot, min, max } = Math;
const unit = (x) => min(1, max(0, x));

export const stalls = {
  gazette: { x: -45.37, z: -5.65, depth: 1.4, span: 2.34 },
  tea: { x: -45.25, z: 5.25, depth: 1.12, span: 1.94 },
  dango: { x: -45.25, z: 10.7, depth: 1.12, span: 1.94 },
};
const roofs = Object.values(stalls);
const workshop = (x, z) => abs(x + 21) <= 5.9 && abs(z - 60) <= 4.9;

function awning(x, z) {
  if (z >= 71) return false;
  if (x < -5) {
    const lane = abs(x + 21);
    return workshop(x, z) || (lane < 14.4 && abs(z - 49.5) < 3.2) || (abs(lane - 11.64) < 3.2 && abs(z - 60.3) < 7.65);
  }
  if (x < 5) return abs(abs(x) - 3.78) < 1.27 && stallRows.some((row) => abs(z - row) < 1.9);
  return shops.some(([u, v, w, d, , yaw]) => {
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const side = (x - u) * c - (z - v) * s;
    const front = (x - u) * s + (z - v) * c;
    return abs(side) < w / 2 + 0.16 && front > -d / 2 - 0.16 && front < d / 2 + 1.21;
  });
}

function quayFloor(x, z) {
  if (workshop(x, z)) return "floor";
  const edge = coast(x);
  if (z <= edge) return z >= edge - 4 ? "cedar" : "stone";
  return pier.some(([a, b, c, d]) => x >= a && x <= b && z >= c && z <= d) ? "cedar" : "stone";
}

function pressroom({ x, z }) {
  const door = hypot(max(0, abs(x + 21) - 1.5), max(0, 64.5 - z));
  return { canopy: true, press: true, outside: 1 - 0.79 * unit(door / 3.2), vault: 0 };
}

// In the garden, rain hits the passage roofs and entrance canopies
// rather than the listener. AudioParam smoothing softens their edges.
export function covered({ x, z }) {
  if (z < -38) return abs(x + 24) <= 6.2 && abs(z + 87) <= 4.7;
  if (z > 38) return awning(x, z);
  if (x >= 44.5) return inside({ x, z }) || (x < 46 && abs(z) <= 2.8);
  if (x < -43) return roofs.some((s) => abs(x - s.x) < s.depth && abs(z - s.z) < s.span);
  if (abs(abs(x) - 12) < 3 && abs(abs(z) - 17) < 2.25) return true;
  return places.some((p) => p.z && abs(p.x - x) < 3.2 && abs(z - p.z + Math.sign(p.z) * 8) < 1.1);
}

function rug({ zone, x, z }) {
  const p = relative(place(zone), x, z);
  if (zone === "library") return hypot((p.x - 4.73) / 2.61, (p.z - 3.92) / 2.27) < 1;
  return zone === "cafe" && abs(p.x - 5.5) < 2.3 && abs(p.z - 4) < 1.94;
}

function mountainFloor(x, z) {
  if (abs(x - 24) <= 6 && abs(z + 108) <= 6) return "cedar";
  if (abs(x + 24) <= 4 && abs(z + 87) <= 3) return "rug";
  if (abs(x + 24) <= 5.08 && abs(z + 87) <= 3.58) return "cedar";
  return trailFloor(x, z);
}

function trailFloor(x, z) {
  let distance = Infinity;
  for (const path of walks) {
    for (const [u, , v] of path) distance = min(distance, (u - x) ** 2 + (v - z) ** 2);
  }
  return distance <= 1 ? "stone" : distance < 2.25 ? "gravel" : "moss";
}

export function surface(state) {
  if (state.indoors) return rug(state) ? "rug" : "floor";
  const { x, z } = state;
  if (z < -38) return mountainFloor(x, z);
  if (z > 38) return quayFloor(x, z);
  if (onDeck(x, z)) return abs(x - runner(z)) < 0.9 ? "stone" : "cedar";
  return gardenFloor(state);
}

function gardenFloor(state) {
  const { x, z } = state;
  const crossing = abs(x) <= landing.half && abs(z) >= landing.start && abs(z) <= landing.end;
  return crossing || (nearWalk(x, z) && !covered(state)) ? "cedar" : "stone";
}

// At the crown, more of the free span answers the impact.
export const lift = ({ x, z }) => (x < -10 || x >= -2 ? 0 : ground(x, z) / 0.62);

function teahouse({ x, z }) {
  // Shelter from rain starts under the eaves. Only the screens muffle
  // the valley; leave the east gallery and the doorway acoustically clear.
  const underRoof = { canopy: true, tea: true, outside: 1, vault: 0 };
  if (abs(x + 24) <= 5 && abs(z + 87) <= 3.5) {
    const door = hypot(max(0, abs(x + 24) - 1.6), -83.5 - z);
    underRoof.outside -= 0.71 * unit(min(door, -19 - x) / 3.4);
  }
  return underRoof;
}

export function acoustics(state) {
  if (state.ferry === "cabin") return { canopy: true, outside: 0.19, vault: 0 };
  if (state.ferry === "side") return { canopy: true, outside: 0.68, vault: 0 };
  if (workshop(state.x, state.z)) return pressroom(state);
  if (inside(state)) return glassSpace(state);
  if (state.z < -38 && covered(state)) return teahouse(state);
  if (!state.indoors) return { canopy: covered(state), outside: 1, vault: 0 };
  const { x, z } = relative(place(state.zone), state.x, state.z);
  // Open doorways let the garden follow a few paces into a pavilion.
  const door = min(hypot(x, 7 - z), hypot(9 - abs(x), z));
  const outside = unit(1 - door / 3.6);
  // Library nave has a high barrel vault. Low side aisles and books
  // absorb the return as you turn into the reading bays and stacks.
  const vault = state.zone === "library" ? unit((4.6 - abs(x)) / 2.6) * unit((z + 6) / 4) : 0;
  return { canopy: false, outside, vault };
}
