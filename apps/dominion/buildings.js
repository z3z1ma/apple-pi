import { T } from "./graphics.js";

// Each plan bakes to one painted shell and (optionally) one moving assembly.
const plans = new Map();
// Nearest-sampled palette: unlit, warm glass, opal, ruby. One material in daylight or moonlight.
const lights = new T.DataTexture(
  new Uint8Array([0, 0, 0, 255, 172, 65, 8, 255, 5, 138, 121, 255, 196, 5, 24, 255]),
  4,
  1,
);
lights.needsUpdate = true;
const pi = Math.PI,
  tau = pi * 2;
const v = (xyz) => new T.Vector3(...xyz);

export function building(kind, enemy = false) {
  const key = `${kind}:${enemy}`;
  if (!plans.has(key)) plans.set(key, architecture(kind, enemy));
  const group = new T.Group();
  const paint = new T.MeshPhongMaterial({
    vertexColors: true,
    emissive: 0xffffff,
    emissiveMap: lights,
    shininess: 20,
    specular: 0x36261b,
  });
  for (const { geometry, move } of plans.get(key)) {
    const mesh = new T.Mesh(geometry, paint);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    if (move) {
      group.userData.animate = (t) => move(mesh, t);
      group.userData.animate(0);
    }
  }
  return group;
}

function architecture(kind, enemy) {
  const [ivory, sand, shadow, ink, sea, jade, gold, sun, red, glow, cloth, wood] = enemy
    ? [
        0x574465, 0x37243e, 0x210f24, 0x130e25, 0x8e113e, 0xf5354e, 0xce7649, 0xffc56d, 0xff204a, 0xff4266, 0xff5364,
        0x5d3042,
      ]
    : [
        0xffefce, 0xd9aa78, 0x794037, 0x142b43, 0x0b7283, 0x1bc0b4, 0xf6ae39, 0xffdd80, 0xe7381e, 0x68ffee, 0xfff5d9,
        0xb1683a,
      ];
  const parts = [];
  let position = [],
    normal = [],
    color = [],
    uv = [];
  let frame = new T.Matrix4();
  function local(x, y, z, turn, draw, scale = 1) {
    const prev = frame;
    frame = prev
      .clone()
      .multiply(
        new T.Matrix4().compose(
          new T.Vector3(x, y, z),
          new T.Quaternion().setFromEuler(new T.Euler(...(Array.isArray(turn) ? turn : [0, turn, 0]))),
          new T.Vector3(scale, scale, scale),
        ),
      );
    draw();
    frame = prev;
  }
  function radial(n, r, draw, start = 0) {
    for (let i = 0; i < n; i++) {
      const a = start + (tau * i) / n;
      local(Math.sin(a) * r, 0, Math.cos(a) * r, a, () => draw(i));
    }
  }
  function bake(move) {
    const geometry = new T.BufferGeometry();
    for (const [name, array] of Object.entries({ position, normal, color }))
      geometry.setAttribute(name, new T.Float32BufferAttribute(array, 3));
    geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    parts.push({ geometry, move });
    position = [];
    normal = [];
    color = [];
    uv = [];
  }
  // Shade into the joints, even on unshadowed previews. HDR stones catch the sky.
  function paint(g, c, x, y, z, rotation, lit = 0) {
    if (g.index) g = g.toNonIndexed();
    if (rotation) g.applyQuaternion(rotation);
    g.translate(x, y, z);
    g.computeBoundingBox();
    const min = g.boundingBox.min.y,
      h = g.boundingBox.max.y - min;
    const lo = new T.Color(Array.isArray(c) ? c[0] : c);
    const hi = Array.isArray(c) ? new T.Color(c[1]) : lo.clone();
    if (c === glow) {
      lo.multiplyScalar(0.71);
      hi.multiplyScalar(1.54);
      lit = enemy ? 3 : 2;
    } else lo.multiplyScalar(0.66);
    const attr = g.attributes,
      ys = attr.position.array.slice();
    g.applyMatrix4(frame);
    const t = new T.Color();
    for (let i = 0; i < ys.length; i += 3) {
      const p = attr.position.array,
        n = attr.normal.array;
      position.push(p[i], p[i + 1], p[i + 2]);
      normal.push(n[i], n[i + 1], n[i + 2]);
      t.copy(lo).lerp(hi, h ? (ys[i + 1] - min) / h : 1);
      color.push(t.r, t.g, t.b);
      uv.push((lit + 0.5) / 4, 0.5);
    }
  }
  const block = (x, y, z, w, h, d, c) => paint(new T.BoxGeometry(w, h, d), c, x, y, z);
  function drum(y, a, b, h, c, n = 12) {
    const g = new T.CylinderGeometry(b, a, h, n, 1, false, -pi / n).toNonIndexed();
    g.computeVertexNormals();
    paint(g, c, 0, y + h / 2, 0);
  }
  const hoop = (x, y, z, r, t, c, tilt = 0) => paint(new T.TorusGeometry(r, t, 6, 32).rotateX(tilt), c, x, y, z);
  const bead = (x, y, z, r, c) => paint(new T.IcosahedronGeometry(r, 1), c, x, y, z);
  function rod(a, b, r, c, s = r, n = 6) {
    const d = v(b).sub(v(a));
    const g = new T.CylinderGeometry(s, r, d.length(), n);
    paint(
      g,
      c,
      ...v(a).lerp(v(b), 0.5).toArray(),
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()),
    );
  }
  // Cut a planar motif from a sheet, in the local elevation.
  function cut(points, d, c, z = 0, lit = 0) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    paint(new T.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false }), c, 0, 0, z - d / 2, null, lit);
  }
  function arch(y, w, h, z, c) {
    const b = y + h - w * 0.48;
    cut(
      [
        [-w / 2, y],
        [w / 2, y],
        [w / 2, b],
        [w * 0.34, b + w * 0.28],
        [0, y + h],
        [-w * 0.34, b + w * 0.28],
        [-w / 2, b],
      ],
      0.036,
      c,
      z,
      c === sun ? 1 : 0,
    );
  }
  function window(y, w, h, door = false) {
    arch(y, w, h, 0, door ? gold : sand);
    arch(y, w * 0.75, h * 0.91, 0.025, ink);
    arch(y + h * 0.18, w * 0.42, h * 0.6, 0.05, door ? sea : sun);
    if (door) {
      block(0, y + h * 0.37, 0.08, 0.05, h * 0.74, 0.05, gold);
      bead(0, y + h * 0.57, 0.11, w * 0.1, glow);
    }
  }
  function plinth(r, n = 12) {
    drum(-0.15, r, r, 0.26, shadow, n);
    drum(0.1, r, r * 0.93, 0.14, [sand, ivory], n);
    drum(0.24, r * 0.89, r * 0.89, 0.09, gold, n);
    drum(0.33, r * 0.88, r * 0.86, 0.06, ink, n);
  }
  function pennant(x, y, z, s = 1) {
    local(
      x,
      y,
      z,
      0,
      () => {
        rod([0, 0, 0], [0, 1, 0], 0.033, gold, 0.019);
        bead(0, 1, 0, 0.07, sun);
        cut(
          [
            [0, 0.91],
            [0.45, 0.96],
            [1.32, 0.75],
            [0.89, 0.65],
            [1.2, 0.36],
            [0.48, 0.55],
            [0, 0.5],
          ],
          0.027,
          red,
        );
        cut(
          [
            [0.1, 0.92],
            [0.2, 0.93],
            [0.2, 0.53],
            [0.1, 0.52],
          ],
          0.033,
          sun,
        );
      },
      s,
    );
  }
  function banner(x, y, z, s = 1) {
    local(
      x,
      y,
      z,
      0,
      () => {
        block(0, 0, 0, 0.67, 0.07, 0.09, gold);
        cut(
          [
            [-0.24, 0],
            [0.24, 0],
            [0.24, -1],
            [0, -1.23],
            [-0.24, -1],
          ],
          0.04,
          [shadow, red],
        );
        cut(
          [
            [0, -0.24],
            [0.14, -0.56],
            [0, -0.89],
            [-0.14, -0.56],
          ],
          0.05,
          sun,
        );
        cut(
          [
            [0, -0.43],
            [0.06, -0.56],
            [0, -0.72],
            [-0.06, -0.56],
          ],
          0.06,
          red,
        );
      },
      s,
    );
  }
  function cupola(y, r, h, n = 12) {
    const steps = [
      [0, 1],
      [0.11, 0.86],
      [0.36, 0.81],
      [0.62, 0.66],
      [0.81, 0.43],
      [1, 0.09],
    ];
    drum(y - 0.13, r * 0.9, r, 0.1, ink, n);
    drum(y - 0.035, r, r, 0.07, gold, n);
    for (let i = 1; i < steps.length; i++) {
      const [a, b] = steps[i - 1],
        [u, w] = steps[i];
      drum(y + 0.035 + h * a, r * b, r * w, h * (u - a), i > 3 ? [sea, jade] : sea, n);
      radial(n, 0, () => rod([0, y + 0.035 + h * a, r * b], [0, y + 0.035 + h * u, r * w], 0.026 * r, gold), pi / n);
    }
    bead(0, y + h, 0, r * 0.14, sun);
  }
  function citadel() {
    plinth(3, 16);
    drum(0.39, 2.37, 2.28, 0.54, [sand, ivory], 16);
    drum(0.93, 2.39, 2.39, 0.09, gold, 16);
    drum(1.02, 2.42, 2.12, 0.34, [ink, sea], 16);
    drum(1.36, 2.1, 2.03, 0.09, sun, 16);
    // Concentric arcade and cloister, with two high bell towers flanking the crown.
    drum(1.44, 1.66, 1.48, 1.57, [sand, ivory]);
    radial(12, 1.59, () => local(0, 1.55, 0, [-0.107, 0, 0], () => window(0, 0.55, 1.32)));
    radial(
      12,
      1.61,
      () => {
        block(0, 2.14, 0, 0.135, 1.62, 0.17, ivory);
        block(0, 2.8, 0, 0.21, 0.16, 0.24, gold);
      },
      pi / 12,
    );
    drum(2.96, 1.57, 1.74, 0.21, ivory);
    cupola(3.32, 1.82, 1.55);
    for (const s of [-1, 1]) {
      local(s * 2.09, 0, -0.35, 0, () => {
        drum(0.3, 0.73, 0.54, 2.1, [sand, ivory], 8);
        banner(0, 2.48, 0.67, 0.92);
        drum(2.4, 0.58, 0.67, 0.2, gold, 8);
        drum(2.6, 0.64, 0.64, 0.94, ivory, 8);
        radial(8, 0.59, () => window(2.65, 0.34, 0.8));
        drum(3.54, 0.73, 0.44, 0.47, [ink, sea], 8);
        drum(4, 0.45, 0.09, 0.79, [sea, jade], 8);
        drum(3.54, 0.74, 0.74, 0.09, gold, 8);
        bead(0, 4.82, 0, 0.12, gold);
        pennant(0, 4.85, 0, 0.82);
      });
      local(s * 1.48, 0, 1.63, 0, () => {
        drum(0.33, 0.69, 0.58, 1.49, ivory, 8);
        radial(8, 0.62, () => local(0, 0.64, 0, [-0.067, 0, 0], () => window(0, 0.31, 0.91)));
        cupola(1.94, 0.77, 0.78, 8);
        rod([0, 2.7, 0], [0, 3.19, 0], 0.083, gold, 0.008);
      });
    }
    block(0, 0.99, 2, 1.51, 1.29, 0.95, ivory);
    block(0, 1.68, 2, 1.68, 0.16, 1.1, gold);
    cut(
      [
        [-0.85, 1.76],
        [0.85, 1.76],
        [0, 2.26],
      ],
      1.03,
      [ink, sea],
      2.01,
    );
    for (const a of [-1, 1]) rod([0, 2.26, 2.56], [a * 0.85, 1.76, 2.56], 0.055, sun);
    bead(0, 1.951, 2.54, 0.135, gold);
    local(0, 0.33, 2.49, 0, () => window(0, 1.14, 1.35, true));
    for (let i = 0; i < 4; i++) block(0, 0.05 + i * 0.078, 2.99 - i * 0.15, 1.43 - i * 0.08, 0.14, 0.32, ivory);
    // Open solar badge, with individually swept pinions.
    const cy = 5.68;
    hoop(0, cy, 0, 0.75, 0.1, gold);
    hoop(0, cy, 0, 0.59, 0.027, sun);
    for (const s of [-1, 1]) {
      for (let j = 0; j < 3; j++) {
        const y = cy - 0.4 + j * 0.21,
          reach = 1.42 + j * 0.41;
        cut(
          [
            [s * 0.55, y],
            [s * (reach - 0.35), y + 0.1],
            [s * reach, y + 0.45 + j * 0.25],
            [s * (reach - 0.57), y + 0.29 + j * 0.075],
            [s * 0.75, y + 0.26],
          ],
          0.17,
          [sand, ivory],
          0.06 - 0.056 * j,
        );
      }
      bead(s * 0.76, cy, 0, 0.15, gold);
    }
    rod([0, cy + 0.61, 0], [0, cy + 1.2, 0], 0.16, gold, 0);
    bake();
    bead(0, 0, 0, 0.4, glow);
    hoop(0, 0, 0, 0.48, 0.033, sun, pi / 2);
    bake((m, t) => {
      m.rotation.set(0.4, t, 0.45);
      m.position.y = cy + 0.054 * Math.sin(2 * t);
    });
  }
  function mill() {
    plinth(1.45);
    drum(0.39, 1.07, 0.69, 2.12, [sand, ivory]);
    drum(1, 0.99, 0.96, 0.12, shadow);
    drum(2.4, 0.84, 0.87, 0.16, wood);
    radial(6, 0.85, () => local(0, 1.53, 0, [-0.15, 0, 0], () => window(0, 0.35, 0.61)));
    local(0, 0.33, 1.01, 0, () => window(0, 0.67, 1.03, true));
    drum(2.56, 1, 0.6, 0.48, [shadow, red]);
    drum(2.8, 0.835, 0.8, 0.056, shadow);
    drum(3.04, 0.62, 0.09, 0.57, red);
    drum(2.56, 1.01, 0.99, 0.08, gold);
    pennant(0, 3.58, 0, 0.82);
    for (const s of [-1, 1]) {
      local(s * 0.96, 0, 0.32, 0.23 * s, () => {
        block(0, 0.53, 0, 0.55, 0.71, 0.63, wood);
        for (const x of [-0.2, 0.2]) block(x, 0.53, 0, 0.062, 0.73, 0.66, gold);
        cut(
          [
            [-0.27, 0.85],
            [-0.16, 1.03],
            [0.09, 1.11],
            [0.27, 0.85],
          ],
          0.47,
          ink,
        );
      });
    }
    rod([0, 2.31, 0.5], [0, 2.31, 1.35], 0.18, wood);
    bake();
    for (let i = 0; i < 4; i++)
      local(0, 0, 0, [0, 0, (i * pi) / 2], () => {
        block(0, 0.97, 0, 0.084, 1.94, 0.1, shadow);
        cut(
          [
            [0, 0.44],
            [0.33, 0.6],
            [0.55, 1.95],
            [0, 1.95],
          ],
          0.048,
          cloth,
        );
        cut(
          [
            [0, 1.62],
            [0.5, 1.62],
            [0.53, 1.82],
            [0, 1.82],
          ],
          0.059,
          red,
        );
        for (let j = 1; j <= 4; j++) block(0.25, j * 0.3 + 0.63, 0, 0.55, 0.04, 0.08, wood);
        rod([0.31, 0.59, 0], [0.56, 1.95, 0], 0.025, wood);
      });
    bead(0, 0, 0, 0.29, gold);
    bead(0, 0, 0.21, 0.16, sea);
    bake((m, t) => {
      m.position.set(0, 2.31, 1.35);
      m.rotation.z = 0.39 - t * 0.67;
    });
  }
  function spire() {
    plinth(1.37);
    drum(0.39, 0.98, 0.69, 0.64, [ink, sea], 8);
    drum(1.03, 0.75, 0.91, 0.16, gold, 8);
    drum(1.19, 0.89, 0.84, 0.08, glow, 8);
    radial(
      4,
      0,
      () => {
        cut(
          [
            [0.59, 0.3],
            [1.26, 0.25],
            [1.32, 0.67],
            [1.06, 1.71],
            [1.08, 2.45],
            [0.8, 1.73],
          ],
          0.41,
          [sand, ivory],
        );
        cut(
          [
            [0.87, 1.87],
            [1.06, 1.71],
            [1.26, 3.17],
            [0.93, 2.56],
          ],
          0.24,
          [gold, sun],
        );
        cut(
          [
            [1.04, 0.56],
            [1.32, 0.45],
            [1.33, 0.79],
            [1.05, 1.45],
          ],
          0.43,
          sea,
        );
        rod([1.33, 0.68, 0], [1.17, 1.23, 0], 0.043, glow);
      },
      pi / 4,
    );
    hoop(0, 1.55, 0, 0.71, 0.038, sun, pi / 2);
    bake();
    drum(-1, 0, 0.52, 1.35, [jade, glow], 6);
    drum(0.35, 0.52, 0, 0.86, glow, 6);
    hoop(0, -0.25, 0, 0.63, 0.042, gold, 1.14);
    radial(3, 0.73, () => bead(0, 0.31, 0, 0.08, glow));
    bake((m, t) => {
      m.position.y = 2.56 + 0.15 * Math.sin(1.8 * t);
      m.rotation.y = t * 0.72;
    });
  }
  function tower() {
    plinth(1.19, 8);
    drum(0.39, 1, 0.68, 1.61, [sand, ivory], 8);
    radial(8, 0.887, () => local(0, 0.68, 0, [-0.18, 0, 0], () => window(0, 0.29, 0.96)));
    radial(4, 0.925, () => local(0, 1.95, 0, [-0.065, 0, 0], () => banner(0, 0, 0, 0.88)), pi / 8);
    drum(0.48, 1, 0.97, 0.12, gold, 8);
    drum(1.76, 0.81, 1.11, 0.35, [ink, sea], 8);
    drum(2.11, 1.12, 1.12, 0.115, gold, 8);
    drum(2.225, 1, 0.92, 0.14, ink, 8);
    radial(8, 0.927, () => {
      block(0, 2.38, 0, 0.49, 0.34, 0.25, ivory);
      block(0, 2.57, 0, 0.55, 0.095, 0.28, gold);
    });
    bake();
    drum(0, 0.74, 0.53, 0.51, [ink, sea], 8);
    for (const x of [-0.31, 0.31]) {
      rod([x, 0.5, -0.67], [x, 0.76, 1.24], 0.24, ink, 0.16, 8);
      rod([x, 0.72, 1.04], [x, 0.75, 1.23], 0.206, gold, 0.19, 8);
      rod([x, 0.75, 1.23], [x, 0.76, 1.3], 0.116, glow);
      rod([x, 0.5, -0.47], [x, 0.63, 0.42], 0.27, gold, 0.245, 8);
      block(x, 0.82, 0, 0.16, 0.11, 0.7, sea);
    }
    pennant(-0.61, 0.32, -0.63, 0.73);
    bake((m, t) => {
      m.position.y = 2.35;
      const aim = m.parent.userData.entity?.turretAngle;
      m.rotation.y = aim == null ? 0.68 * Math.sin(t * 0.53) : aim - m.parent.rotation.y;
    });
  }
  function academy() {
    plinth(1.98, 16);
    drum(0.38, 1.25, 1.24, 1.27, [ink, sea], 16);
    radial(
      8,
      1.51,
      () => {
        drum(0.39, 0.24, 0.17, 0.23, gold, 8);
        drum(0.62, 0.17, 0.144, 0.98, [sand, ivory], 8);
        drum(1.6, 0.16, 0.24, 0.17, gold, 8);
      },
      pi / 8,
    );
    radial(8, 1.23, () => window(0.41, 0.68, 1.17, true));
    drum(1.72, 1.77, 1.86, 0.18, ivory, 16);
    drum(1.9, 1.87, 1.87, 0.095, gold, 16);
    drum(1.995, 1.87, 1.16, 0.43, [sea, jade], 16);
    radial(16, 0, () => rod([0, 1.995, 1.87], [0, 2.425, 1.16], 0.022, gold), pi / 16);
    drum(2.425, 1.21, 1.17, 0.095, gold, 16);
    drum(2.52, 0.94, 0.59, 0.26, ink, 16);
    for (let i = 0; i < 16; i++)
      local(0, 3.54, 0, [0, 0, (i * pi) / 8], () => block(0, 1.19, 0, 0.084, i % 4 ? 0.27 : 0.48, 0.16, sun));
    hoop(0, 3.54, 0, 1.18, 0.105, gold);
    bead(0, 3.54, 0, 0.56, sea);
    hoop(0, 3.54, 0, 0.58, 0.036, sun, pi / 2);
    rod([-0.27, 2.57, 0], [0.39, 4.91, 0], 0.042, gold);
    bead(0.39, 4.91, 0, 0.13, glow);
    bake();
    hoop(0, 0, 0, 1.32, 0.058, sun, 1.18);
    hoop(0, 0, 0, 0.87, 0.071, gold, -0.61);
    bead(1.32, 0, 0, 0.19, glow);
    bead(-0.87, 0, 0, 0.17, red);
    bake((m, t) => {
      m.position.y = 3.54;
      m.rotation.y = t * 0.41;
    });
  }
  function shipyard() {
    block(0, 0.1, 0, 3.73, 0.36, 3.21, shadow);
    for (let j = -7; j <= 7; j++) block(j * 0.24, 0.31, 0, 0.227, 0.12, 3.21, j % 3 ? wood : sand);
    for (const s of [-1, 1]) {
      block(0, 0.42, s * 1.42, 3.81, 0.13, 0.17, gold);
      for (const a of [-1, 1])
        local(s * 1.24, 0, a * 1.19, 0, () => {
          drum(0.34, 0.57, 0.35, 0.81, ivory, 8);
          drum(1.15, 0.44, 0.44, 0.17, gold, 8);
          drum(1.32, 0.41, 0.16, 0.53, [ink, sea], 8);
          bead(0, 1.85, 0, 0.16, glow);
        });
      local(s * 1.23, 0, 0, pi / 2, () => {
        const point = (i) => [1.19 * Math.cos((i * pi) / 12), 1.27 + 1.72 * Math.sin((i * pi) / 12), 0];
        for (let i = 0; i < 12; i++) rod(point(i), point(i + 1), 0.119, i % 3 === 0 ? ink : gold);
        for (const a of [-1, 1]) rod([a * 0.46, 1.28, 0], [a * 0.46, 2.87, 0], 0.027, shadow);
      });
      pennant(s * 1.23, 2.94, 0, 0.78);
      rod([-1.23, 0.57, s * 0.54], [1.23, 0.57, s * 0.54], 0.094, ink);
    }
    rod([-1.4, 2.94, 0], [1.4, 2.94, 0], 0.125, sea);
    rod([-0.42, 2.94, 0], [0.42, 2.94, 0], 0.241, gold);
    for (const a of [-1, 1]) {
      rod([a * 0.34, 2.94, 0], [a * 0.34, 1.61, 0], 0.032, shadow);
      rod([a * 0.21, 2.94, 0], [a * 0.33, 2.94, 0], 0.273, ink);
      banner(a * 1.22, 1.28, 1.7, 0.62);
    }
    for (let j = -3; j <= 3; j++) block(j * 0.33, 0.41, 1.65, 0.29, 0.135, 0.54, wood);
    // Suspended keel, curved ribs and the unplanked deck.
    bake();
    cut(
      [
        [-1.94, 1.62],
        [-1.33, 0.84],
        [0.94, 0.77],
        [1.78, 1.26],
        [2.12, 1.93],
        [1.47, 1.59],
        [-1.23, 1.41],
      ],
      0.79,
      [ink, sea],
    );
    cut(
      [
        [-1.95, 1.69],
        [-1.21, 1.5],
        [1.48, 1.69],
        [2.13, 1.99],
        [2.02, 1.77],
        [1.47, 1.5],
        [-1.21, 1.32],
        [-1.86, 1.52],
      ],
      0.92,
      gold,
    );
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.335,
        y = 1.45 + x * 0.065;
      block(x, y - 0.25, 0, 0.074, 0.63, 1.09, wood);
      block(x, y + 0.063, 0, 0.086, 0.07, 1.16, sand);
    }
    block(0, 1.61, 0, 2.1, 0.11, 0.24, shadow);
    bake((m, t) => {
      m.position.y = 0.055 * Math.sin(t * 1.46);
    });
  }
  function beacon() {
    plinth(1.36, 8);
    drum(0.38, 0.79, 0.59, 0.37, ivory, 8);
    drum(0.75, 0.57, 0.57, 0.13, gold, 8);
    drum(0.88, 0.53, 0.29, 1.51, [sand, ivory], 4);
    drum(2.35, 0.34, 0.34, 0.064, glow, 4);
    drum(2.39, 0.34, 0, 0.56, gold, 4);
    radial(4, 0.454, () =>
      local(0, 0, 0, [-0.109, 0, 0], () => {
        cut(
          [
            [-0.09, 1.09],
            [0.09, 1.09],
            [0.052, 2.16],
            [0, 2.29],
            [-0.052, 2.16],
          ],
          0.087,
          sea,
          0.01,
        );
        bead(0, 1.76, 0.065, 0.089, glow);
      }),
    );
    hoop(0, 1.45, 0, 1.04, 0.08, gold, 0.64);
    radial(8, 1.06, (i) => block(0, 0.64, 0, 0.31, i % 2 ? 0.58 : 0.93, 0.29, [sand, ivory]));
  }
  const draw = { citadel, mill, spire, tower, academy, shipyard, beacon }[kind];
  draw();
  if (position.length) bake();
  return parts;
}
