import * as T from "./graphics.js";
import { land } from "./bell-land.js";
import { islands } from "./voyage-plan.js";
import { voyagePort } from "./voyage-port.js";
import { seaMist, horizonDrop } from "./voyage-sky.js";
import { basalt, quarry, geology } from "./voyage-isles-rock.js";
import { canopy, grove, orchard } from "./voyage-isles-grove.js";
import { cascade } from "./voyage-isles-falls.js";

function stream(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
function headland(root, isle, rock, foliage) {
  const group = new T.Group();
  group.name = isle.name;
  root.add(group);
  const random = stream(36941 + isle.x * 7 + isle.z);
  const stone = quarry(group, rock, random);
  const g = { group, isle, random, stone };
  const mount = grove(g, foliage);
  const cuts = geology(g);
  orchard(g, cuts);
  stone.mount();
  mount();
  const falls = isle.id === "mist" ? cascade(g) : null;
  const port = voyagePort({ group }, isle);
  let ashore;
  return (frame) => {
    if (isle.id === "bell" && frame.bell) {
      ashore ??= land(root);
      group.visible = false;
      ashore(frame);
      return;
    }
    ashore?.(null);
    const { eye } = frame;
    const distance = Math.hypot(eye.x - isle.x, eye.z - isle.z);
    // Allow for troughs and moving landmarks beyond the measured peak.
    const drop = horizonDrop(distance);
    group.visible = drop < isle.peak + 8;
    if (!group.visible) return;
    group.position.y = -drop;
    port?.(frame);
    falls?.(frame);
  };
}
export function voyageIsles({ group }) {
  const root = new T.Group();
  root.name = "Archipelago";
  group.add(root);
  const random = stream(1711),
    rock = basalt(random),
    foliage = canopy(random);
  const ticks = islands.map((isle) => headland(root, isle, rock, foliage));
  seaMist(root);
  return (frame) => {
    for (const tick of ticks) tick(frame);
  };
}
