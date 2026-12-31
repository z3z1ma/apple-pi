import { sections } from "./promenade-plan.js";
import * as T from "./graphics.js";
// Camera-facing side of the canal, built in the same instance batch as
// the rest of the town. Keep the central sightline low for the snow peak.
const steel = 0x343750,
  wood = 0x633745,
  red = 0xca3728,
  light = 0xffe3a1,
  brass = 0xe99843;
function span(box, z) {
  // Parabolic pedestrian arch, with a clear opening from bank to bank.
  const top = (x) => 5.97 - 0.0149 * x * x;
  for (let i = -20; i < (z > 0 ? 11 : 20); i++) {
    const x = i - 54.875,
      y = (top(i) + top(i + 1)) / 2,
      angle = Math.atan(top(i + 1) - top(i)),
      w = 1.01 / Math.cos(angle);
    box(x, y, z, w, 0.4, 3.14, wood, angle);
    for (const side of [-1, 1]) {
      const edge = z + side * 1.54;
      box(x, y - 0.24, edge, w, 0.35, 0.25, red, angle);
      box(x, y - 0.39, edge, w, 0.1, 0.28, steel, angle);
      box(x, y + 0.71, edge, w, 0.093, 0.1, red, angle);
      box(x, y + 1.23, edge, w, 0.16, 0.18, red, angle);
      box(x - 0.5, top(i) + 0.68, edge, 0.125, 1.35, 0.125, red);
      if (i % 5 === 0) finial(box, x - 0.5, top(i), edge);
    }
  }
  for (const sign of [-1, 1]) {
    const x = -55.375 + sign * 11;
    box(x, 1.8, z, 1, 4.25, 3.19, wood);
    box(x, 0.34, z, 1.33, 1.46, 3.44, steel);
    box(x, 3.62, z, 1.44, 0.41, 3.43, red);
    if (z > 0 && sign > 0) continue;
    box(x + sign * 3.1, 1.16, z, 0.62, 3.12, 3.14, wood);
    box(x + sign * 1.5, 2.54, z, 0.35, 3.51, 2.97, wood, -sign * 1.04);
  }
}
function finial(box, x, y, z) {
  box(x, y + 0.86, z, 0.23, 1.7, 0.23, wood);
  box(x, y + 1.71, z, 0.26, 0.19, 0.26, brass);
  box(x, y + 1.88, z, 0.13, 0.23, 0.13, light);
}
function streetLamp(box, z) {
  box(-66, 0.32, z, 0.34, 0.5, 0.34, steel);
  box(-66, 1.21, z, 0.107, 2.2, 0.107, steel);
  box(-66, 2.39, z, 0.38, 0.56, 0.38, light);
  box(-66, 2.69, z, 0.63, 0.118, 0.63, steel);
  box(-66, 2.805, z, 0.36, 0.125, 0.36, steel);
  box(-66, 2.92, z, 0.128, 0.15, 0.128, brass);
  box(-66, 2.11, z, 0.46, 0.102, 0.46, steel);
  box(-66, 2.01, z, 0.25, 0.134, 0.25, red);
  for (const side of [-1, 1]) box(-65.82, 2.39, z + side * 0.176, 0.058, 0.54, 0.049, wood);
  if (z < 76) box(-66, 0.77, z + 4, 0.079, 0.082, 8, steel);
}
// Position, stories, and shutter phase are shared by geometry and reflection.
const inns = [
  [-12.8, 2],
  [12.8, 1],
  [-21.8, 1],
  [21.8, 2],
  [-32, 2],
  [32, 2],
  [-39.5, 1],
  [39.5, 2],
  [-47, 2],
  [47, 1],
];
function lit(k, i) {
  return (i + k) % 3 !== 0;
}
// A pair of barley-coloured silhouettes behind one occupied screen.
function guests(box, z, y) {
  for (const s of [-1, 1]) {
    const a = z + s * 0.274;
    box(-69.324, y - 0.485, a, 0.012, 0.47, 0.375, 0x895454);
    box(-69.324, y - 0.18, a - s * 0.047, 0.012, 0.246, 0.227, 0x6c4042);
    box(-69.324, y - 0.091, a, 0.013, 0.18, 0.236, 0x603e46);
  }
}
function curtain(box, z, k) {
  const ink = [0x154b54, 0x923536, 0x364465, 0x756199, 0xc77b38][k % 5];
  box(-68.21, 2.556, z, 0.079, 0.072, 3.75, steel);
  for (let j = -2; j <= 2; j++) {
    const a = z + j * 0.698;
    box(-68.21, 2.223, a, 0.049, 0.683, 0.664, ink);
    box(-68.184, 1.961, a, 0.026, 0.034, 0.659, 0xf9dbad);
    if (j % 2) continue;
    box(-68.182, 2.24, a, 0.019, 0.224, 0.205, 0xf6d7ad);
    box(-68.166, 2.24, a, 0.019, 0.142, 0.131, ink);
    box(-68.144, 2.24, a, 0.01, 0.062, 0.067, 0xf5cba2);
  }
}
function hanging(box, x, y, z, glow) {
  box(x, y, z, 0.205, 0.807, 0.205, steel);
  for (const s of [-1, 1]) {
    box(x, y + s * 0.327, z, 0.311, 0.065, 0.311, wood);
    box(x, y + s * 0.302, z, 0.346, 0.046, 0.346, brass);
  }
  for (let i = -3; i <= 3; i++) {
    const w = 0.47 - i * i * 0.012;
    box(x, y + i * 0.082, z, w, 0.076, w, glow);
  }
  box(x, y, z, 0.312, 0.55, 0.312, glow);
}
function windows(box, y, z, k) {
  const o = 0x443447;
  box(-69.5, y, z, 0.16, 2.56, 6.7, wood);
  for (let i = -2; i <= 2; i++) {
    const a = z + i * 1.27;
    const paper = lit(k, i) ? 0xffc47c : 0x8d6770;
    box(-69.39, y + 0.09, a, 0.12, 1.8, 1.12, paper);
    for (let j = -1; j <= 1; j++) box(-69.32, y + 0.09, a + j * 0.29, 0.05, 1.86, 0.039, o);
  }
  const occupied = lit(k, 1) ? 1 : 0;
  guests(box, z + occupied * 1.27, y);
  for (const j of [-1, 1]) {
    box(-69.3, y + 0.09 + j * 0.36, z, 0.065, 0.054, 6.58, o);
    box(-69.25, y, z + j * 3.25, 0.25, 2.64, 0.21, wood);
    box(-69.3, y + j * 0.994, z, 0.21, 0.108, 6.59, wood);
  }
  box(-68.97, y - 1.23, z, 1.56, 0.19, 6.86, wood);
  box(-68.26, y - 0.5, z, 0.12, 0.11, 6.83, wood);
  for (let i = -9; i <= 9; i++) box(-68.26, y - 0.89, z + i * 0.37, 0.075, 0.8, 0.075, wood);
}
function inn(box, z, floors, k) {
  const h = 2.67 * floors + 0.38;
  const plaster = [0xe5c4a2, 0xca8c75, 0xe3c6b0, 0x976b64][k % 4];
  box(-72.5, h / 2 - 0.12, z, 6, h + 0.4, 6.74, plaster);
  for (let f = 0; f < floors; f++) windows(box, 1.86 + f * 2.67, z, f + k);
  for (const side of [-1, 1]) {
    box(-72.5 + side * 1.77, h + 0.54, z, 3.88, 0.28, 7.27, steel, -side * 0.33);
    box(-72.5 + side * 1.43, h + 0.19, z, 3.04, 1.09, 6.68, plaster, -side * 0.33);
    box(-69.06, h - 0.12, z + side * 3.17, 1.27, 0.11, 0.12, wood);
  }
  // Timber ends, ridge tiles, and a projecting slatted sunshade.
  for (const sign of [-1, 1]) {
    const end = z + sign * 3.392;
    for (const x of [-75.26, -73.6, -71.7, -69.69]) box(x, h * 0.51, end, 0.14, h, 0.09, wood);
    box(-72.5, h - 0.2, end, 6.2, 0.17, 0.16, wood);
    box(-72.5, 1.05, end, 6, 0.12, 0.15, wood);
    if (floors === 2) box(-72.5, 3.12, end, 6, 0.15, 0.15, wood);
    box(-72.5, h + 1.28, end + sign * 0.28, 0.45, 0.4, 0.18, steel);
    for (const x of [-73.87, -71.43]) {
      box(x, 1.88, end, 1.36, 1.24, 0.13, wood);
      box(x, 1.88, end, 1.13, 1.046, 0.15, 0x8d6770);
      for (let a = -2; a <= 2; a++) box(x + a * 0.206, 1.88, end, 0.045, 1.06, 0.18, wood);
      box(x, 2.57, end, 1.73, 0.132, 0.74, steel);
    }
  }
  box(-72.5, h + 1.22, z, 0.38, 0.29, 7.51, steel);
  box(-69, h - 0.08, z, 2.1, 0.17, 7.25, steel, -0.19);
  if (floors === 2) box(-69, 2.99, z, 2.1, 0.17, 7.05, steel, -0.19);
  curtain(box, z, k);
  for (const offset of [-2.47, 2.47]) hanging(box, -68.32, 2.37, z + offset, 0xff461c);
}
function landing(box, sign) {
  const x = -44.75;
  if (sign < 0) {
    box(-39.8, -0.187, sign * 65, 10, 0.61, 30, 0x6b6373);
    box(-43.4, -0.13, sign * 45.4, 3.69, 0.44, 10.67, 0x767381);
  } else {
    box(-44.41, -0.85, 59, 0.82, 1.8, 42, 0x78717e);
    // The south arch lands on the elevated gatehouse of the lock.
    box(-45.4, 1.8, 58, 2.44, 5, 4.1, 0x925b52);
    box(-45.4, 4.56, 58, 2.58, 0.42, 4.39, steel);
    box(-45.4, 5.7, 58, 2.28, 2, 3.93, wood);
    box(-45.4, 6.82, 58, 2.72, 0.38, 4.3, steel);
    for (let i = -2; i <= 2; i++) box(-44.22, 5.75, 58 + i * 0.65, 0.12, 1, 0.51, light);
  }
  for (let z = 32; z <= 76; z += 2) {
    if (Math.abs(z - 58) < 4) continue;
    box(x, 0.574, sign * z, 0.106, 0.92, 0.106, steel);
    box(x, 0.981, sign * z, 0.145, 0.081, 0.145, brass);
    if (z % 6 === 2) {
      box(x, 1.27, sign * z, 0.086, 1.39, 0.086, steel);
      box(x, 1.95, sign * z, 0.309, 0.495, 0.309, light);
      box(x, 2.23, sign * z, 0.519, 0.08, 0.519, steel);
      box(x, 2.319, sign * z, 0.36, 0.114, 0.36, steel);
    }
  }
  for (const h of [0.513, 0.88]) {
    box(x, h, sign * 43, 0.057, 0.069, 22, steel);
    box(x, h, sign * 69, 0.057, 0.069, 14, steel);
  }
  if (sign < 0)
    for (let lane = -3; lane <= 3; lane++) box(-40.31, -0.214, sign * (46 + lane * 0.92), 2.7, 0.027, 0.42, 0xf6e2c1);
}
const anchor = (i) => 4.67 - 0.0149 * (i * 1.44) ** 2 - 0.23 * Math.abs(Math.sin((i * Math.PI) / 4));
function festoon(box) {
  for (let i = -2; i <= 2; i++) {
    const d = i * 4.08,
      x = -55.375 + d - 1.62,
      mouth = 4.4 - 0.0149 * d * d,
      pin = 5.79 - 0.0149 * (x + 55.375) ** 2;
    box(x, (mouth + pin) / 2, 55.87, 0.038, pin - mouth, 0.042, wood);
    box(x, pin, 56.28, 0.14, 0.105, 1.17, brass);
  }
  // Lanterns descend with the arch, on short scalloped spans.
  for (let i = -8; i <= 8; i++) {
    const x = -55.375 + i * 1.44,
      y = anchor(i),
      z = -56.09;
    if (i < 8) {
      const rise = anchor(i + 1) - y;
      box(x + 0.72, y + 0.483 + rise / 2, z, Math.hypot(1.44, rise), 0.047, 0.052, steel, Math.atan2(rise, 1.44));
    }
    const pin = 5.725 - 0.0149 * (x + 55.375) ** 2;
    box(x, (y + 0.35 + pin) / 2, z, 0.044, pin - y - 0.35, 0.044, steel);
    box(x, pin, z - 0.21, 0.127, 0.18, 0.715, brass);
    hanging(box, x, y, z, i % 3 ? 0xff5626 : light);
  }
}
// A pair of arched culverts behind each turning basin. Alternating
// voussoirs follow the same curve as the silhouette cut into the wall.
function basin(box, s) {
  const z = 78.68 * s;
  box(-55.375, 0.612, 79.5 * s, 21.25, 2.1, 1.4, 0x76697a);
  box(-55.375, 1.74, 79.5 * s, 21.25, 0.174, 1.71, 0xcbb6ab);
  for (let i = -2; i <= 2; i++) {
    const x = -55.375 + i * 4.9;
    box(x, 1.21, z, 0.448, 3.02, 0.421, 0x948385);
    box(x, 2.74, z, 0.619, 0.18, 0.561, steel);
    box(x, 3.068, z, 0.369, 0.546, 0.405, light);
    box(x, 3.39, z, 0.728, 0.14, 0.665, steel);
    box(x, 3.54, z, 0.394, 0.21, 0.374, brass);
  }
  for (const h of [2.14, 2.49]) box(-55.375, h, z, 20, 0.12, 0.16, wood);
  for (const dir of [-1, 1]) {
    const x = -55.375 + dir * 2.45;
    for (let j = -8; j <= 8; j++) {
      const height = 0.36 + Math.sqrt(1.26 ** 2 - (j * 0.145) ** 2);
      box(x + j * 0.145, (height - 0.34) / 2, z, 0.166, height + 0.34, 0.28, 0x171e2c);
    }
    for (let j = 0; j <= 12; j++) {
      const a = (j * Math.PI) / 12;
      box(x + 1.32 * Math.cos(a), 0.21 + 1.32 * Math.sin(a), z, 0.31, 0.327, 0.42, j % 2 ? 0xb8a3a2 : 0xd6c4ae, a);
    }
  }
}
function sluice(box) {
  // The tide sits lower than the canal. Sea-facing piers and shut gates
  // belong to the same culverts as the archways on the basin side.
  box(-55.375, -0.2, 80.1, 21.26, 3.13, 0.27, 0x655563);
  for (let i = -2; i <= 2; i++) {
    const x = -55.375 + 4.9 * i;
    box(x, -0.05, 80.25, 0.74, 3.72, 0.64, 0x756573);
    box(x, 1.76, 80.25, 0.93, 0.25, 0.86, 0xc5ad97);
    box(x, 0.12, 80.61, 0.36, 2.9, 0.17, wood);
    for (const h of [-0.41, 0.56, 1.39]) box(x, h, 80.69, 0.42, 0.121, 0.18, brass);
  }
  for (const dir of [-1, 1]) {
    const x = -55.375 + dir * 2.45;
    box(x, -0.18, 80.26, 3.97, 2.74, 0.1, 0x2f354b);
    for (let j = -7; j <= 7; j++) box(x + j * 0.24, -0.24, 80.35, 0.209, 2.45, 0.11, wood);
    for (const y of [-0.29, 0.77]) box(x, y, 80.45, 3.62, 0.24, 0.15, red);
    for (const j of [-1, 1]) box(x + j * 1.6, 0.21, 80.55, 0.1, 2.02, 0.13, brass);
  }
  for (let i = -12; i < 0; i++) box(-66.37 + i * 0.87, -0.54, 80.02, 0.82, 1.16, 0.32, i % 2 ? 0x726272 : 0x827782);
}
export function river(box) {
  for (const x of [-66, -44.75]) {
    box(x, -0.17, 0, 0.9, 0.5, 160, 0x73737f);
    box(x, 0.114, 0, 1.08, 0.108, 160, 0xcdbdb2);
  }
  box(-72, -0.16, 0, 12, 0.48, 160, 0x665965);
  // A low planting bed anchors the foreground thickets. A return bank
  // beyond each bridge keeps the canal from ending at a building face.
  box(-67, 0.064, 0, 1.85, 0.23, 110, 0x324540);
  for (let i = -52; i <= 52; i++) box(-65.52, -0.075, i, 0.12, 0.297, 0.97, i % 3 === 0 ? 0x766678 : 0x59556a);
  for (let z = -76; z <= 76; z += 8) streetLamp(box, z);
  for (const side of [-1, 1]) {
    span(box, side * 58);
    landing(box, side);
    basin(box, side);
  }
  sluice(box);
  festoon(box);
  for (const [k, [z, floors]] of inns.entries()) inn(box, z, floors, k);
}

// A strip of facade ink, sampled along reflected rays instead of drawing
// the town a second time. R is timber, G is occupied paper windows.
export function reflections() {
  const paper = document.createElement("canvas");
  paper.width = 2048;
  paper.height = 256;
  const c = paper.getContext("2d");
  c.translate(1024, 256);
  c.scale(16, -16);
  for (const [k, [z, floors]] of inns.entries()) {
    c.fillStyle = "#ff0000";
    c.fillRect(z - 3.55, 0, 7.1, floors * 2.67 + 0.64);
    c.fillStyle = "#ffff00";
    for (let f = 0; f < floors; f++) reflectWindows(c, z, k, f);
  }
  c.translate(0, 8);
  c.fillStyle = "#f00000";
  c.fillRect(-30, 0.31, 60, 0.4);
  c.fillRect(-30, 1.39, 60, 0.14);
  for (const [z] of sections) {
    c.fillRect(z - 0.13, 0, 0.26, 1.61);
    c.fillStyle = "#ffff00";
    c.fillRect(z - 0.13, 1.61, 0.26, 0.22);
    c.fillStyle = "#f00000";
  }
  c.beginPath();
  c.arc(0, 2.62, 1.61, 0, 2 * Math.PI);
  c.lineWidth = 0.25;
  c.strokeStyle = "#ff0000";
  c.stroke();
  for (const z of [-5.65, 5.25, 10.7]) {
    c.fillStyle = "#ee0000";
    c.fillRect(z - 2, 0.7, 4, 3.24);
    c.fillStyle = "#ffff00";
    c.fillRect(z - 1.63, 2.6, 3.26, 0.54);
    for (const s of [-1, 1]) c.fillRect(z + s * 1.59 - 0.21, 1.82, 0.42, 0.67);
  }
  return new T.CanvasTexture(paper);
}
function reflectWindows(c, z, k, f) {
  for (let j = -2; j <= 2; j++) if (lit(k + f, j)) c.fillRect(z + j * 1.27 - 0.51, 1.05 + f * 2.67, 1.02, 1.71);
}
export function halos(group, weather) {
  const points = [];
  for (let z = -76; z <= 76; z += 8) points.push(-65.91, 2.39, z);
  for (const [z] of inns) for (const offset of [-2.47, 2.47]) points.push(-68.2, 2.37, z + offset);
  for (const sign of [-1, 1]) {
    for (let i = -15; i <= (sign > 0 ? 10 : 15); i += 5) points.push(-55.375 + i, 7.85 - 0.0149 * i * i, 56.4 * sign);
  }
  for (let i = -8; i <= 8; i++) points.push(-55.375 + i * 1.44, anchor(i), -55.94);
  const plane = new T.PlaneGeometry(),
    geo = new T.InstancedBufferGeometry();
  geo.setIndex(plane.index);
  geo.setAttribute("position", plane.attributes.position);
  geo.setAttribute("lamp", new T.InstancedBufferAttribute(new Float32Array(points), 3));
  const mesh = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      uniforms: weather,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `attribute vec3 lamp;varying vec2 disc;varying vec3 color;
    void main(){vec4 p=modelViewMatrix*vec4(lamp,1.);
    bool bridge=abs(lamp.z)>56.&&lamp.y>5.;
    color=(lamp.x< -68. || (lamp.z< -55.8&&lamp.z> -56.))?vec3(1.,.23,.055):vec3(1.,.57,.178);
    p.xy+=position.xy*(bridge?1.74:3.64);p.z+=.35;
    disc=position.xy*2.;gl_Position=projectionMatrix*p;}`,
      fragmentShader: `varying vec2 disc;varying vec3 color;uniform float night,rain;
    void main(){float r=length(disc);float haze=exp(-5.*r)+.14*(1.-smoothstep(0.,1.,r));
    gl_FragColor=vec4(color,haze*(.62+.23*rain)*smoothstep(.18,.74,night));}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  group.add(mesh);
}

// Dyed cotton carp: one painted relief mask on five different bolts.
// Build each scale from overlapping crescents; reserve the pupil, rim and
// paper-white strokes irrespective of the ground colour.
function printCarp() {
  const cloth = document.createElement("canvas");
  cloth.width = 768;
  cloth.height = 256;
  const c = cloth.getContext("2d");
  const eye = (x, y, r, col) => {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = col;
    c.fill();
  };
  c.beginPath();
  c.moveTo(4, 46);
  c.bezierCurveTo(210, -39, 446, 74, 569, 80);
  c.quadraticCurveTo(670, 83, 762, 12);
  c.lineTo(696, 129);
  c.lineTo(762, 245);
  c.quadraticCurveTo(667, 176, 569, 176);
  c.bezierCurveTo(446, 182, 210, 293, 4, 210);
  c.closePath();
  c.clip();
  c.fillStyle = "#dd0000";
  c.fillRect(0, 0, 768, 256);
  for (let x = 242; x < 580; x += 37) {
    for (let y = (x % 2) * 42 - 35; y < 315; y += 84) {
      eye(x, y, 47, "#330000");
      eye(x, y, 43, "#ffb500");
      eye(x, y, 37, "#f00000");
      eye(x, y, 29, "#990000");
      eye(x, y, 24, "#ee0000");
    }
  }
  for (let i = -3; i <= 3; i++) {
    c.beginPath();
    c.moveTo(603, 128 + i * 13);
    c.lineTo(750, 128 + i * 28);
    c.strokeStyle = "#ffbd00";
    c.lineWidth = 7;
    c.stroke();
  }
  eye(79, 128, 154, "#ffb000");
  eye(79, 128, 143, "#9e0000");
  eye(79, 128, 133, "#ff0000");
  eye(113, 107, 66, "#610000");
  eye(113, 107, 58, "#ffff00");
  eye(113, 107, 47, "#00ffed");
  eye(113, 107, 38, "#080000");
  eye(99, 93, 13, "#ffff00");
  c.fillStyle = "#ffff00";
  c.fillRect(4, 0, 14, 256);
  c.fillRect(30, 0, 6, 256);
  return new T.CanvasTexture(cloth);
}
export function streamers(group, weather) {
  const cloth = new T.PlaneGeometry(1, 1, 30, 4);
  const pigment = new T.ShaderMaterial({
    uniforms: { ...weather, print: { value: printCarp() } },
    side: T.DoubleSide,
    vertexShader: `uniform float time;
      varying vec2 dye;varying vec3 thread;
      void main(){
        dye=uv;
        float wind=time*3.7-uv.x*7.+float(gl_InstanceID)*1.7;
        vec3 p=position;
        p.z+=uv.x*.39*sin(wind);
        p.y+=uv.x*(.19*cos(wind*.89)+.15*sin(time*1.76)-.28);
        p.x+=uv.x*(.018*cos(wind)+.027*cos(wind*1.42));
        thread=instanceColor*(.93+.09*sin(wind)-.15*abs(p.y));
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,1.);
      }`,
    fragmentShader: `uniform sampler2D print;uniform float rain,night,dusk;
      varying vec2 dye;varying vec3 thread;
      void main(){
        vec4 ink=texture2D(print,dye);if(ink.a<.38)discard;
        vec3 c=mix(thread*ink.r,vec3(1.,.945,.78),ink.g);
        c=mix(c,vec3(1.,.66,.116),ink.b);
        c*=mix(vec3(1.),vec3(1.18,.8,.65),dusk*(1.-rain));
        c*=mix(vec3(1.),vec3(.68,.66,.77),night);
        gl_FragColor=vec4(c,1.);
      }`,
  });
  const carp = new T.InstancedMesh(cloth, pigment, 5);
  const colors = [0x14717e, 0xd8333c, 0x264780, 0xebb432, 0xbc4365];
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 4.08;
    carp.setMatrixAt(i, new T.Matrix4().makeScale(3.27, 1.16, 1).setPosition(x - 55.375, 4.8 - 0.0149 * x * x, 55.87));
    carp.setColorAt(i, new T.Color(colors[i]).convertLinearToSRGB());
  }
  carp.raycast = () => {};
  group.add(carp);
}
