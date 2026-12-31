import * as T from "./graphics.js";
import { assembly } from "./voyage-port-kit.js";
import { bell, glass } from "./voyage-port-town.js";
import { cedar, ember } from "./voyage-port-temple.js";
import { moon, star } from "./voyage-port-stars.js";

const landmarks = {
  bell: [bell, 0.5],
  glass: [glass, -2.6],
  cedar: [cedar, 0.38],
  ember: [ember, 2.23],
  moon: [moon, -2.45],
  star: [star, 0.15],
};
export function voyagePort({ group }, { id, x, y, z }) {
  const site = landmarks[id];
  if (!site) return;
  const [build, yaw] = site;
  const crown = new T.Group();
  crown.position.set(x, y, z);
  crown.rotation.y = yaw;
  group.add(crown);
  const masonry = assembly();
  const tick = build(masonry, crown);
  masonry.mount(crown);
  return tick;
}
