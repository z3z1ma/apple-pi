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

// In the garden, rain hits the passage roofs and entrance canopies
// rather than the listener. AudioParam smoothing softens their edges.
export function covered({ x, z }) {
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

export function surface(state) {
  if (state.indoors) return rug(state) ? "rug" : "floor";
  const { x, z } = state;
  if (onDeck(x, z)) return abs(x - runner(z)) < 0.9 ? "stone" : "cedar";
  const crossing = abs(x) <= landing.half && abs(z) >= landing.start && abs(z) <= landing.end;
  return crossing || (nearWalk(x, z) && !covered(state)) ? "cedar" : "stone";
}

// At the crown, more of the free span answers the impact.
export const lift = ({ x, z }) => (x < -10 || x >= -2 ? 0 : ground(x, z) / 0.62);

export function acoustics(state) {
  if (state.ferry === "cabin") return { canopy: true, outside: 0.19, vault: 0 };
  if (state.ferry === "side") return { canopy: true, outside: 0.68, vault: 0 };
  if (inside(state)) return glassSpace(state);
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
