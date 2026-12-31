import * as T from "./graphics.js";
import { batch } from "./batch.js";

const ink = 0x333044,
  slate = 0x555366,
  brass = 0xde9961,
  paper = 0xffefcf,
  oak = 0xd9955c,
  teal = 0x347275,
  poppy = 0xe95b40;
const palettes = [
  [poppy, teal],
  [0xf3ac3d, 0x4e667c],
  [0x4ca5a0, 0x37515d],
  [0xe4898a, 0x726183],
  [0x879e5c, 0x35545b],
  [0x9195ce, 0x464370],
];
const up = new T.Vector3(0, 1, 0);
function workshop(seed) {
  let n = 17;
  for (const c of seed) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  const random = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  const [paint, cloth] = palettes[Math.floor(random() * palettes.length)];
  const material = new T.MeshLambertMaterial({ vertexColors: true });
  function mesh(g, c, geo, x, y, z) {
    const color = new T.Color(c),
      rgb = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
    const m = new T.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  }
  function box(g, c, x, y, z, w, h, d, r) {
    return mesh(g, c, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), x, y, z);
  }
  function drum(g, c, x, y, z, r, h, b = r) {
    return mesh(g, c, new T.CylinderGeometry(r, b, h, 16), x, y, z);
  }
  function oval(g, c, x, y, z, w, h, d) {
    const m = mesh(g, c, new T.SphereGeometry(1, 10, 7), x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  function rod(g, c, a, b, r) {
    const v = new T.Vector3(...b).sub(new T.Vector3(...a));
    const m = drum(g, c, ...a, r, v.length());
    m.position.addScaledVector(v, 0.5);
    m.quaternion.setFromUnitVectors(up, v.normalize());
    return m;
  }
  return { box, drum, oval, rod, mesh, paint, cloth, random };
}
function part(g, x, y, z, angle = 0) {
  const p = new T.Group();
  p.position.set(x, y, z);
  p.rotation.y = angle;
  g.add(p);
  return p;
}

function table(g, { box, random, cloth, paint }) {
  box(g, 0xedb67d, 0, 0.717, 0, 1.88, 0.046, 0.85, 0.009);
  box(g, oak, 0, 0.696, 0, 1.865, 0.014, 0.837, 0.006);
  for (let i = 0; i < 64; i++) {
    const w = 0.03 + random() ** 3 * 0.49;
    box(
      g,
      i % 2 ? 0xe6aa70 : 0xf7c68e,
      (random() - 0.5) * (1.83 - w),
      0.74015,
      (random() - 0.5) * 0.825,
      w,
      0.0003,
      0.001 + random() * 0.003,
    );
  }
  box(g, ink, 0, 0.638, -0.25, 1.67, 0.095, 0.075);
  for (const x of [-0.84, 0.84]) {
    box(g, ink, x, 0.347, 0, 0.062, 0.65, 0.117, 0.011);
    box(g, slate, x, 0.565, 0, 0.07, 0.25, 0.126, 0.01);
    box(g, ink, x, 0.034, 0, 0.076, 0.048, 0.722, 0.015);
    for (const z of [-0.31, 0.31]) box(g, slate, x, 0.009, z, 0.055, 0.018, 0.06);
  }
  // Suspended file cabinet with inset pulls.
  box(g, cloth, -0.616, 0.489, 0.057, 0.334, 0.392, 0.57, 0.016);
  for (let i = 0; i < 2; i++) {
    const y = 0.395 + i * 0.187;
    box(g, 0xf1d4aa, -0.616, y, 0.346, 0.316, 0.177, 0.022, 0.007);
    box(g, ink, -0.616, y + 0.051, 0.361, 0.125, 0.014, 0.018, 0.005);
  }
  box(g, cloth, 0.042, 0.742, 0.213, 0.817, 0.003, 0.36, 0.001);
  box(g, paint, 0.403, 0.744, 0.367, 0.05, 0.001, 0.019);
}
function chair(g, { box, drum, oval, cloth, paint }) {
  drum(g, ink, 0, 0.208, 0, 0.037, 0.25);
  drum(g, slate, 0, 0.343, 0, 0.024, 0.11);
  for (let i = 0; i < 5; i++) {
    const leg = part(g, 0, 0, 0, i * Math.PI * 0.4);
    box(leg, ink, 0, 0.088, 0.135, 0.044, 0.035, 0.28, 0.01).rotation.x = 0.145;
    oval(leg, ink, 0, 0.035, 0.26, 0.034, 0.035, 0.033);
  }
  box(g, ink, 0, 0.384, 0, 0.443, 0.079, 0.432, 0.038);
  box(g, cloth, 0, 0.425, 0, 0.47, 0.07, 0.465, 0.035);
  for (const x of [-0.245, 0.245]) {
    box(g, ink, x, 0.51, 0.05, 0.028, 0.25, 0.037, 0.01);
    box(g, slate, x, 0.633, 0, 0.055, 0.035, 0.235, 0.015);
    box(g, ink, x * 0.86, 0.394, 0.05, 0.09, 0.03, 0.038);
  }
  const back = part(g, 0, 0.387, 0.218);
  back.rotation.x = 0.135;
  box(back, ink, 0, 0.27, 0.014, 0.071, 0.566, 0.04, 0.019);
  box(back, ink, 0, 0.373, -0.01, 0.455, 0.431, 0.07, 0.034);
  box(back, cloth, 0, 0.373, -0.044, 0.44, 0.412, 0.094, 0.044);
  for (let i = 0; i < 7; i++) box(back, slate, 0, 0.251 + i * 0.035, 0.028, 0.365, 0.005, 0.004);
  box(back, paint, 0.161, 0.43, 0.029, 0.053, 0.019, 0.006);
}
function monitor(g, { box, rod, paint }) {
  box(g, ink, 0, 0.866, -0.242, 0.24, 0.021, 0.174, 0.009);
  box(g, slate, 0, 1.007, -0.307, 0.075, 0.28, 0.047, 0.02);
  box(g, slate, 0, 1.184, -0.267, 0.793, 0.464, 0.046, 0.019);
  box(g, ink, 0, 1.184, -0.244, 0.811, 0.477, 0.025, 0.012);
  box(g, 0xc6c5ce, 0, 0.956, -0.231, 0.035, 0.003, 0.002);
  box(g, paint, 0.36, 0.957, -0.231, 0.013, 0.003, 0.002);
  box(g, oak, 0, 0.842, -0.23, 0.845, 0.022, 0.255, 0.008);
  for (const x of [-0.38, 0.38]) box(g, ink, x, 0.785, -0.23, 0.025, 0.091, 0.213, 0.006);
  box(g, 0xc7bdd0, 0.161, 0.77, -0.208, 0.211, 0.056, 0.188, 0.015);
  box(g, ink, 0.219, 0.77, -0.113, 0.04, 0.006, 0.004);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) box(g, ink, side * (0.218 + i * 0.012), 1.024, -0.29, 0.005, 0.034, 0.002);
  }
  box(g, ink, 0, 1.162, -0.294, 0.15, 0.113, 0.024, 0.012);
  box(g, paint, 0, 1.22, -0.309, 0.052, 0.008, 0.004);
  rod(g, ink, [0.04, 1.117, -0.285], [0.02, 0.859, -0.339], 0.005);
}
function keycap(col, row, paint) {
  if ((col === 0 && row === 0) || (col === 13 && row === 2)) return paint;
  return col === 0 || col === 13 || row === 4 ? 0xc8b3ad : paper;
}
function keyboard(g, { box, oval, paint }) {
  box(g, ink, 0, 0.752, 0.28, 0.396, 0.016, 0.142, 0.007);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 14; col++) {
      if (row === 4 && col > 3 && col < 10) continue;
      const space = row === 4 && col === 3;
      const c = keycap(col, row, paint);
      box(g, c, (col - 6.5 + (space ? 3 : 0)) * 0.027, 0.765, 0.227 + row * 0.0265, space ? 0.185 : 0.023, 0.01, 0.023);
    }
  }
  oval(g, ink, 0.302, 0.751, 0.264, 0.042, 0.017, 0.064);
  oval(g, paper, 0.302, 0.757, 0.264, 0.04, 0.022, 0.06);
  oval(g, slate, 0.302, 0.777, 0.246, 0.005, 0.006, 0.012);
}
function lamp(g, { rod, drum, paint, random }, side) {
  const x = 0.8 * side,
    top = 0.592 * side,
    height = 1.31 + random() * 0.15;
  drum(g, ink, x, 0.755, -0.285, 0.089, 0.026, 0.095);
  drum(g, paint, x, 0.77, -0.285, 0.076, 0.012, 0.089);
  const base = [x, 0.779, -0.285],
    elbow = [0.87 * side, 1.128, -0.31],
    neck = [top, height, -0.115];
  for (const offset of [-0.019, 0.019]) {
    rod(g, ink, [x + offset, base[1], base[2]], [elbow[0] + offset, ...elbow.slice(1)], 0.008);
    rod(g, paint, [elbow[0], elbow[1] + offset, elbow[2]], [top, height + offset, neck[2]], 0.009);
  }
  for (const [a, b, c] of [base, elbow, neck]) {
    drum(g, ink, a, b, c, 0.028, 0.039).rotation.x = Math.PI / 2;
    drum(g, brass, a, b, c, 0.014, 0.047).rotation.x = Math.PI / 2;
  }
  const shade = part(g, ...neck);
  shade.rotation.z = -side * 0.32;
  shade.rotation.x = -0.29;
  drum(shade, ink, 0, -0.037, 0, 0.039, 0.052);
  drum(shade, paint, 0, -0.1, 0, 0.049, 0.093, 0.111);
  drum(shade, brass, 0, -0.147, 0, 0.112, 0.012);
  const bulb = new T.Mesh(new T.SphereGeometry(1, 20, 10), new T.MeshBasicMaterial());
  bulb.scale.set(0.106, 0.036, 0.106);
  bulb.position.y = -0.153;
  shade.add(bulb);
  return bulb;
}
// A feathered patch of lamplight, no extra shadow pass per seat.
function pool(g, side) {
  const geo = new T.PlaneGeometry(0.82, 0.64, 16, 16);
  const pos = geo.attributes.position,
    colors = [];
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i) / 0.41, pos.getY(i) / 0.32);
    colors.push(1, 0.73, 0.34, Math.max(0, 1 - r * r) ** 2);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
  const m = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({ vertexColors: true, blending: T.AdditiveBlending, transparent: true, depthWrite: false }),
  );
  m.position.set(side * 0.528, 0.741, 0.063);
  m.rotation.x = -Math.PI / 2;
  g.add(m);
  return m;
}
function coffee(g, { drum, mesh, paint, random }) {
  const glaze = random() > 0.5 ? paper : paint;
  drum(g, 0x996447, 0, 0.004, 0, 0.078, 0.007);
  drum(g, glaze, 0, 0.063, 0, 0.058, 0.111, 0.048);
  drum(g, 0x77432e, 0, 0.119, 0, 0.052, 0.002);
  mesh(g, glaze, new T.TorusGeometry(0.032, 0.008, 6, 16), 0.053, 0.065, 0);
  mesh(g, 0xce8350, new T.TorusGeometry(0.042, 0.002, 5, 20), 0, 0.12, 0).rotation.x = Math.PI / 2;
  drum(g, brass, 0, 0.024, 0, 0.051, 0.007);
}
function notebook(g, { box, rod, paint, cloth, random }) {
  box(g, cloth, 0, 0.011, 0, 0.181, 0.02, 0.23, 0.009);
  box(g, paper, 0.004, 0.016, 0, 0.17, 0.019, 0.22);
  box(g, paint, 0, 0.027, 0, 0.181, 0.005, 0.23, 0.002);
  box(g, paper, -0.022, 0.03, -0.061, 0.081, 0.001, 0.041);
  box(g, ink, 0.067, 0.03, 0, 0.009, 0.002, 0.23);
  const pen = part(g, -0.018, 0.036, 0.034, random() * 0.75 + 0.53);
  rod(pen, ink, [0, 0, -0.072], [0, 0, 0.067], 0.006);
  rod(pen, brass, [0, 0, 0.067], [0, 0, 0.081], 0.004);
  rod(pen, brass, [0.005, 0.003, -0.072], [0.005, 0.003, -0.027], 0.003);
}
function shelf(g, { box, paint, cloth, random }) {
  const colors = [paint, ink, brass, cloth, paper, poppy, teal];
  const count = Math.floor(4 + random() * 4);
  for (let i = 0; i < count; i++) {
    const y = 0.081 + 0.053 * random(),
      x = i * 0.039 - 0.11;
    const color = colors[i];
    box(g, color, x, y, 0, 0.037, 2 * y, 0.161, 0.003);
    box(g, color === paper ? ink : paper, x, y * 1.64, 0.081, 0.028, 0.019, 0.002);
    box(g, brass, x, 0.024, 0.081, 0.035, 0.005, 0.002);
    box(g, 0xffefd7, x, 2 * y, -0.002, 0.027, 0.001, 0.151);
  }
}
function plant(g, { oval, drum, rod, random, paint }) {
  const pot = random() > 0.55 ? paint : paper;
  drum(g, pot, 0, 0.077, 0, 0.09, 0.153, 0.066);
  drum(g, pot, 0, 0.144, 0, 0.095, 0.02);
  drum(g, 0x50383c, 0, 0.154, 0, 0.085, 0.005);
  const scale = 0.65 + random() * 0.7;
  for (let i = 0; i < 16; i++) {
    const sprig = part(g, 0, 0.155, 0, 2.4 * i);
    const height = scale * (0.075 + i * 0.013),
      reach = 0.121 - i * 0.005;
    rod(sprig, 0x3e643c, [0, 0, 0], [reach, height, 0], 0.003);
    const leaf = oval(sprig, [0x458161, 0x709e4c, 0x8ab750, 0x4e8753][i % 4], reach, height, 0, 0.078, 0.012, 0.036);
    leaf.rotation.z = i * 0.077 - 0.23;
    leaf.rotation.x = random() - 0.5;
  }
}
function kitten(g, { oval, drum, paint, random }) {
  const fur = random() > 0.5 ? 0xffe7bf : 0xe5a55c;
  oval(g, fur, 0, 0.046, 0, 0.055, 0.049, 0.043);
  oval(g, paint, 0, 0.068, 0, 0.053, 0.011, 0.043);
  oval(g, fur, 0, 0.11, 0, 0.065, 0.049, 0.051);
  for (const sign of [-1, 1]) {
    drum(g, fur, sign * 0.043, 0.151, 0, 0.002, 0.046, 0.026).rotation.z = -sign * 0.19;
    oval(g, ink, sign * 0.026, 0.114, 0.046, 0.005, 0.007, 0.004);
    oval(g, 0xff9384, sign * 0.038, 0.104, 0.04, 0.009, 0.005, 0.003);
    oval(g, paper, sign * 0.029, 0.015, 0.024, 0.021, 0.014, 0.022);
  }
  oval(g, ink, 0, 0.105, 0.051, 0.005, 0.003, 0.003);
  oval(g, brass, 0, 0.063, 0.042, 0.013, 0.013, 0.009);
}
// Pocket rangefinder and knurled lens, left out after a walk.
function camera(g, { box, drum }) {
  box(g, ink, 0, 0.059, 0, 0.176, 0.11, 0.068, 0.012);
  box(g, 0xe7d8b9, 0, 0.103, 0, 0.178, 0.036, 0.069, 0.006);
  box(g, slate, -0.051, 0.105, 0.035, 0.041, 0.019, 0.004);
  box(g, teal, -0.051, 0.105, 0.038, 0.029, 0.014, 0.003);
  drum(g, slate, 0.052, 0.126, 0, 0.016, 0.01);
  for (const [i, color] of [slate, ink, brass, ink, teal].entries()) {
    drum(g, color, 0.009, 0.056, 0.034 + i * 0.012, [0.049, 0.045, 0.044, 0.042, 0.03][i], 0.015).rotation.x =
      Math.PI / 2;
  }
}
function sketch(g, { box, paint, cloth, random }) {
  box(g, cloth, 0, 0.003, 0, 0.289, 0.005, 0.211);
  for (const side of [-1, 1]) {
    const page = part(g, 0.07 * side, 0.009, 0);
    box(page, paper, 0, 0, 0, 0.138, 0.01, 0.199);
    box(page, paint, -0.019, 0.006, -0.074, 0.07, 0.001, 0.009);
    for (let i = 0; i < 9; i++) {
      const width = 0.039 + random() * 0.072;
      box(page, i === 4 ? paint : slate, width / 2 - 0.055, 0.006, -0.051 + i * 0.015, width, 0.001, 0.002);
    }
  }
}
function dressing(g, tools, side) {
  const { random } = tools;
  const opposite = -side;
  const rear = part(g, 0.696 * opposite, 0.741, -0.256, -opposite * 0.14);
  const greenery = random() > 0.47;
  if (greenery) plant(rear, tools);
  else shelf(rear, tools);
  const right = part(g, 0.713 * side, 0.741, 0.189, -side * (0.17 + random() * 0.32));
  if (random() > 0.61) sketch(right, tools);
  else notebook(right, tools);
  coffee(part(g, 0.566 * opposite, 0.741, 0.151, -opposite * 0.4), tools);
  if (random() > 0.55) kitten(part(g, side * 0.486, 0.741, -0.096, -side * 0.54), tools);
  const front = part(g, 0.795 * opposite, 0.741, 0.192, -opposite * 0.48);
  if (greenery) camera(front, tools);
  else if (random() > 0.27) plant(front, tools);
}
export function furniture(seedString, screenTexture) {
  const group = new T.Group(),
    desk = part(group, 0, 0, 0),
    seat = part(group, 0, 0, 0.7);
  const tools = workshop(seedString),
    side = tools.random() > 0.5 ? 1 : -1;
  table(desk, tools);
  monitor(desk, tools);
  keyboard(desk, tools);
  dressing(desk, tools, side);
  chair(seat, tools);
  const bulb = lamp(desk, tools, side);
  batch(desk);
  batch(seat);
  const light = pool(group, side);
  const screen = new T.Mesh(new T.PlaneGeometry(0.78, 0.43875), new T.MeshBasicMaterial({ map: screenTexture }));
  screen.position.set(0, 1.19, -0.23);
  group.add(screen);
  function update(seconds, working, away = 0) {
    bulb.material.color.set(working ? 0xfff7ba : 0xb2a39e);
    light.visible = !!working;
    light.material.opacity = 0.45 + 0.025 * Math.sin(seconds * 2);
    // Roll straight back to clear the armrests before swiveling to the side.
    const swivel = T.MathUtils.smoothstep(away, 0.37, 0.98);
    seat.position.x = 0.568 * swivel;
    seat.position.z =
      0.7 + 0.377 * T.MathUtils.smoothstep(away, 0, 0.46) - 0.222 * T.MathUtils.smoothstep(away, 0.79, 1);
    seat.rotation.y = swivel * 0.51;
  }
  update(0, false);
  return { group, update };
}
