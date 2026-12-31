import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { experiences } from "./places.js";
import { paint, place } from "./architecture-kit.js";

const ink = 0x202932,
  black = 0x111a21,
  jade = 0x1b7472,
  oak = 0xe3a268,
  ivory = 0xffefcc,
  brass = 0xeab15d,
  red = 0xf55530;
const tau = Math.PI * 2;
const { label, key } = experiences.theatre;

function enamel(c) {
  c.fillStyle = "#152e35";
  c.fillRect(0, 0, 960, 144);
  c.fillStyle = "#ed5732";
  c.beginPath();
  c.arc(880, 72, 52, 0, tau);
  c.fill();
  c.fillStyle = "#fff6db";
  c.textAlign = "center";
  c.font = "bold 76px sans-serif";
  c.fillText(key, 880, 98);
  c.font = "bold 74px Georgia, serif";
  c.fillText(label, 459, 97, 661);
  // Six blades of the iris.
  c.translate(63, 72);
  for (let i = 0; i < 6; i++) {
    c.rotate(tau / 6);
    c.fillStyle = i % 2 ? "#ffbc5c" : "#ed5732";
    c.beginPath();
    c.moveTo(-19, -8);
    c.lineTo(-21, -37);
    c.lineTo(18, -37);
    c.lineTo(-2, -8);
    c.fill();
  }
}
function shadows(stand) {
  const map = paint(128, 128, (c) => {
    const shade = c.createRadialGradient(64, 64, 11, 64, 64, 64);
    shade.addColorStop(0, "#34101891");
    shade.addColorStop(1, "#34101800");
    c.fillStyle = shade;
    c.fillRect(0, 0, 128, 128);
  });
  const material = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  for (const [x, y, z, w, d] of [
    [0, 0.004, 0, 2.52, 1.3],
    [0.207, 0.941, 0, 1.22, 0.93],
    [-0.596, 0.941, 0, 0.57, 0.61],
  ]) {
    const pool = new T.Mesh(new T.PlaneGeometry(w, d), material);
    pool.position.set(x, y, z);
    pool.rotation.x = -tau / 4;
    stand.add(pool);
  }
}
function cart(g, { box, lathe, rod }) {
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      const x = 0.765 * s,
        z = 0.332 * t;
      lathe(g, ink, x, 0.082, z, 0.082, 0.056, 0.082, 22).rotation.x = tau / 4;
      lathe(g, brass, x, 0.082, z, 0.035, 0.064).rotation.x = tau / 4;
      lathe(g, ink, x, 0.178, z, 0.034, 0.093);
    }
    rod(g, brass, [s * 0.72, 0.46, 0.406], [s * 0.72, 0.46, 0.45], 0.017);
    rod(g, brass, [s * 0.52, 0.46, 0.406], [s * 0.52, 0.46, 0.45], 0.017);
    box(g, brass, s * 0.62, 0.46, 0.45, 0.25, 0.041, 0.042, 0.014);
  }
  box(g, ink, 0, 0.526, 0, 1.74, 0.628, 0.813, 0.042);
  box(g, jade, 0, 0.526, 0, 1.765, 0.567, 0.832, 0.035);
  box(g, ink, 0, 0.574, 0.414, 1.709, 0.016, 0.01);
  box(g, ink, 0, 0.413, 0.414, 0.012, 0.31, 0.01);
  const enamelPlate = new T.MeshBasicMaterial({ map: paint(960, 144, enamel) });
  for (const side of [-1, 1]) {
    const panel = place(g, 0, 0.707, side * 0.423, side === 1 ? 0 : Math.PI);
    box(panel, brass, 0, 0, 0, 1.426, 0.226, 0.027, 0.013);
    const sign = new T.Mesh(new T.PlaneGeometry(1.397, 0.209), enamelPlate);
    sign.position.z = 0.015;
    panel.add(sign);
  }
  box(g, brass, 0, 0.848, 0, 1.81, 0.028, 0.887, 0.013);
  box(g, oak, 0, 0.9, 0, 1.86, 0.08, 0.96, 0.032);
}

// The mounted transparencies are cut from the same atlas as the wall edition.
function slides(g, { box, lamp }, art) {
  const viewer = place(g, -0.596, 0.94, 0, 0.13);
  box(viewer, ink, 0, 0.057, -0.07, 0.486, 0.114, 0.393, 0.022);
  const bed = place(viewer, 0, 0.225, -0.006);
  bed.rotation.x = -0.624;
  box(bed, jade, 0, 0, 0, 0.496, 0.496, 0.065, 0.022);
  box(bed, lamp, 0, 0, 0.034, 0.454, 0.454, 0.012);
  for (let i = 0; i < 4; i++) {
    const slide = place(bed, ((i % 2) - 0.5) * 0.218, (0.5 - Math.floor(i / 2)) * 0.218, 0.05);
    box(slide, ivory, 0, 0, 0, 0.208, 0.208, 0.02, 0.006);
    box(slide, red, -0.068, 0.082, 0.011, 0.032, 0.008, 0.003);
    const frame = new T.PlaneGeometry(0.162, 0.115),
      uv = frame.attributes.uv;
    for (let k = 0; k < 4; k++)
      uv.setXY(k, ((i % 3) + 0.05 + 0.9 * uv.getX(k)) / 3, (1 - Math.floor(i / 3) + 0.26 + 0.49 * uv.getY(k)) / 2);
    const image = new T.Mesh(frame, art);
    image.position.z = 0.011;
    slide.add(image);
  }
}

function housing(g, { box, lathe, lamp }) {
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) lathe(g, ink, 0.29 * s, 0.025, 0.213 * t, 0.046, 0.05);
    for (let i = 0; i < 13; i++) box(g, ink, s * 0.38, 0.237, i * 0.03 - 0.219, 0.008, 0.098, 0.016);
  }
  box(g, ink, 0, 0.08, 0, 0.732, 0.08, 0.605, 0.028);
  box(g, red, 0, 0.131, 0, 0.766, 0.092, 0.64, 0.035);
  box(g, ivory, 0, 0.24, 0, 0.762, 0.189, 0.636, 0.043);
  box(g, ink, 0, 0.337, 0, 0.742, 0.038, 0.616, 0.018);
  box(g, ink, -0.153, 0.224, 0.317, 0.343, 0.143, 0.015, 0.007);
  for (let i = 0; i < 9; i++) box(g, 0x596569, i * 0.017 - 0.297, 0.224, 0.327, 0.006, 0.102, 0.006);
  for (const [x, r, col] of [
    [-0.098, 0.043, brass],
    [-0.001, 0.034, red],
  ]) {
    lathe(g, col, x, 0.224, 0.346, r, 0.05, r, 24).rotation.x = tau / 4;
    box(g, ivory, x + 0.005, 0.238, 0.372, 0.007, 0.024, 0.004).rotation.z = -0.35;
  }
  lathe(g, lamp, -0.05, 0.274, 0.325, 0.009, 0.008).rotation.x = tau / 4;
}

function power(g, { box, solid, lathe }) {
  box(g, ink, -0.167, 0.23, -0.318, 0.256, 0.124, 0.016, 0.008);
  box(g, red, -0.081, 0.23, -0.335, 0.036, 0.068, 0.029, 0.006).rotation.x = -0.15;
  for (let i = 0; i < 13; i++) box(g, ink, 0.015 + i * 0.024, 0.231, -0.318, 0.011, 0.11, 0.009);
  box(g, black, -0.18, 0.229, -0.352, 0.105, 0.072, 0.062, 0.013);
  const lead = new T.CubicBezierCurve3(
    new T.Vector3(-0.18, 0.229, -0.38),
    new T.Vector3(-0.18, 0.229, -0.57),
    new T.Vector3(-0.105, 0.148, -0.536),
    new T.Vector3(-0.105, 0.012, -0.536),
  );
  solid(g, black, 0, 0, 0, new T.TubeGeometry(lead, 16, 0.012, 8));
  lathe(g, brass, -0.105, 0.006, -0.536, 0.04, 0.012);
  lathe(g, black, -0.105, 0.013, -0.536, 0.023, 0.008);
}

const step = tau / 48;
function tray(g, { lathe, box, solid }) {
  const drum = place(g, -0.026, 0.356, -0.038);
  lathe(drum, black, 0, 0.018, 0, 0.362, 0.036, 0.349, 64);
  lathe(drum, ink, 0, 0.09, 0, 0.183, 0.156, 0.183, 48);
  lathe(drum, brass, 0, 0.166, 0, 0.151, 0.012, 0.151, 48);
  lathe(drum, black, 0, 0.173, 0, 0.127, 0.011, 0.127, 48);
  lathe(drum, ink, 0, 0.185, 0, 0.059, 0.031, 0.059, 24);
  box(drum, ivory, 0, 0.204, 0, 0.084, 0.021, 0.016, 0.007);
  for (let i = 0; i < 48; i++) {
    const slot = place(drum, 0, 0, 0, step * i);
    box(slot, ink, 0, 0.094, 0.265, 0.011, 0.12, 0.169);
    if (i % 4 !== 3) {
      const film = place(slot, 0, 0, 0, step / 2);
      box(film, [ivory, 0xd9b598, ivory, ink, red, jade][i % 6], 0, 0.109, 0.264, 0.01, 0.145, 0.148);
    }
    if (i % 4 === 0) box(slot, i === 0 ? red : ivory, 0, 0.15, 0.355, 0.017, 0.029, 0.012);
  }
  for (const y of [0.047, 0.139])
    solid(drum, black, 0, y, 0, new T.TorusGeometry(0.351, 0.013, 6, 64)).rotation.x = tau / 4;
  return batch(drum);
}

function optics(g, { lathe, box }) {
  const lens = place(g, 0.19, 0.213, 0.309);
  function ring(c, z, r, d) {
    lathe(lens, c, 0, 0, z, r, d, r, 40).rotation.x = tau / 4;
  }
  ring(black, 0.047, 0.139, 0.094);
  ring(brass, 0.091, 0.142, 0.024);
  ring(ink, 0.166, 0.129, 0.132);
  for (let i = 0; i < 36; i++) {
    const rib = place(lens, 0, 0, 0.163);
    rib.rotation.z = (tau * i) / 36;
    box(rib, black, 0, 0.13, 0, 0.012, 0.01, 0.1);
  }
  ring(brass, 0.237, 0.136, 0.023);
  ring(ink, 0.265, 0.138, 0.045);
  ring(black, 0.288, 0.122, 0.006);
  ring(0x66888a, 0.292, 0.106, 0.004);
  const map = paint(256, 256, (c) => {
    const glass = c.createRadialGradient(106, 102, 15, 128, 128, 129);
    for (const [at, color] of [
      [0, "#fff"],
      [0.52, "#fff8cc"],
      [0.71, "#ffb147"],
      [0.86, "#972f30"],
      [1, "#15576d"],
    ])
      glass.addColorStop(at, color);
    c.fillStyle = glass;
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = "#fffad7";
    c.beginPath();
    c.ellipse(61, 60, 31, 10, -0.7, 0, tau);
    c.fill();
  });
  const glass = new T.Mesh(new T.CircleGeometry(0.101, 40), new T.MeshBasicMaterial({ map }));
  glass.position.z = 0.295;
  lens.add(glass);
  return place(lens, 0, 0, 0.296);
}

function lamplight(lens) {
  // Fade towards both the mouth and the silhouette so the light reads as haze,
  // not a bright plastic cone laid over the face of the projector.
  const beam = new T.Mesh(
    new T.CylinderGeometry(0.32, 0.077, 1.6, 32, 1, true),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      forceSinglePass: true,
      vertexShader: `varying vec3 eye,n;
        varying float travel;
        void main(){
          vec4 p=modelViewMatrix*vec4(position,1.);
          travel=uv.y; eye=-p.xyz; n=normalMatrix*normal;
          gl_Position=projectionMatrix*p;
        }`,
      fragmentShader: `varying vec3 eye,n;
        varying float travel;
        void main(){
          float glow=abs(dot(normalize(eye),normalize(n)));
          float edge=smoothstep(.01,.53,glow);
          float falloff=(1.-travel)*exp(-2.6*travel);
          gl_FragColor=vec4(1.,.79,.43,.33*edge*falloff);
        }`,
    }),
  );
  beam.rotation.x = tau / 4;
  beam.position.z = 0.8;
  lens.add(beam);
  const particles = [];
  for (let i = 1; i <= 42; i++) {
    const z = (1.34 * i) / 43,
      r = (0.062 + z * 0.132) * Math.sqrt(((i * 17) % 41) / 41);
    particles.push(new T.Vector3(Math.sin(i * 2.4) * r, Math.cos(i * 2.4) * r, z));
  }
  const dust = new T.Points(
    new T.BufferGeometry().setFromPoints(particles),
    new T.PointsMaterial({ color: 0xffefbc, size: 0.008, transparent: true, opacity: 0.77, depthWrite: false }),
  );
  lens.add(dust);
  return dust;
}

export function projector(kit, f, art) {
  const x = -3.92,
    z = -1.54;
  const stand = place(f.base, x, 0, z);
  cart(stand, f);
  shadows(stand);
  slides(stand, f, art);
  const body = place(stand, 0.207, 0.94, 0, 0.72);
  housing(body, f);
  power(body, f);
  const dust = lamplight(optics(body, f));
  // Keep the turning drum separate from the rigid gallery batch.
  const axle = place(kit.group, x + body.position.x, body.position.y, z + body.position.z, body.rotation.y);
  const drum = tray(axle, f);
  kit.block(x, z, 1.86, 0.96, 0, 1.511);
  kit.action({
    kind: "theatre",
    id: "theatre",
    label: `${label} · ${key}`,
    x,
    y: 0.86,
    z,
    w: 1.86,
    h: 1.32,
    d: 0.96,
  });
  let time = 0;
  return (dt, reduced) => {
    if (reduced) return;
    time += dt;
    const cycle = time / 4;
    drum.rotation.y = (Math.floor(cycle) + T.MathUtils.smoothstep(cycle % 1, 0.92, 1)) * step;
    dust.rotation.z = time * 0.18;
  };
}
