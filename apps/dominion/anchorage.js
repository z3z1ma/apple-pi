import { T } from "./graphics.js";
import { vessel } from "./fleet.js";

// A second theatre in the same renderer. Couriers are not combatants; neither
// custody of an island nor the survival of a hull gates access to a report.
export function anchorage(renderer) {
  const skyCamera = new T.PerspectiveCamera(37, 1, 0.3, 700);
  skyCamera.position.set(253, 40, 242);
  skyCamera.lookAt(234, 0, 214);
  const docks = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 900);
  camera.position.z = 450;
  const sun = new T.DirectionalLight(0xffebcb, 2.8);
  sun.position.set(4, 8, 6);
  docks.add(sun, new T.HemisphereLight(0xfff7e4, 0x80afee, 1.9));
  const hulls = [];
  function hull(i, kind) {
    if (hulls[i]?.name === kind) return hulls[i];
    if (hulls[i]) docks.remove(hulls[i]);
    const model = vessel(kind);
    model.name = kind;
    docks.add(model);
    hulls[i] = model;
    return model;
  }
  function arrange(slots, t) {
    for (const ship of hulls) ship.visible = false;
    for (const [i, slot] of slots.entries()) {
      const m = hull(i, slot.kind);
      m.visible = true;
      const wave = t * 1.38 + i * 2.6;
      m.position.set(slot.x - innerWidth / 2, innerHeight / 2 - slot.y + Math.sin(wave) * 2.9, 0);
      m.rotation.set(0.47, 1.12 + 0.08 * Math.sin(wave * 0.47), 0.06 * Math.cos(wave), "XYZ");
      m.scale.setScalar(slot.size * (slot.kind === "dreadnought" ? 0.18 : slot.kind === "scout" ? 0.36 : 0.25));
      m.userData.animate(t + i);
    }
  }
  return (scene, slots, t) => {
    skyCamera.aspect = innerWidth / innerHeight;
    skyCamera.updateProjectionMatrix();
    renderer.render(scene, skyCamera);
    Object.assign(camera, {
      left: -innerWidth / 2,
      right: innerWidth / 2,
      top: innerHeight / 2,
      bottom: -innerHeight / 2,
    });
    camera.updateProjectionMatrix();
    arrange(slots, t);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(docks, camera);
    renderer.autoClear = true;
  };
}
