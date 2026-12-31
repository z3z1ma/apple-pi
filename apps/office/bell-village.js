import * as T from "./graphics.js";
import { houses } from "./bell-houses.js";
import { tower } from "./bell-tower.js";
import { faience } from "./bell-faience.js";
import { frieze } from "./bell-frieze.js";

export function village({ group, block }) {
  const root = new T.Group();
  group.add(root);
  const clay = faience();
  const site = { group: root, block };
  const lights = houses(site, clay.print);
  const tick = tower(site, clay.print);
  root.traverse((mesh) => {
    if (mesh.material?.isMeshLambertMaterial) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });
  const glaze = clay.mount(root);
  const score = frieze(root);
  return (frame) => {
    const night = T.MathUtils.smoothstep(frame.night, 0.28, 0.89);
    lights(night);
    glaze.emissiveIntensity = 1 + 2.29 * night;
    tick(frame);
    score(frame);
  };
}
