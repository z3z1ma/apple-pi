import * as T from "./graphics.js";
import { berth } from "./voyage-plan.js";
import { waveHeight } from "./ocean-wave.js";
import { beam, box, mesh, place } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { hull } from "./voyage-boat-hull.js";
import { canvas } from "./voyage-boat-cloth.js";

const mast = -0.62,
  metal = 0xd4e2dc,
  stays = 0x4d5d62,
  cord = 0xf4d59b,
  gold = 0xf5b24f,
  ink = 0x133445,
  cedar = 0xc57235;
function lamp(g, x, y, z, color) {
  mesh(g, new T.CylinderGeometry(0.064, 0.064, 0.114, 10), new T.MeshBasicMaterial({ color }), x, y, z);
  for (const s of [-1, 1]) mesh(g, new T.CylinderGeometry(0.071, 0.071, 0.02, 10), ink, x, y + s * 0.063, z);
}
function standing(root) {
  const g = place(root, 0, 0, 0);
  mesh(g, new T.CylinderGeometry(0.043, 0.086, 8.133, 12), cedar, 0, 5.47, mast);
  for (const [y, r, c] of [
    [1.506, 0.152, ink],
    [1.602, 0.117, gold],
    [2.47, 0.103, ink],
    [2.59, 0.105, gold],
    [5.623, 0.082, ink],
    [8.253, 0.071, gold],
    [9.092, 0.063, ink],
  ])
    mesh(g, new T.CylinderGeometry(r, r, 0.089, 10), c, 0, y, mast);
  lamp(g, 0, 9.53, mast, 0xffe8a1);
  // Hanks slide on the mast; the luff can turn with the boom.
  for (let i = 0; i <= 8; i++)
    mesh(g, new T.CylinderGeometry(0.094, 0.094, 0.037, 12), metal, 0, 2.603 + i * 0.797, mast);
  beam(g, stays, [0, 1.012, -3.43], [0, 8.31, mast], 0.019);
  box(g, ink, 0, 1.09, -3.406, 0.083, 0.159, 0.136);
  for (const s of [-1, 1]) {
    lamp(g, s * 0.417, 1.598, -2.82, s > 0 ? 0x24ffc0 : 0xff3614);
    const spread = [s * 0.669, 5.71, mast];
    beam(g, metal, [0, 5.623, mast], spread, 0.053);
    beam(g, stays, spread, [0, 9.111, mast], 0.019);
    beam(g, stays, spread, [s * 1.064, 0.809, -0.776], 0.019);
    beam(g, metal, [s * 1.064, 0.8, -0.776], [s * 1.047, 1.016, -0.77], 0.05);
    beam(g, stays, [0, 5.626, mast], [s * 1.112, 0.77, -0.6], 0.016);
    beam(g, metal, [s * 1.112, 0.77, -0.6], [s * 1.059, 1.017, -0.601], 0.042);
    // Fairleads keep the sheets off the hatches as the jib crosses.
    beam(g, metal, [s * 0.915, 0.785, -1.32], [s * 0.915, 1.468, -1.32], 0.033);
    mesh(g, new T.SphereGeometry(0.048, 9, 6), gold, s * 0.915, 1.465, -1.32);
    beam(g, cord, [s * 0.915, 1.465, -1.32], [s * 1.047, 0.853, 0.69], 0.018);
    // Halyards return to the pair of winches by the companionway.
    beam(g, cord, [s * 0.069, 8.253, mast], [s * 0.139, 1.513, mast], 0.016);
    beam(g, cord, [s * 0.139, 1.513, mast], [s * 0.465, 1.522, 0.461], 0.017);
    mesh(g, new T.SphereGeometry(0.058, 8, 6), gold, s * 0.139, 1.513, mast);
  }
  mesh(g, new T.SphereGeometry(0.057, 10, 6), ink, 0, 1.554, 0.694);
  batch(g);
}
function spar(root) {
  const boom = place(root, 0, 0, mast);
  beam(boom, cedar, [0, 2.497, 0], [0, 2.593, 3.27], 0.114);
  for (const z of [0.157, 0.307, 1.646, 2.97, 3.105, 3.234])
    box(boom, z > 3 ? ink : gold, 0, 2.497 + 0.029 * z, z, 0.135, 0.135, 0.05);
  beam(boom, cord, [0, 2.58, 3.188], [0, 2.746, 3.188], 0.021);
  beam(boom, metal, [0, 2.52, 1.29], [0, 1.636, 0.045], 0.045);
  return batch(boom);
}
function sheet(root, x, y, z, color) {
  const line = box(root, color, 0, 0, 0, 0.018, 0.018, 1);
  const anchor = new T.Vector3(x, y, z),
    along = new T.Vector3(0, 0, 1),
    delta = new T.Vector3();
  return (clew) => {
    line.position.lerpVectors(anchor, clew, 0.5);
    delta.subVectors(clew, anchor);
    line.scale.z = delta.length();
    line.quaternion.setFromUnitVectors(along, delta.normalize());
  };
}
function rig(root) {
  standing(root);
  const boom = spar(root),
    fly = canvas(root, boom);
  const jibPort = sheet(root, -0.915, 1.465, -1.32, cord),
    jibStarboard = sheet(root, 0.915, 1.465, -1.32, cord);
  const driver = sheet(root, 0, 1.562, 0.694, ink),
    block = new T.Vector3();
  return (boat, time) => {
    boom.rotation.y = boat.sail;
    const clew = fly(boat, time);
    jibPort(clew);
    jibStarboard(clew);
    driver(block.set(1.646 * Math.sin(boat.sail), 2.51, mast + 1.646 * Math.cos(boat.sail)));
  };
}
export function voyageBoat(group) {
  const root = new T.Group();
  group.add(root);
  const steer = hull(root),
    sail = rig(root);
  const dock = { ...berth, speed: 0, wind: Math.PI / 2, windSpeed: 6, rudder: 0, power: 0.4 };
  let lastCanvas = -Infinity;
  return ({ voyage, time, eye, night }) => {
    const distanceSq = voyage ? 0 : (eye.x - berth.x) ** 2 + (eye.z - berth.z) ** 2;
    root.visible = distanceSq < 132 ** 2;
    if (!root.visible) return;
    if (!voyage) {
      dock.y = waveHeight(dock.x, dock.z, time);
      dock.pitch = 0.019 * Math.sin(time * 1.19);
      dock.roll = 0.038 * Math.sin(time * 1.51 + 0.3);
      dock.sail = -0.63 + 0.05 * Math.sin(time * 0.9);
    }
    const boat = voyage ?? dock;
    root.position.set(boat.x, boat.y, boat.z);
    root.rotation.set(boat.pitch, boat.yaw, boat.roll, "YXZ");
    steer(boat, night);
    // Only the fine cloth ripples run at a lower cadence in the distance.
    // Still track the swell every frame, and reset instantly on docking.
    if (distanceSq > 54 ** 2 && time >= lastCanvas && time - lastCanvas < 0.1) return;
    lastCanvas = voyage ? -Infinity : time;
    sail(boat, time);
  };
}
