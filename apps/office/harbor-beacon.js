import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

const tau = 2 * Math.PI,
  ink = 0x263844,
  teal = 0x287171,
  copper = 0xb06342,
  brass = 0xffc363,
  ivory = 0xffeed0;
const x = -33,
  z = 104;

// Staggered courses of limewashed brick, with two broad daymarks.
function masonry(c, r) {
  for (let j = 0; j < 64; j++) {
    const red = Math.abs(j - 12.5) < 5 || Math.abs(j - 35.5) < 5;
    const y = j * 16;
    c.fillStyle = red ? "#a54439" : "#c3b0a3";
    c.fillRect(0, y, 1024, 16);
    for (let i = -1; i < 32; i++) {
      const a = (i + (j % 2) * 0.5) * 32;
      c.fillStyle = red ? "#de4737" : "#fff5dc";
      c.fillRect(a + 0.5, y + 1, 31, 15);
      c.fillStyle = `rgba(115,69,48,${r() * 0.09})`;
      c.fillRect(a + 0.5, y + 1, 31, 15);
    }
  }
  for (let j = 0; j < 15000; j++) {
    c.fillStyle = j % 2 ? "#60281912" : "#fff7dd22";
    c.fillRect(1024 * r(), 1024 * r(), r() * 3 + 1, r() * 18 + 1);
  }
  const shade = c.createLinearGradient(0, 0, 0, 1024);
  for (const [stop, color] of [
    [0, "#4d20268a"],
    [0.07, "#baa68e00"],
    [0.87, "#faf5e500"],
    [1, "#7a523971"],
  ])
    shade.addColorStop(stop, color);
  c.fillStyle = shade;
  c.fillRect(0, 0, 1024, 1024);
}
function entry(g) {
  // Painted sea-green door with brass porthole and knocker.
  g.box(x, 1.26, z - 2.36, 1.83, 2.52, 0.51, ink);
  g.box(x, 1.25, z - 2.61, 1.55, 2.43, 0.08, brass);
  for (let i = -4; i <= 4; i++) g.box(x + i * 0.16, 1.21, z - 2.665, 0.154, 2.35, 0.05, i % 2 ? teal : 0x256668);
  for (const y of [0.19, 1.06, 2.28]) g.box(x, y, z - 2.718, 1.39, 0.142, 0.078, 0x1c4e57);
  for (const s of [-1, 1]) {
    g.box(x + s * 0.865, 1.23, z - 2.624, 0.16, 2.43, 0.2, ivory);
    for (const y of [0.23, 2.32]) g.box(x + s * 0.865, y, z - 2.644, 0.232, 0.18, 0.25, copper);
  }
  for (const [d, w, c] of [
    [2.72, 0.79, ink],
    [2.75, 0.715, brass],
    [2.78, 0.565, 0x163340],
  ])
    g.round(x, 1.69, z - d, w, 0.074, w, c, 0, Math.PI / 2);
  for (let k = 0; k < 8; k++) {
    const a = (k * tau) / 8;
    g.facet(x + 0.327 * Math.cos(a), 1.69 + 0.327 * Math.sin(a), z - 2.79, 0.04, 0.04, 0.027, copper);
  }
  g.glow(x, 1.69, z - 2.81, 0.33, 0.336, 0.024);
  for (const a of [0, Math.PI / 2]) g.box(x, 1.69, z - 2.83, 0.47, 0.032, 0.024, ink, 0, 0, a);
  g.round(x + 0.51, 1.06, z - 2.811, 0.118, 0.12, 0.118, brass, 0, Math.PI / 2);
  for (const [y, w, h, d, c] of [
    [2.49, 2.13, 0.164, 0.6, teal],
    [2.61, 2.28, 0.095, 0.74, brass],
    [2.69, 2.33, 0.125, 0.84, ink],
  ])
    g.box(x, y, z - 2.42, w, h, d, c);
  g.block(x, z - 2.53, 2.33, 0.64, 0, 2.78);
  g.shine(x, z - 2.95, 3.8);
}
function windowBay(g, a, h) {
  const pos = (r) => [x + Math.sin(a) * r, z + Math.cos(a) * r];
  const radius = 2.46 - h * 0.065;
  for (const [offset, w, height, c] of [
    [0, 1.09, 1.78, ivory],
    [0.102, 0.85, 1.54, ink],
  ]) {
    const [u, v] = pos(radius + offset);
    g.box(u, h, v, w, height, 0.21, c, a);
  }
  const [u, v] = pos(radius + 0.21);
  g.glow(u, h, v, 0.57, 1.247, 0.034, 0xffffff, a);
  for (const dy of [-0.23, 0.23]) g.box(u, h + dy, v, 0.679, 0.057, 0.082, teal, a);
  g.box(u, h, v, 0.055, 1.29, 0.074, teal, a);
  for (const s of [-1, 1]) g.box(u, h + s * 0.85, v, 1.22, 0.158, 0.421, teal, a);
}
function tower(g) {
  const map = paint(1024, 1024, (c) => masonry(c, g.r));
  const shaft = g.form(new T.CylinderGeometry(1.58, 2.46, 13.6, 48), new T.MeshLambertMaterial({ map }));
  shaft(x, 6.8, z, 1, 1, 1);
  g.ao(x, z, 9, 9);
  for (const [y, w, h, c] of [
    [0.244, 5.26, 0.5, ink],
    [0.53, 5.31, 0.11, copper],
    [0.636, 5.1, 0.128, ivory],
    [13.24, 3.49, 0.42, teal],
    [13.56, 3.92, 0.23, ink],
    [13.79, 4.62, 0.29, teal],
    [13.98, 5.16, 0.14, brass],
    [14.14, 5.37, 0.18, ink],
  ])
    g.drum(x, y, z, w, h, w, c);
  for (let i = 0; i < 8; i++) windowBay(g, (i * tau) / 8, [5.25, 8.25, 11.19, 5.25, 8.25, 11.19, 5.25, 8.25][i]);
  entry(g);
}
function parapet(g) {
  const steps = 24;
  for (let i = 0; i < steps; i++) {
    const a = (tau * i) / steps,
      s = Math.sin(a),
      c = Math.cos(a);
    g.round(x + s * 2.55, 14.75, z + c * 2.55, 0.071, 1.19, 0.071, ink);
    for (const h of [0.42, 1.02]) {
      const mid = a + Math.PI / steps;
      g.box(
        x + Math.sin(mid) * 2.53,
        14.23 + h,
        z + Math.cos(mid) * 2.53,
        0.701,
        0.074,
        0.063,
        h > 0.5 ? brass : ink,
        mid,
      );
    }
    if (i % 2) continue;
    g.box(x + s * 1.31, 15.81, z + c * 1.31, 0.134, 2.47, 0.13, ink, a);
    g.box(x + s * 2.045, 13.415, z + c * 2.045, 0.145, 1.18, 0.16, teal, a, 0.75);
  }
}
function lanternRoom(g) {
  for (const [y, d, h, c] of [
    [14.52, 2.93, 0.62, teal],
    [14.84, 3.05, 0.096, brass],
    [15.78, 2.72, 0.081, ink],
    [16.86, 2.86, 0.22, brass],
    [17.035, 3.68, 0.168, teal],
    [17.15, 3.47, 0.091, ink],
    [18.22, 0.65, 0.37, teal],
    [18.79, 0.079, 1.09, ink],
  ])
    g.drum(x, y, z, d, h, d, c);
  const dome = g.form(new T.SphereGeometry(1, 32, 10, 0, tau, 0, Math.PI / 2), new T.MeshLambertMaterial());
  dome(x, 17.16, z, 1.62, 1.05, 1.62, 0xc34c31);
  dome(x, 19.27, z, 0.169, 0.235, 0.169, brass);
  for (let i = 0; i < 12; i++) {
    const a = (i * tau) / 12;
    g.round(x + Math.sin(a) * 1.604, 17.26, z + Math.cos(a) * 1.604, 0.043, 0.193, 0.045, copper);
  }
  parapet(g);
  // Stacked prismatic rings turn the light into a Fresnel drum.
  const glass = g.form(new T.CylinderGeometry(0.48, 0.5, 1, 24), new T.MeshBasicMaterial());
  for (let i = -6; i <= 6; i++) {
    const w = 2.33 - i * i * 0.014;
    glass(x, 15.81 + i * 0.142, z, w, 0.147, w, i % 2 ? 0xffc260 : 0xfff5c7);
  }
}
function haze(c) {
  const grad = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [p, k] of [
    [0, "#fffdeb"],
    [0.12, "#ffefacdc"],
    [0.35, "#ffbc5477"],
    [1, "#ec935700"],
  ])
    grad.addColorStop(p, k);
  c.fillStyle = grad;
  c.fillRect(0, 0, 256, 256);
}
function beam(c) {
  // Alpha tapers in both axes, with a tighter, cooler core.
  const grad = c.createLinearGradient(0, 0, 0, 256);
  for (const [p, k] of [
    [0, "#ffe28e00"],
    [0.29, "#ffdc7ebb"],
    [0.5, "#fffdf0"],
    [0.71, "#ffdc7ebb"],
    [1, "#ffe28e00"],
  ])
    grad.addColorStop(p, k);
  c.fillStyle = grad;
  c.fillRect(0, 0, 512, 256);
  const fade = c.createLinearGradient(0, 0, 512, 0);
  fade.addColorStop(0, "#fffffff7");
  fade.addColorStop(0.34, "#ffffff70");
  fade.addColorStop(1, "#ffffff00");
  c.globalCompositeOperation = "destination-in";
  c.fillStyle = fade;
  c.fillRect(0, 0, 512, 256);
}
function sweep(g) {
  const opts = { transparent: true, depthWrite: false, blending: T.AdditiveBlending };
  const glow = new T.Sprite(new T.SpriteMaterial({ ...opts, map: paint(256, 256, haze) }));
  const geo = new T.PlaneGeometry();
  for (let i = 0; i < 4; i++) {
    const u = geo.attributes.uv.getX(i);
    geo.attributes.position.setXYZ(i, 0, (geo.attributes.uv.getY(i) - 0.5) * (2.6 + u * 17), 0.86 + u * 78);
  }
  const ray = new T.Mesh(geo, new T.MeshBasicMaterial({ ...opts, map: paint(512, 256, beam), side: T.DoubleSide }));
  glow.position.set(x, 15.8, z);
  ray.position.copy(glow.position);
  g.group.add(glow, ray);
  return ({ time, night, rain, eye }) => {
    const a = (time * tau) / 10,
      s = Math.sin(a),
      c = Math.cos(a);
    ray.rotation.y = a;
    ray.material.opacity = 0.056 + 0.27 * night + 0.115 * rain;
    const u = eye.x - x,
      v = eye.z - z;
    const flash = Math.max(0, (s * u + c * v) / Math.max(1, Math.hypot(u, v))) ** 64;
    glow.position.set(x + s * 1.382, 15.8, z + c * 1.382);
    glow.scale.setScalar(6 + night * 4 + flash * 9);
    glow.material.opacity = 0.39 + night * 0.45 + flash * 0.46;
  };
}
export function lighthouse(g) {
  const drum = g.form(new T.CylinderGeometry(0.5, 0.5, 1, 36), new T.MeshLambertMaterial());
  const tools = { ...g, drum };
  tower(tools);
  lanternRoom(tools);
  const ring = fogBell(g),
    light = sweep(g);
  return (frame) => {
    ring(frame);
    light(frame);
  };
}

// A hinged ship's bell just off the jamb. Match both strokes and let
// the clapper settle independently of frame rate, even after a tab switch.
function fogBell(g) {
  const u = x + 1.46,
    v = z - 2.53;
  g.box(u, 2.12, v + 0.35, 0.15, 0.13, 0.96, ink);
  g.box(u, 1.936, v + 0.685, 0.261, 0.787, 0.211, teal);
  g.box(u, 1.938, v + 0.497, 0.067, 0.56, 0.084, brass, 0, -0.787);
  g.block(u, v + 0.16, 0.67, 0.82, 0, 2.211);
  const profile = [
    [0, 0],
    [0.085, 0],
    [0.087, -0.087],
    [0.16, -0.13],
    [0.185, -0.172],
    [0.197, -0.349],
    [0.239, -0.461],
    [0.292, -0.492],
    [0.293, -0.526],
    [0.261, -0.526],
    [0.199, -0.47],
    [0.163, -0.358],
    [0.14, -0.18],
    [0, -0.18],
  ];
  const shell = new T.Mesh(
    new T.LatheGeometry(
      profile.reverse().map(([r, h]) => new T.Vector2(r, h)),
      24,
    ),
    new T.MeshPhongMaterial({ color: brass, specular: 0xffda95, shininess: 17, emissive: 0x6b3312 }),
  );
  const pull = new T.Mesh(
    new T.LatheGeometry(
      [
        [0.021, -0.125],
        [0.021, -0.451],
        [0.074, -0.515],
        [0.07, -0.568],
        [0.02, -0.608],
        [0.021, -0.93],
        [0.047, -0.954],
        [0.042, -1.022],
        [0, -1.047],
      ]
        .reverse()
        .map(([r, h]) => new T.Vector2(r, h)),
      12,
    ),
    new T.MeshLambertMaterial({ color: copper }),
  );
  shell.position.set(u, 2.066, v);
  pull.position.copy(shell.position);
  g.group.add(shell, pull);
  let start = -Infinity;
  g.action({
    id: "fogbell",
    kind: "inspect",
    label: "Ring the lighthouse bell",
    x: u,
    y: 1.55,
    z: v,
    w: 0.747,
    h: 1.25,
    d: 0.632,
    run() {
      const now = performance.now();
      if (now - start < 900) return;
      start = now;
      g.sound("fogbell");
    },
  });
  return ({ reduced }) => {
    if (start === -Infinity) return;
    const t = (performance.now() - start) / 1000;
    const second = t >= 0.53;
    const h = second ? t - 0.53 : t;
    const strength = t > 2.5 ? 0 : Math.exp(-h * 2.86);
    const impulse = (second ? -1 : 1) * strength;
    shell.rotation.z = reduced ? 0 : impulse * 0.188 * Math.sin(12 * h);
    pull.rotation.z = reduced ? 0 : impulse * 0.267 * Math.cos(17 * h);
    shell.material.emissiveIntensity = 1 + strength * 3;
    if (!strength) start = -Infinity;
  };
}
