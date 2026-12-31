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
  for (let i = -20; i < 20; i++) {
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
function windows(box, y, z, k) {
  const o = 0x443447;
  box(-69.5, y, z, 0.16, 2.56, 6.7, wood);
  for (let i = -2; i <= 2; i++) {
    const a = z + i * 1.27;
    const paper = lit(k, i) ? 0xffc47c : 0x8d6770;
    box(-69.39, y + 0.09, a, 0.12, 1.8, 1.12, paper);
    for (let j = -1; j <= 1; j++) box(-69.32, y + 0.09, a + j * 0.29, 0.05, 1.86, 0.039, o);
  }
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
  for (const offset of [-2.47, 2.47]) {
    box(-68.32, 2.41, z + offset, 0.22, 0.78, 0.22, steel);
    box(-68.32, 2.37, z + offset, 0.39, 0.49, 0.39, 0xff461c);
    box(-68.32, 2.37, z + offset, 0.37, 0.61, 0.37, 0xff4d2e);
  }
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
    box(-55.375, 0.04, side * 79.5, 21.25, 0.88, 1.4, 0x66596a);
    box(-55.375, 0.53, side * 79.5, 21.25, 0.13, 1.6, 0xcbb6ab);
  }
  for (const [k, [z, floors]] of inns.entries()) inn(box, z, floors, k);
}

// A strip of facade ink, sampled along reflected rays instead of drawing
// the town a second time. R is timber, G is occupied paper windows.
export function reflections() {
  const paper = document.createElement("canvas");
  paper.width = 2048;
  paper.height = 128;
  const c = paper.getContext("2d");
  c.translate(1024, 128);
  c.scale(16, -16);
  for (const [k, [z, floors]] of inns.entries()) {
    c.fillStyle = "#ff0000";
    c.fillRect(z - 3.55, 0, 7.1, floors * 2.67 + 0.64);
    c.fillStyle = "#ffff00";
    for (let f = 0; f < floors; f++) reflectWindows(c, z, k, f);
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
    for (let i = -15; i <= 15; i += 5) points.push(-55.375 + i, 7.85 - 0.0149 * i * i, 56.4 * sign);
  }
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
    color=lamp.x< -68.?vec3(1.,.23,.055):vec3(1.,.57,.178);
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
