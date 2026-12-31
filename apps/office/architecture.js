import * as T from "./graphics.js";
import { observatory } from "./architecture-ops.js";
import { coffeehouse } from "./architecture-cafe.js";
import { museum } from "./architecture-gallery.js";
import { assembly } from "./architecture-forum.js";
import { materials, place, box, pane } from "./architecture-kit.js";
import { readingHall } from "./architecture-library.js";
import { factory } from "./architecture-atelier.js";
import { batch } from "./batch.js";

const ink = 0x303a40,
  bronze = 0x664939,
  brass = 0xefbd76,
  plaster = 0xffefd6;
const sides = [-1, 1];
const shells = {
  library: readingHall,
  atelier: factory,
  ops: observatory,
  cafe: coffeehouse,
  gallery: museum,
  forum: assembly,
};
// The six leaves share two draws per pavilion, even while doors move
// independently. A half turn reverses a leaf without mirroring its normals.
function doorRail(group) {
  const slider = new T.Group();
  const w = 2;
  pane(slider, 0, 1.41, 0, w, 2.8);
  box(slider, ink, 0, 0.084, 0, w, 0.158, 0.065);
  box(slider, ink, 0, 2.75, 0, w, 0.134, 0.068);
  box(slider, bronze, -(w / 2 - 0.036), 1.42, 0, 0.067, 2.76, 0.074);
  box(slider, brass, -(w / 2 - 0.063), 1.17, 0, 0.025, 0.73, 0.088);
  box(slider, plaster, 0, 1.15, 0, w - 0.16, 0.024, 0.008);
  for (let i = 0; i < 3; i++) box(slider, plaster, w / 2 - 0.216 - 0.072 * i, 1.245, 0, 0.036, 0.036, 0.009);
  const layers = batch(slider).children.map(({ geometry, material, matrix }) => {
    // Batch leaves singletons in place. Bake that local transform before
    // instancing too, or the glass is centred on the sill, not in its frame.
    const layer = new T.InstancedMesh(geometry.applyMatrix4(matrix), material, 6);
    layer.receiveShadow = !!material.isMeshLambertMaterial;
    layer.boundingSphere = new T.Sphere(new T.Vector3(0, 1.4, 0), 12);
    group.add(layer);
    return layer;
  });
  const leaf = new T.Object3D();
  return (side, width, offset) => {
    const yaw = (side * Math.PI) / 2;
    leaf.scale.x = width / w;
    for (const s of sides) {
      leaf.position.set(side ? side * 9.145 : s * offset, 0, side ? -side * s * offset : 7.145);
      leaf.rotation.y = yaw + (s < 0 ? Math.PI : 0);
      leaf.updateMatrix();
      for (const layer of layers) {
        layer.setMatrixAt(2 * (side + 1) + (s + 1) / 2, leaf.matrix);
        layer.instanceMatrix.needsUpdate = true;
      }
    }
  };
}
function automatic(g, w, d, side, slide) {
  box(g, ink, 0, 2.88, 0.085, w * 4 + 0.24, 0.175, 0.29);
  box(g, ink, 0, 2.822, 0.255, 0.28, 0.14, 0.12);
  box(g, materials().glow, 0, 2.811, 0.317, 0.095, 0.018, 0.01);
  box(g, bronze, 0, 0.003, 0.085, w * 2, 0.006, 0.24);
  slide(side, w, w / 2);
  function nearby(p) {
    const along = side ? p.z : p.x,
      across = side ? p.x : p.z;
    return Math.abs(along) < w + 1.1 && Math.abs(across - d) < 3.25;
  }
  let open = 0;
  return ({ dt, eye, people }) => {
    const enter = nearby(eye) || people.some(nearby);
    const next = T.MathUtils.clamp(open + dt * (enter ? 3.25 : -1.35), 0, 1);
    if (next === open) return;
    open = next;
    const offset = w * (0.5 + T.MathUtils.smoothstep(open, 0, 1));
    slide(side, w, offset);
  };
}
function intercoms(g, kit) {
  for (const s of sides) {
    intercom(g, s);
    kit.action({
      id: `intercom${s}`,
      kind: "people",
      label: "Campus directory",
      x: s * 2.13,
      y: 1.41,
      z: 7.263,
      w: 0.28,
      h: 0.52,
      d: 0.16,
    });
  }
}
function intercom(g, s) {
  box(g, bronze, s * 2.13, 2.13, 7.219, 0.087, 1.44, 0.05);
  const stile = place(g, s * 2.13, 0, 7.248);
  box(stile, ink, 0, 1.41, 0, 0.18, 0.42, 0.084);
  box(stile, brass, 0, 1.44, 0.045, 0.14, 0.24, 0.009);
  for (let i = 0; i < 5; i++) box(stile, bronze, 0, 1.366 + i * 0.034, 0.052, 0.1, 0.011, 0.008);
  box(stile, materials().glow, 0, 1.265, 0.044, 0.096, 0.018, 0.014);
}
function walls(g, kit) {
  const ticks = [],
    slide = doorRail(kit.group);
  for (const side of [0, -1, 1]) {
    const [span, w, x, z] = side ? [7, 1.6, 9 * side, 0] : [9, 2, 0, 7],
      yaw = (side * Math.PI) / 2;
    const wall = place(g, x, 0, z, yaw);
    ticks.push(automatic(wall, w, side ? x : z, side, slide));
    for (const s of sides) {
      const offset = (s * (span + w)) / 2;
      kit.block(side ? x : offset, side ? offset : z, span - w, 0.28, yaw, 4.4);
    }
  }
  kit.block(0, -7, 18, 0.22, 0, 4.4);
  intercoms(g, kit);
  return ticks;
}
export function architecture(kit) {
  const g = place(kit.group, 0, 0, 0),
    roof = place(kit.roof, 0, 0, 0);
  const { wood, stone, glass } = materials();
  const floor = kit.zone === "gallery" || kit.zone === "ops" ? stone : wood;
  box(g, floor, 0, -0.072, 0, 18.14, 0.144, 14.14);
  const ticks = walls(g, kit);
  shells[kit.zone](g, roof);
  batch(g);
  batch(roof);
  return (frame) => {
    floor.emissiveIntensity = frame.night * 0.39 + frame.rain * 0.085;
    glass.uniforms.night.value = frame.night;
    glass.uniforms.rain.value = frame.rain;
    for (const tick of ticks) tick(frame);
  };
}
