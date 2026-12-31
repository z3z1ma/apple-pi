import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { basin, mobile } from "./gallery-mobile.js";
import { motion } from "./gallery-motion.js";
import { projector } from "./gallery-projector.js";
import { lightboxFace, frontispiece, printWall, proofs } from "./gallery-prints.js";

const ink = 0x29343b,
  jade = 0x196665,
  chalk = 0xffedcd,
  oak = 0xd3945a,
  ash = 0xefba7b,
  walnut = 0x804336,
  vermilion = 0xe44626,
  gold = 0xf0ab40;
const tau = Math.PI * 2;
function part(parent, x, y, z, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  parent.add(g);
  return g;
}
function joinery() {
  const wood = new T.MeshLambertMaterial({ vertexColors: true });
  const lamp = new T.MeshBasicMaterial({ color: 0xffefbf });
  const up = new T.Vector3(0, 1, 0);
  function solid(parent, c, x, y, z, geo) {
    const g = new T.Mesh(geo, c === lamp ? lamp : wood);
    if (c !== lamp) {
      const color = new T.Color(c),
        tints = new Float32Array(geo.attributes.position.count * 3);
      for (let i = 0; i < tints.length; i += 3) color.toArray(tints, i);
      geo.setAttribute("color", new T.BufferAttribute(tints, 3));
      g.castShadow = g.receiveShadow = true;
    }
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }
  function box(g, c, x, y, z, w, h, d, r) {
    return solid(g, c, x, y, z, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d));
  }
  function lathe(g, c, x, y, z, r, h, b = r, n = 16) {
    return solid(g, c, x, y, z, new T.CylinderGeometry(r, b, h, n));
  }
  function rod(g, c, a, b, r) {
    const dir = new T.Vector3(...b).sub(new T.Vector3(...a)),
      bar = lathe(g, c, ...a, r, dir.length(), r, 7);
    bar.position.addScaledVector(dir, 0.5);
    bar.quaternion.setFromUnitVectors(up, dir.normalize());
    return bar;
  }
  return { lamp, box, lathe, rod, solid };
}
function screen(kit, f, kind, label, x, y, z, w) {
  const h = w * 0.5625;
  f.box(f.base, ink, x, y, z - 0.061, w + 0.12, h + 0.12, 0.11, 0.041);
  f.box(f.base, gold, x, y - h * 0.5 - 0.034, z, 0.14, 0.009, 0.009);
  kit.display({ id: `show-${kind}`, kind, label, x, y, z, w, h, paint: kind === "gallery" ? frontispiece : undefined });
}
function rearWall(kit, f) {
  const { base, box, lamp } = f;
  box(base, walnut, 0, 1.61, -6.59, 13.35, 3.19, 0.14);
  for (let i = -65; i <= 65; i++) box(base, i % 4 ? oak : ash, i * 0.101, 1.64, -6.49, 0.073, 3.16, 0.09);
  box(base, ink, 0, 3.22, -6.31, 13.32, 0.09, 0.56);
  box(base, lamp, 0, 3.166, -6.09, 13.05, 0.02, 0.03);
  for (const side of [-1, 1]) {
    box(base, ink, side * 4.44, 0.32, -6.22, 3.88, 0.52, 0.44);
    for (let i = -1; i <= 1; i++) {
      const x = side * 4.44 + i * 1.27;
      box(base, jade, x, 0.34, -5.99, 1.25, 0.46, 0.03);
      box(base, gold, x, 0.47, -5.958, 0.32, 0.024, 0.04);
    }
  }
  box(base, ash, 0, 0.617, -6.15, 13.26, 0.073, 0.64, 0.022);
  kit.block(0, -6.28, 13.26, 0.9, 0, 3.22);
  screen(kit, f, "apps", "App collection", -4.42, 1.79, -6.28, 3.14);
  screen(kit, f, "gallery", "On exhibition", 0, 1.86, -6.28, 3.86);
  screen(kit, f, "artifacts", "Review artifacts", 4.42, 1.79, -6.28, 3.14);
}
function exhibition(kit, f, side, art) {
  const { base, box, lamp } = f,
    x = 7.65 * side,
    z = -4.06,
    yaw = -side * Math.PI * 0.5;
  const g = part(base, x, 0, z, yaw);
  for (const i of [-1, 1]) {
    box(g, ink, i * 1.68, 1.36, 0, 0.055, 2.72, 0.078);
    box(g, ink, i * 1.68, 0.031, 0, 0.38, 0.062, 0.63, 0.022);
  }
  box(g, oak, 0, 1.61, 0, 4.02, 1.89, 0.095);
  box(g, ink, 0, 2.68, 0.14, 4.14, 0.06, 0.42);
  box(g, lamp, 0, 2.638, 0.296, 4, 0.025, 0.047);
  for (let i = 0; i < 3; i++) {
    const u = (i - 1) * 1.32,
      index = i + (side === 1 ? 3 : 0);
    box(g, walnut, u, 1.62, 0.06, 1.225, 1.64, 0.073);
    box(g, chalk, u, 1.62, 0.1, 1.178, 1.586, 0.03);
    const geo = new T.PlaneGeometry(1.066, 1.42),
      uv = geo.attributes.uv;
    for (let j = 0; j < 4; j++) uv.setXY(j, (i + uv.getX(j)) / 3, (uv.getY(j) + (side === 1 ? 0 : 1)) / 2);
    const sheet = new T.Mesh(geo, art);
    sheet.position.set(u, 1.62, 0.117);
    g.add(sheet);
    kit.action({
      id: `cut-${index}`,
      kind: "exhibit",
      label: `Exhibit 0${index + 1}`,
      index,
      x: x - side * 0.13,
      y: 1.62,
      z: z + side * u,
      w: 1.2,
      h: 1.62,
      d: 0.075,
      yaw,
    });
  }
  kit.block(x, z, 4.12, 0.54, yaw, 2.71);
}
function bench(kit, { base, box }) {
  box(base, ink, 0, 0.249, -2.59, 3.45, 0.15, 0.56, 0.025);
  for (const x of [-1.38, 1.38]) box(base, walnut, x, 0.12, -2.59, 0.11, 0.24, 0.49, 0.016);
  for (let i = -1; i <= 1; i++) {
    box(base, jade, i * 1.11, 0.393, -2.59, 1.095, 0.166, 0.7, 0.064);
    box(base, 0x428580, i * 1.11, 0.392, -2.59, 1.101, 0.015, 0.705, 0.006);
    kit.seat(`look-${i}`, i * 1.11, 0.476, -2.59, 0);
  }
  kit.block(0, -2.59, 3.45, 0.7, 0, 0.476);
}
function table(kit, { base, box, rod, lathe, lamp }, side) {
  const x = 4.97 * side,
    z = 3.8;
  const g = part(base, x, 0, z);
  box(g, ash, 0, 0.853, 0, 4.38, 0.094, 1.46, 0.024);
  for (let j = 0; j < 11; j++) box(g, oak, 0, 0.8998, (j - 5) * 0.122, 4.33, 0.0008, 0.003);
  box(g, walnut, 0, 0.787, 0, 4.155, 0.056, 1.28);
  for (const i of [-1, 1]) {
    const a = i * 1.72;
    for (const sign of [-1, 1]) {
      box(g, oak, a, 0.399, sign * 0.501, 0.127, 0.853, 0.104, 0.016).rotation.x = -sign * 0.255;
      box(g, ink, a, 0.051, sign * 0.59, 0.147, 0.097, 0.145, 0.012);
    }
    box(g, walnut, a, 0.244, 0, 0.11, 0.104, 1.093);
    rod(g, ink, [a * 0.72, 4.5, 0], [a * 0.72, 2.45, 0], 0.009);
    lathe(g, gold, a * 0.72, 2.67, 0, 0.04, 0.11);
    lathe(g, side === 1 ? jade : vermilion, a * 0.72, 2.54, 0, 0.083, 0.163, 0.329, 32);
    lathe(g, lamp, a * 0.72, 2.454, 0, 0.305, 0.018, 0.305, 32);
  }
  box(g, oak, 0, 0.234, 0, 3.89, 0.137, 0.121);
  kit.block(x, z, 4.38, 1.46, 0, 0.9);
}
function tools({ base, lathe, box, rod }, x, z) {
  lathe(base, jade, x, 1.006, z, 0.105, 0.212, 0.081);
  lathe(base, ink, x, 1.114, z, 0.099, 0.006);
  for (let i = 0; i < 9; i++) {
    const a = (i * tau) / 9,
      b = x + Math.sin(a) * 0.149,
      d = z + Math.cos(a) * 0.148,
      y = 1.215 + (i % 4) * 0.044;
    rod(base, [gold, chalk, vermilion, ash][i % 4], [x, 1, z], [b, y, d], 0.012);
    rod(base, ink, [b, y, d], [b + 0.018 * Math.sin(a), y + 0.038, d + 0.018 * Math.cos(a)], 0.009);
  }
  for (let i = 0; i < 6; i++) {
    const leaf = part(base, x + 0.31, 0.909 + i * 0.014, z + 0.105, i * 0.34 - 0.7);
    box(leaf, [jade, oak, gold, vermilion, ink, chalk][i], 0.133, 0, 0, 0.32, 0.013, 0.073);
    lathe(leaf, ink, 0, 0.008, 0, 0.011, 0.01);
  }
}
function studio(kit, f) {
  const { box, base } = f;
  box(base, ink, 3.62, 1.112, 3.56, 0.1, 0.416, 0.1);
  box(base, ink, 3.62, 0.926, 3.56, 0.53, 0.052, 0.36, 0.021);
  screen(kit, f, "ideas", "Design notebook", 3.62, 1.53, 3.71, 1.31);
  box(base, jade, 3.68, 0.904, 4.118, 1.355, 0.007, 0.62, 0.003);
  box(base, chalk, 3.65, 0.924, 4.04, 0.665, 0.035, 0.228, 0.013);
  for (let i = 0; i < 14; i++)
    for (let j = 0; j < 5; j++)
      box(base, i === 13 ? gold : ink, 3.355 + i * 0.045, 0.946, 3.962 + j * 0.038, 0.041, 0.014, 0.034);
  box(base, chalk, 4.134, 0.928, 4.16, 0.096, 0.052, 0.156, 0.022);
  tools(f, 3.039, 3.26);
}
function brayer({ box, rod, lathe, base }, x, z) {
  const g = part(base, x, 0.97, z, 0.31);
  lathe(g, jade, 0, 0, 0, 0.07, 0.42).rotation.z = tau / 4;
  for (const sign of [-1, 1]) rod(g, ink, [sign * 0.228, 0, 0], [0, 0, 0.18], 0.012);
  rod(g, walnut, [0, 0, 0.145], [0, 0, 0.366], 0.032);
  box(g, gold, 0, 0, 0.18, 0.069, 0.069, 0.024);
}
// A single crank turn feeds one proof under the roller, then the paper is
// lifted away. The carried impression is created on click, not on a timer.
function pressDrive(kit, f, x, map) {
  const { rod, lathe, solid } = f;
  const axle = part(kit.group, x, 1.2, 3.83);
  lathe(axle, walnut, 0, 0, 0, 0.145, 0.917, 0.145, 32).rotation.z = tau / 4;
  for (const sign of [-1, 1]) lathe(axle, gold, 0.411 * sign, 0, 0, 0.147, 0.026, 0.147, 28).rotation.z = tau / 4;
  solid(axle, ink, -0.638, 0, 0, new T.TorusGeometry(0.244, 0.025, 8, 32)).rotation.y = tau / 4;
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6;
    rod(axle, gold, [-0.638, 0, 0], [-0.638, 0.235 * Math.sin(a), 0.235 * Math.cos(a)], 0.014);
  }
  rod(axle, vermilion, [-0.638, 0, 0.244], [-0.772, 0, 0.244], 0.041);
  batch(axle);
  const impression = map.image.cloneNode(false);
  const output = new T.CanvasTexture(impression);
  output.colorSpace = T.SRGBColorSpace;
  const page = new T.Mesh(new T.PlaneGeometry(0.51, 0.68), new T.MeshBasicMaterial({ map: output }));
  page.rotation.x = -tau / 4;
  kit.group.add(page);
  let t = 1;
  page.visible = false;
  return {
    start() {
      impression.getContext("2d").drawImage(map.image, 0, 0);
      output.needsUpdate = true;
      t = 0;
    },
    tick(dt) {
      if (t === 1) return;
      t = Math.min(1, t + dt * 0.79);
      const travel = T.MathUtils.smoothstep(t, 0, 0.72),
        lift = T.MathUtils.smoothstep(t, 0.75, 1);
      axle.rotation.x = travel * tau;
      page.visible = t < 1;
      page.position.set(x, 1.071 + lift * 0.19, 3.49 + travel * 0.676);
      page.scale.set(1 - lift, 1 - lift, 1);
    },
  };
}
function catalogue({ base, box, lathe, rod }, side) {
  const g = part(base, side * 2.217, 0.655, -6.075);
  for (let i = 0; i < 8; i++) {
    const h = 0.176 + 0.026 * (i % 4),
      u = side * (i - 3) * 0.048;
    box(g, [vermilion, jade, ash, chalk][i % 4], u, h / 2, 0.015, 0.046, h, 0.171);
    for (const y of [0.04, h - 0.026]) box(g, ink, u, y, 0.101, 0.036, 0.006, 0.003);
  }
  const x = side * 4.174;
  lathe(g, jade, x, 0.062, 0, 0.134, 0.123, 0.079);
  lathe(g, gold, x, 0.12, 0, 0.139, 0.013);
  lathe(g, walnut, x, 0.13, 0, 0.126, 0.008);
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4,
      u = x + 0.118 * Math.cos(a),
      v = 0.1 * Math.sin(a),
      y = 0.2 + 0.083 * Math.sin(i * 0.58) ** 2;
    rod(g, 0x648646, [x, 0.125, 0], [u, y, v], 0.009);
    lathe(g, i % 2 ? 0x779e55 : 0x8dc676, u, y, v, 0.003, 0.104, 0.041, 6).rotation.z = Math.cos(a);
  }
}
function press(kit, f) {
  const { box, base, lathe } = f,
    proof = proofs(kit),
    x = -4.9;
  const g = part(base, x, 0.9, 3.71);
  box(g, ink, 0, 0.057, 0, 1.18, 0.114, 0.88, 0.035);
  box(g, gold, 0, 0.128, 0, 1.11, 0.035, 0.83, 0.015);
  box(g, jade, 0, 0.691, -0.237, 0.852, 1.12, 0.087, 0.032);
  const page = new T.Mesh(new T.PlaneGeometry(0.765, 1.02), new T.MeshBasicMaterial({ map: proof.map }));
  page.position.set(0, 0.704, -0.191);
  g.add(page);
  for (const side of [-1, 1]) {
    box(g, jade, side * 0.497, 0.212, 0.121, 0.104, 0.396, 0.333, 0.043);
    lathe(g, gold, side * 0.566, 0.331, 0.113, 0.055, 0.123).rotation.z = tau / 4;
  }
  const drive = pressDrive(kit, f, x, proof.map);
  box(g, chalk, 0, 0.156, 0.388, 0.65, 0.019, 0.44);
  for (let j = 0; j < 6; j++) {
    const u = -3.87 + (j % 3) * 0.349,
      v = 3.676 + Math.floor(j / 3) * 0.41;
    kit.action({
      id: `ink-${j}`,
      kind: "inspect",
      label: `Print in ${proof.papers[j]}`,
      x: u,
      y: 1.032,
      z: v,
      w: 0.318,
      h: 0.27,
      d: 0.318,
      run() {
        kit.sound("inspect");
        return proof.changeInk(j);
      },
    });
    lathe(base, ink, u, 1, v, 0.146, 0.2);
    lathe(base, chalk, u, 1, v, 0.148, 0.114);
    lathe(base, [vermilion, jade, 0xa66985, gold, 0x393455, 0x94b397][j], u, 1.118, v, 0.149, 0.041);
  }
  for (let i = 0; i < 4; i++) {
    const plate = part(base, -6.18, 0.935 + 0.07 * i, 3.855, 0.085 * i);
    box(plate, oak, 0, 0, 0, 0.66, 0.069, 0.78, 0.01);
    box(plate, walnut, 0, 0.034, 0, 0.623, 0.006, 0.749);
    for (let j = 0; j < 9; j++)
      box(plate, ash, 0, 0.041, 0.06 * j - 0.23, 0.43 - 0.2 * Math.sin(j * 0.85), 0.012, 0.03);
  }
  tools(f, -6.8, 3.29);
  brayer(f, -3.264, 3.39);
  kit.action({
    id: "plates",
    kind: "inspect",
    label: "Swap woodblock",
    x: -6.18,
    y: 1.04,
    z: 3.855,
    w: 0.78,
    h: 0.29,
    d: 0.86,
    run() {
      kit.sound("paper");
      return proof.changePlate();
    },
  });
  kit.action({
    id: "press",
    kind: "inspect",
    label: "Pull a print to carry",
    x,
    y: 1.54,
    z: 3.68,
    w: 1.55,
    h: 1.27,
    d: 0.98,
    run() {
      kit.sound("print");
      drive.start();
      proof.pull();
    },
  });
  return (dt) => drive.tick(dt);
}
function greenery(kit, { base, rod, lathe, solid }, x, z) {
  lathe(base, chalk, x, 0.354, z, 0.402, 0.699, 0.286, 24);
  lathe(base, walnut, x, 0.705, z, 0.379, 0.024, 0.379, 24);
  lathe(base, jade, x, 0.198, z, 0.332, 0.075, 0.319, 24);
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4,
      h = 1.107 + i * 0.12,
      r = 0.579 - i * 0.032;
    const u = x + Math.cos(a) * r,
      v = z + Math.sin(a) * r;
    rod(base, 0x455736, [x, 0.68, z], [u, h, v], 0.013);
    for (let j = 0; j < 6; j++) {
      const t = 1 - j * 0.079,
        b = a + j * 2.35;
      const leaf = solid(
        base,
        [0x357055, 0x77a14e, 0x285b48, 0xb1c55f][(i + j) % 4],
        x + (u - x) * t + Math.cos(b) * 0.14,
        0.68 + (h - 0.68) * t + 0.079,
        z + (v - z) * t + Math.sin(b) * 0.14,
        new T.SphereGeometry(1, 6, 4),
      );
      leaf.scale.set(0.21, 0.027, 0.091);
      leaf.rotation.order = "YXZ";
      leaf.rotation.y = -b;
      leaf.rotation.z = 0.41;
    }
  }
  kit.block(x, z, 0.8, 0.8);
}
export function gallery(kit) {
  const f = { ...joinery(), base: part(kit.group, 0, 0, 0) };
  const wall = printWall(),
    art = new T.MeshBasicMaterial({ map: wall.map });
  rearWall(kit, f);
  bench(kit, f);
  basin(kit, f);
  for (const side of [-1, 1]) {
    exhibition(kit, f, side, art);
    table(kit, f, side);
    catalogue(f, side);
    greenery(kit, f, 7.944 * side, 5.606);
    greenery(kit, f, 7.942 * side, 2.48);
  }
  const runPress = press(kit, f);
  const turn = projector(kit, f, art);
  const animate = motion(kit, f);
  studio(kit, f);
  lightTable(kit, f);
  batch(f.base);
  const move = mobile(kit);
  return ({ dt, data, reduced }) => {
    move(dt, reduced);
    turn(dt, reduced);
    animate(dt, reduced);
    runPress(reduced ? 2 : dt);
    wall.update(data);
  };
}

// Clamp to the rear lip, outside the flat pinboard and the pendant shade.
function lightTable(kit, { base, box, lamp, lathe }) {
  const x = 5.65,
    z = 3.115,
    y = 1.638;
  const panel = part(base, x, y, z);
  for (const sign of [-1, 1]) {
    box(panel, walnut, sign * 0.853, -0.57, 0, 0.085, 0.363, 0.083, 0.01);
    box(panel, gold, sign * 0.853, -0.716, 0, 0.16, 0.052, 0.104, 0.01);
    box(panel, ink, sign * 1.097, 0, 0, 0.091, 1.207, 0.167, 0.021);
    lathe(panel, gold, sign * 1.17, 0, 0, 0.102, 0.085).rotation.z = Math.PI / 2;
    lathe(panel, vermilion, sign * 1.221, 0, 0, 0.068, 0.026).rotation.z = Math.PI / 2;
  }
  box(panel, jade, 0, 0, -0.018, 2.158, 1.237, 0.138, 0.04);
  box(panel, lamp, 0, 0, 0.06, 2.103, 1.16, 0.03, 0.008);
  const face = new T.Mesh(new T.PlaneGeometry(2.048, 1.12), new T.MeshBasicMaterial({ map: lightboxFace() }));
  face.position.z = 0.076;
  panel.add(face);
  kit.action({
    id: "lightbox",
    kind: "lightbox",
    label: "Review lightbox · G",
    x,
    y,
    z: z + 0.06,
    w: 2.29,
    h: 1.24,
    d: 0.14,
  });
  kit.block(x, z, 2.25, 0.17, 0, 2.26);
}
