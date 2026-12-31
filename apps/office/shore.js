import { voyageBoat } from "./voyage-boat.js";
import { voyageLife } from "./voyage-life.js";
import { voyageWater } from "./voyage-water.js";
import { voyageIsles } from "./voyage-isles.js";
import { strand } from "./shore-grove.js";
import { foliage } from "./garden-lens.js";
import { saltworks } from "./saltworks.js";
import * as T from "./graphics.js";
import { harbor } from "./harbor.js";
import { ocean } from "./ocean.js";
import { waterfront } from "./shore-ground.js";
import { lanterns, market } from "./shore-market.js";
import { oldTown } from "./shore-town.js";

function region(g, build, x, z, range) {
  const group = new T.Group();
  group.name = build.name;
  g.group.add(group);
  let seed = 2029 + x + z;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const update = build({ ...g, group, r }, x, 0, z, 0);
  g.plant(group);
  if (build === strand) foliage(group);
  return (frame) => {
    const { eye } = frame;
    group.visible = (eye.x - x) ** 2 + (eye.z - z) ** 2 < (eye.z > 86 ? Math.max(590, range) : range) ** 2;
    if (group.visible) update?.(frame);
  };
}
export function shore(g) {
  g.plant();
  const { hang, light } = lanterns(g),
    street = { ...g, hang };
  const ticks = [
    light,
    voyageIsles({ group: g.group }),
    voyageLife(g.group),
    voyageBoat(g.group),
    voyageWater(g.group),
    region(g, ocean, 0, 82, 1050),
    region(g, waterfront, 6, 64, 500),
    region(g, strand, 6, 64, 125),
    region(g, harbor, 0, 95, 500),
    region(g, saltworks, -21, 60, 120),
    region(street, oldTown, 30, 57, 124),
    region(street, market, 0, 57, 87),
  ];
  return (frame) => {
    for (const tick of ticks) tick(frame);
  };
}
