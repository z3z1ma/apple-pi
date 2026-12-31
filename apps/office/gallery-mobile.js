import * as T from "./graphics.js";

// A suspended school of dyed paper carp. Each row of scales is a ring of
// folded facets; the belly, pleats and cords travel as one rigid mobile.
const tau = Math.PI * 2;
const dyes = [
  [0xd83620, 0xff7932, 0xffbd55, 0xffefd1],
  [0x153c50, 0x1a7775, 0x6dcdc1, 0xfff1ca],
  [0xf19c2f, 0xffdd87, 0xfff3d5, 0xfffaf2],
];
function profile(t, a) {
  const bulge = Math.pow(Math.sin(t * Math.PI), 0.58) * (1.3 - t * 0.7);
  return [1 - 2 * t, Math.sin(a) * bulge * 0.36 + t * t * 0.17, 0.25 * bulge * Math.cos(a) - 0.45 * t * t];
}
function scales(tri, dye) {
  const n = 20;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 12; j++) {
      const a = (tau * j) / 12,
        b = (tau * (j + 1)) / 12;
      const p = profile(i / n, a),
        q = profile(i / n, b),
        r = profile((i + 1) / n, a),
        s = profile((i + 1) / n, b);
      const color = Math.floor((1 - Math.sin((a + b) / 2)) * 1.8);
      const accent = i > 6 && i % 2 === 0 && j % 2 === 0;
      tri(p, q, r, dye[color]);
      tri(q, s, r, dye[accent ? Math.min(3, color + 1) : color]);
    }
}
function pleats(tri, dye, root, end) {
  for (let i = 0; i < 12; i++) tri(root, end(i / 12), end((i + 1) / 12), dye[(i % 2) + 1]);
}
function features(tri, dye, sign) {
  pleats(tri, dye, [0.35, 0, sign * 0.21], (t) => [
    0.1 - 0.55 * t,
    -0.27 - 0.13 * Math.sin(t * 3.14),
    sign * (0.29 + 0.24 * Math.sin(t * 3.14)) - 0.09 * t,
  ]);
  // Concentric, slightly offset paper eye discs on the curved cheek.
  for (const [x, y, r, c, lift] of [
    [0.63, 0.042, 0.095, 0xfff7cd, 0],
    [0.647, 0.046, 0.064, 0x192538, 0.009],
    [0.66, 0.067, 0.018, 0xffffff, 0.017],
  ]) {
    const eye = (a, size) => {
      const u = x + size * Math.cos(a),
        v = y + size * Math.sin(a);
      return [u, v, sign * (0.231 - (u - 0.63) * 0.34 - v * 0.09 + lift) - 0.015];
    };
    for (let i = 0; i < 14; i++) tri(eye(0, 0), eye((i * tau) / 14, r), eye(((i + 1) * tau) / 14, r), c);
  }
}
function carp(positions, colors, i, n) {
  const angle = (i * tau) / n,
    dye = dyes[i % 3],
    radius = i % 2 ? 1.6 : 2.36;
  const scale = i % 2 ? 0.44 : 0.71,
    y = i % 2 ? 3.47 : 2.84 + Math.cos(angle) * 0.18;
  const rotate = new T.Matrix4().makeRotationY(angle);
  const tint = new T.Color(),
    point = new T.Vector3();
  function tri(a, b, c, color) {
    tint.setHex(color);
    for (const [x, v, z] of [a, b, c]) {
      point.set(scale * x, y + scale * v, radius + scale * z).applyMatrix4(rotate);
      positions.push(point.x, point.y, point.z);
      colors.push(tint.r, tint.g, tint.b);
    }
  }
  scales(tri, dye);
  for (const sign of [-1, 1]) {
    features(tri, dye, sign);
    pleats(tri, dye, [-0.82, 0.128, -0.37], (t) => [
      -1.15 - 0.36 * t,
      0.17 + sign * (0.1 + t * 0.33),
      -0.55 - 0.23 * t,
    ]);
  }
  pleats(tri, dye, [0.3, 0.31, -0.06], (t) => [0.19 - 0.94 * t, 0.49 - 0.3 * t, -0.08 - 0.26 * t]);
  const top = (4.39 - y) / scale;
  tri([0, top, -0.1], [0, 0.28, -0.1], [0.012, 0.28, -0.1], 0x7f5940);
  tri([0, top, -0.1], [0.012, top, -0.1], [0.012, 0.28, -0.1], 0x7f5940);
  return { anchor: new T.Vector3(0, y, radius - 0.1).applyMatrix4(rotate), scale, angle };
}
export function mobile(kit) {
  const positions = [],
    colors = [];
  const fish = Array.from({ length: 10 }, (_, i) => carp(positions, colors, i, 10));
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const school = new T.Mesh(
    geo,
    new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, emissive: 0x422011 }),
  );
  school.castShadow = true;
  kit.group.add(school);
  let target = 0.115,
    speed = target,
    auto = true;
  // Small moving targets leave clear sight lines to the screens through
  // the school, including when the camera is above the player's shoulder.
  const targets = fish.map(({ anchor, scale, angle }, i) =>
    kit.action({
      id: `current-${i}`,
      kind: "inspect",
      label: () => (target ? "Still the paper carp" : "Set the carp in motion"),
      x: anchor.x,
      y: anchor.y,
      z: anchor.z,
      yaw: angle,
      w: 2.2 * scale,
      h: 0.92 * scale,
      d: 0.81 * scale,
      run() {
        auto = false;
        target = target ? 0 : 0.115;
        kit.sound("chime");
      },
    }),
  );
  return (dt, reduced) => {
    if (auto) target = reduced ? 0 : 0.115;
    speed = reduced ? target : T.MathUtils.damp(speed, target, 3, dt);
    school.rotation.y += speed * dt;
    school.updateWorldMatrix(true, false);
    for (let i = 0; i < targets.length; i++) {
      const hit = targets[i];
      hit.center.copy(fish[i].anchor).applyMatrix4(school.matrixWorld);
      hit.x = hit.center.x;
      hit.z = hit.center.z;
      hit.yaw = fish[i].angle + school.rotation.y + kit.group.rotation.y;
    }
  };
}

// The mobile is reflected below by a woven seigaiha roundel. Draw the
// pattern once, then let the same daylight as the floor fall across it.
function roundel() {
  const el = document.createElement("canvas");
  el.width = el.height = 1024;
  const c = el.getContext("2d");
  c.fillStyle = "#12444a";
  c.fillRect(0, 0, 1024, 1024);
  for (let row = 0; row < 23; row++)
    for (let i = -1; i <= 8; i++) {
      const x = i * 148 + (row % 2) * 74,
        y = row * 54 + 24;
      c.beginPath();
      c.arc(x, y, 83, Math.PI, 2 * Math.PI);
      c.fillStyle = ["#235f60", "#20595f", "#236265"][(i + row + 3) % 3];
      c.fill();
      c.strokeStyle = "#79a799";
      c.lineWidth = 2.7;
      for (let r = 13; r < 85; r += 14) {
        c.beginPath();
        c.arc(x, y, r, Math.PI, 2 * Math.PI);
        c.stroke();
      }
    }
  for (const [radius, width, color] of [
    [492, 43, "#1a3e46"],
    [484, 6, "#efb16c"],
    [471, 3, "#f8d9a0"],
    [500, 3, "#f8d9a0"],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.arc(512, 512, radius, 0, tau);
    c.stroke();
  }
  for (let i = 0; i < 1024; i += 3) {
    c.fillStyle = "#0c252634";
    c.fillRect(i, 0, 1, 1024);
    c.fillRect(0, i, 1024, 1);
  }
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
export function basin(kit, f) {
  const mat = new T.Mesh(new T.CircleGeometry(2.345, 96), new T.MeshLambertMaterial({ map: roundel() }));
  mat.rotation.x = -tau / 4;
  mat.position.set(0, 0.009, 0.38);
  mat.receiveShadow = true;
  kit.group.add(mat);
  for (const r of [1.556, 2.289]) {
    f.solid(f.base, 0x9e663a, 0, 4.383, 0, new T.TorusGeometry(r, 0.023, 6, 80)).rotation.x = tau / 4;
  }
}
