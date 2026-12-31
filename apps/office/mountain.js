import { foliage } from "./garden-lens.js";
import * as T from "./graphics.js";
import { mountainside } from "./mountain-ground.js";
import { forest } from "./mountain-forest.js";
import { trailhead } from "./mountain-trails.js";
import { teahouse } from "./teahouse.js";
import { summit } from "./summit.js";
import { cataract } from "./cataract.js";

// Share the nursery's materials and painted textures, but not the draw
// list. A lantern on a distant summit shouldn't cost a draw in the café.
function region(g, build, x, y, z, range) {
  const group = new T.Group();
  g.group.add(group);
  group.name = build.name;
  const update = build({ ...g, group }, x, y, z, 0);
  g.plant(group);
  foliage(group, build === forest);
  return (frame) => {
    const { eye } = frame;
    group.visible = (eye.x - x) ** 2 + (eye.z - z) ** 2 < range * range;
    if (group.visible) update?.(frame);
  };
}
export function highlands(g) {
  const ticks = [
    region(g, mountainside, 0, 0, -84, 158),
    region(g, forest, 0, 0, -84, 132),
    region(g, trailhead, 0, 0, -73, 104),
    region(g, cataract, 0, 5, -70, 105),
    region(g, teahouse, -24, 15, -87, 80),
    region(g, summit, 24, 30, -108, 88),
  ];
  return (frame) => {
    for (const tick of ticks) tick(frame);
  };
}
