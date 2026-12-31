import * as T from "./graphics.js";
import { place as pavilion } from "./places.js";
import { paint, materials, place, mesh, box, pane, beam, panel } from "./architecture-kit.js";
import { readingHall } from "./architecture-library.js";
import { factory } from "./architecture-atelier.js";
import { batch } from "./batch.js";

const ink = 0x303a40,
  bronze = 0x664939,
  brass = 0xefbd76,
  plaster = 0xffefd6,
  oak = 0xe6a468;
const designs = {
  ops: ["観測", "#387770", 0x6a8883, 0x3b515a],
  cafe: ["喫茶", "#a44026", 0xc47743, 0x584043],
  forum: ["対話", "#905036", 0xe39a5d, 0x82604b],
  gallery: ["展示", "#37587c", plaster, 0x767c80],
};
const sides = [-1, 1];
function crest(c, x, y, r, color) {
  c.save();
  c.translate(x, y);
  c.fillStyle = color;
  for (let i = 0; i < 6; i++) {
    c.rotate(Math.PI / 3);
    c.beginPath();
    c.ellipse(0, -r * 0.58, r * 0.181, r * 0.42, 0.22, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
function placard(g, { name, kanji, tint }) {
  const map = paint(1536, 256, (c) => {
    c.fillStyle = "#252e30";
    c.fillRect(0, 0, 1536, 256);
    const cream = "#ffefd0";
    c.fillStyle = tint;
    c.beginPath();
    c.arc(151, 128, 96, 0, Math.PI * 2);
    c.fill();
    crest(c, 151, 128, 76, cream);
    c.textBaseline = "middle";
    c.textAlign = "center";
    c.fillStyle = cream;
    c.font = "500 170px Georgia,serif";
    c.letterSpacing = "9px";
    c.fillText(name, 745, 139, 903);
    c.font = "500 96px serif";
    c.fillText(kanji, 1364, 133);
  });
  const enamel = new T.MeshBasicMaterial({ map });
  mesh(g, new T.PlaneGeometry(4.5, 0.75), enamel, 0, 3.31, 9.377);
  for (const s of sides) {
    const entrance = place(g, s * 9, 0, 0, (s * Math.PI) / 2);
    box(entrance, bronze, 0, 3.025, 0.21, 2.5, 0.46, 0.105);
    mesh(entrance, new T.PlaneGeometry(2.4, 0.4), enamel, 0, 3.025, 0.267);
  }
}
function awning(g, style) {
  const timber = style.timber;
  box(g, ink, 0, 3.52, 8.08, 6.65, 0.19, 2.48);
  box(g, brass, 0, 3.61, 8.08, 6.68, 0.034, 2.5);
  box(g, bronze, 0, 3.3, 9.261, 4.64, 0.82, 0.21);
  box(g, timber, 0, 2.89, 9.261, 4.66, 0.044, 0.24);
  for (let i = -9; i <= 9; i++) box(g, timber, i * 0.34, 3.32, 8.04, 0.112, 0.25, 2.24);
  for (const s of sides) {
    beam(g, ink, [s * 2.89, 4.37, 7.05], [s * 2.89, 3.57, 9.12], 0.046);
    box(g, materials().glow, s * 1.53, 3.405, 8.04, 0.095, 0.055, 1.92);
    box(g, brass, s * 2.277, 3.31, 9.37, 0.018, 0.72, 0.018);
    for (const y of [2.96, 3.65]) mesh(g, new T.SphereGeometry(0.025, 8, 6), brass, s * 2.277, y, 9.384);
  }
  placard(g, style);
}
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
function facade(g, style, front, w, span) {
  const timber = style.timber;
  box(g, ink, 0, 3.015, 0, span * 2, 0.12, 0.175);
  box(g, timber, 0, 4.27, 0, span * 2, 0.29, 0.24);
  pane(g, 0, 3.6, 0, span * 2, 1.18);
  for (const s of sides) {
    const x = (s * (span + w)) / 2;
    pane(g, x, 1.51, 0, span - w, 2.97);
    box(g, ink, x, 0.105, 0, span - w, 0.21, 0.18);
    box(g, brass, x, 0.226, 0, span - w, 0.039, 0.185);
    for (let i = 0; i <= 3; i++) {
      const post = s * (w + ((span - w) * i) / 3);
      box(g, ink, post, 2.17, 0, 0.083, 4.34, 0.24);
    }
    if (!front) box(g, plaster, s * (span - 1), 2.2, 0, 2, 4.4, 0.19);
    const count = front ? 9 : 5;
    for (let i = 0; i < count; i++) {
      const post = s * (span - 0.21 - i * 0.275);
      box(g, timber, post, 2.17, 0.19, 0.098, 4.34, 0.24).rotation.y = s * 0.12;
    }
    box(g, timber, s * (w + 0.11), 2.2, 0, 0.22, 4.4, 0.25);
    box(g, timber, s * span, 2.19, 0, 0.3, 4.38, 0.3);
    box(g, bronze, s * span, 0.215, 0, 0.323, 0.43, 0.323);
  }
}
function shopfront(g, kit) {
  const { zone } = kit;
  for (const s of sides) {
    const x = s * 5.54;
    if (zone === "cafe") {
      // Scalloped end panels, sewn in alternating coffee and flax stripes.
      for (let i = -6; i <= 6; i++) {
        const tone = i % 2 ? 0xc64d2d : plaster,
          dx = x + i * 0.33;
        box(g, tone, dx, 3.33, 7.68, 0.331, 0.06, 1.47).rotation.x = 0.43;
        box(g, tone, dx, 2.86, 8.34, 0.331, 0.37, 0.046);
        mesh(g, new T.CircleGeometry(0.166, 12), tone, dx, 2.68, 8.34);
      }
    } else if (zone === "gallery") {
      for (let i = -2; i <= 2; i++)
        box(g, plaster, x + i * 0.48, 2.205, 7.3, 0.089, 4.41, 0.626).rotation.y = -s * 0.43;
    }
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
  box(g, bronze, s * 2.13, 1.41, 7.166, 0.152, 0.36, 0.082);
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
  shopfront(g, kit);
  return ticks;
}
function rear(g, timber) {
  box(g, plaster, 0, 1.7, -7, 18, 3.4, 0.18);
  box(g, bronze, 0, 0.09, -6.9, 18, 0.18, 0.06);
  box(g, timber, 0, 3.41, -7, 18, 0.14, 0.24);
  pane(g, 0, 3.9, -7, 18, 1);
  for (let i = -3; i <= 3; i++) box(g, ink, i * 2.25, 3.94, -7, 0.08, 1, 0.14);
}
function ceiling(g, style) {
  const timber = style.timber;
  box(g, bronze, 0, 4.63, 0, 20.82, 0.14, 16.82);
  box(g, ink, 0, 4.765, 0, 21, 0.13, 17);
  box(g, timber, 0, 4.698, 0, 20.92, 0.04, 16.92);
  for (let i = -25; i <= 25; i++) box(g, timber, i * 0.4, 4.49, 0, 0.119, 0.17, 16.72);
  for (const s of sides) {
    box(g, materials().glow, 0, 4.401, s * 7.35, 19.8, 0.045, 0.082);
    box(g, timber, s * 9, 4.42, 0, 0.25, 0.2, 16.41);
    box(g, timber, 0, 4.42, s * 7, 20.4, 0.2, 0.25);
    for (let i = 1; i <= 4; i++) {
      box(g, ink, s * (i * 2 - 0.2), 4.545, 0, 0.19, 0.08, 13);
      box(g, materials().glow, s * (i * 2 - 0.2), 4.49, 0, 0.105, 0.04, 12.94);
    }
  }
}
// A continuous folded skin. Each course pulls in towards the ridge by a
// different amount; downturned shadow lips and copper caps outline the hips.
function hip(g, c, y, x, z, ridge, rise) {
  function corner(i, t) {
    const a = 1 - t,
      b = a * a;
    return [
      (i % 4 === 0 || i % 4 === 3 ? -1 : 1) * (ridge + (x - ridge) * a),
      y + rise * (1 - b) * 0.15 + rise * t * t * 0.85,
      (i % 4 < 2 ? 1 : -1) * z * a,
    ];
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const t = j / 4,
        u = (j + 1) / 4,
        a = corner(i, t),
        b = corner(i + 1, t),
        d = corner(i, u),
        e = corner(i + 1, u);
      panel(g, c, d, e, a, b);
      beam(g, ink, a, d, 0.17, 0.14);
      const n = i % 2 ? 16 : 22;
      for (let k = 1; k < n; k++) {
        const p = a.map((v, l) => T.MathUtils.lerp(v, b[l], k / n));
        const q = d.map((v, l) => T.MathUtils.lerp(v, e[l], k / n));
        beam(g, c, p, q, 0.039, 0.059);
      }
    }
    beam(g, ink, corner(i, 0), corner(i + 1, 0), 0.146, 0.16);
  }
  box(g, ink, 0, y + rise, 0, 2 * ridge + 0.6, 0.21, 0.29);
  box(g, c, 0, y + rise + 0.112, 0, 2 * ridge + 0.74, 0.087, 0.35);
}
function moon(g) {
  const oculus = place(g, 0, 6.35, 8.52);
  mesh(oculus, new T.CircleGeometry(1.16, 48), materials().glow, 0, 0, 0);
  mesh(oculus, new T.TorusGeometry(1.17, 0.11, 8, 48), ink, 0, 0, 0.021);
  mesh(oculus, new T.TorusGeometry(1.08, 0.022, 6, 48), brass, 0, 0, 0.09);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.29,
      h = 2 * Math.sqrt(1.18 - x * x);
    box(oculus, bronze, x, 0, 0.042, 0.046, h, 0.07);
    box(oculus, bronze, 0, x, 0.066, h, 0.04, 0.051);
  }
}
function turret(g, style) {
  const tower = place(g, 1.8, 0, -0.67);
  for (const [r, y, h, c] of [
    [5.25, 6.06, 2.54, 0x47848a],
    [5.31, 5.18, 0.52, plaster],
    [5.59, 7.34, 0.28, ink],
    [5.63, 7.52, 0.11, brass],
    [5.27, 7.72, 0.34, style.timber],
    [4.54, 8.04, 0.41, ink],
  ]) {
    mesh(tower, new T.CylinderGeometry(r, r, h, 48), c, 0, y, 0);
  }
  for (let i = 0; i < 48; i++) {
    const frame = place(tower, 0, 0, 0, (i * Math.PI) / 24);
    box(frame, ink, 0, 6.27, 5.23, 0.087, 1.85, 0.16);
    if (i % 3 === 0) box(frame, plaster, 0, 6.27, 5.44, 0.139, 1.85, 0.5);
  }
  mesh(tower, new T.SphereGeometry(3.21, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), plaster, 0, 8.24, 0);
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    const seam = mesh(tower, new T.TorusGeometry(3.221, 0.031, 4, 16, Math.PI / 2), brass, 0, 8.24, 0);
    seam.rotation.y = angle;
  }
  const lens = place(tower, 0, 8.24, 0, -0.34);
  lens.rotation.order = "YXZ";
  lens.rotation.x = -0.54;
  for (const [z, r, h, c] of [
    [3.14, 0.91, 0.33, ink],
    [3.72, 0.68, 1.3, style.timber],
    [4.34, 0.75, 0.32, ink],
    [4.5, 0.71, 0.072, brass],
    [4.55, 0.62, 0.06, 0x263844],
    [4.585, 0.48, 0.025, 0x419892],
  ]) {
    mesh(lens, new T.CylinderGeometry(r, r, h, 28), c, 0, 0, z).rotation.x = Math.PI / 2;
  }
  mesh(lens, new T.CircleGeometry(0.12, 12), materials().glow, -0.19, 0.17, 4.601);
}
function gable(g, style, width, depth, h) {
  const y = 4.86;
  for (const s of sides) {
    const a = [s * width, y, depth],
      b = [s * width, y, -depth],
      c = [0, y + h, depth],
      d = [0, y + h, -depth];
    panel(g, style.slate, a, b, c, d);
    for (let i = -11; i <= 11; i++)
      beam(g, style.slate, [s * width, y, (i * depth) / 12], [0, y + h, (i * depth) / 12], 0.08, 0.065);
    for (const z of [depth, -depth]) {
      panel(g, style.timber, [0, y, z * 0.97], [s * width, y, z * 0.97], [0, y + h, z * 0.97], [0, y + h, z * 0.97]);
      beam(g, ink, [0, y + h, z], [s * width, y, z], 0.22, 0.22);
      for (let i = 0; i < 18; i++)
        box(g, bronze, (s * width * i) / 18, y + ((1 - i / 18) * h) / 2, z * 0.98, 0.092, h * (1 - i / 18), 0.15);
    }
  }
  box(g, ink, 0, y + h, 0, 0.28, 0.26, depth * 2 + 0.4);
}
function skyline(g, style, zone) {
  switch (zone) {
    case "ops":
      turret(g, style);
      break;
    case "forum":
      gable(g, style, 10.5, 8.49, 3.87);
      moon(g);
      break;
    case "gallery":
      for (const x of [-6.54, 0, 6.54]) gable(place(g, x, 0, 0), style, 3.26, 7.6, 1.91);
      break;
    case "cafe":
      hip(g, style.slate, 4.89, 10.5, 8.5, 3.93, 2.57);
      break;
  }
}
export function architecture(kit) {
  const g = place(kit.group, 0, 0, 0),
    roof = place(kit.roof, 0, 0, 0);
  const { wood, stone, glass } = materials();
  const floor = kit.zone === "gallery" || kit.zone === "ops" ? stone : wood;
  box(g, floor, 0, -0.072, 0, 18.14, 0.144, 14.14);
  const ticks = walls(g, kit);
  if (kit.zone === "library") readingHall(g, roof);
  else if (kit.zone === "atelier") {
    rear(g, oak);
    factory(g, roof);
  } else {
    const [kanji, tint, timber, slate] = designs[kit.zone];
    const style = { kanji, tint, timber, slate, name: pavilion(kit.zone).name };
    facade(place(g, 0, 0, 7), style, true, 2, 9);
    for (const s of sides) facade(place(g, s * 9, 0, 0, (s * Math.PI) / 2), style, false, 1.6, 7);
    rear(g, timber);
    awning(g, style);
    ceiling(roof, style);
    skyline(roof, style, kit.zone);
  }
  batch(g);
  batch(roof);
  return (frame) => {
    floor.emissiveIntensity = frame.night * 0.39 + frame.rain * 0.085;
    glass.uniforms.night.value = frame.night;
    glass.uniforms.rain.value = frame.rain;
    for (const tick of ticks) tick(frame);
  };
}
