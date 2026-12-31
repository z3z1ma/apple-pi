import { ground, nearWalk } from "./garden-plan.js";
import { place, places, relative } from "./places.js";

const { abs, hypot, min, max } = Math;
const library = place("library");
const unit = (x) => min(1, max(0, x));

// In the garden, rain hits the passage roofs and entrance canopies
// rather than the listener. AudioParam smoothing softens their edges.
export function covered({ x, z }) {
  if (abs(abs(x) - 12) < 3 && abs(abs(z) - 17) < 2.25) return true;
  return places.some((p) => p.z && abs(p.x - x) < 3.2 && abs(z - p.z + Math.sign(p.z) * 8) < 1.1);
}

export function surface(state) {
  const { x, z } = state;
  if (state.zone === "library") {
    const p = relative(library, x, z);
    if (hypot((p.x - 4.73) / 2.61, (p.z - 3.92) / 2.27) < 1) return "rug";
  }
  if (state.indoors) return "floor";
  const crossing = abs(x) < 1.975 && abs(z) > 2 && abs(z) < 7.6;
  return crossing || (nearWalk(x, z) && !covered(state)) ? "cedar" : "stone";
}

// At the crown, more of the free span answers the impact.
export const lift = ({ x, z }) => ground(x, z) / 0.62;

export function acoustics(state) {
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
