import { T } from "./graphics.js";

// One texel per enamel or lamp. Keeping emission in a palette lets the jewels and
// navigation lights keep their own colour at night without another draw per ship.
function lacquer(enemy) {
  const lamps = enemy ? [225, 4, 25, 255, 134, 55] : [1, 193, 178, 125, 255, 240];
  const pixels = [0, 0, 0, 255, ...lamps.slice(0, 3), 255, ...lamps.slice(3), 255];
  const map = new T.DataTexture(new Uint8Array(pixels), 3, 1);
  map.needsUpdate = true;
  return new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, emissive: 0xffffff, emissiveMap: map });
}
const lacquers = [lacquer(false), lacquer(true)];
const plans = new Map();
const sides = [-1, 1];
const { sin, cos, PI } = Math;
const angles = (count, start = 0) => Array.from({ length: count }, (_, i) => start + (2 * PI * i) / count);

// Loft the ships section by section. Each face is a separate facet, like folded paper.
function workshop(gem, light) {
  const vertices = [],
    colors = [],
    uv = [],
    color = new T.Color();
  function triangle(a, b, c, ink) {
    // The fourth component is a baked wash: shade at roots, gilt highlights at tips.
    color.set(ink);
    const lamp = ink === gem ? 1 : ink === light ? 2 : 0;
    for (const [x, y, z, wash = 1] of [a, b, c]) {
      vertices.push(x, y, z);
      uv.push((lamp + 0.5) / 3, 0.5);
      colors.push(color.r * wash, color.g * wash, color.b * wash);
    }
  }
  function loft(rows, ink, closed = true) {
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i];
      for (let j = 0; j < a.length - (closed ? 0 : 1); j++) {
        const k = (j + 1) % a.length;
        const shade = typeof ink === "function" ? ink(i - 1, j) : ink;
        triangle(a[j], a[k], b[k], shade);
        triangle(a[j], b[k], b[j], shade);
      }
    }
  }
  // Alternating lacquer and metal bands on turned parts. Profiles are [offset,radius,finish to next].
  function turn(x, y, z, profile, n = 8, forward = false) {
    const ring = angles(n, PI / n);
    loft(
      profile.map(([d, r]) =>
        ring.map((a) => (forward ? [x + r * sin(a), y + r * cos(a), z + d] : [x + r * sin(a), y + d, z + r * cos(a)])),
      ),
      (i) => profile[i][2],
    );
  }
  function finish() {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }
  return { loft, turn, finish };
}

function design(kind, enemy) {
  const [silk, cream, blue, sea, ink, gold, brass, light, gem, flag] = enemy
    ? [0xe32a48, 0xf84b42, 0x503451, 0xac0c32, 0x211a33, 0xffad59, 0x922b25, 0xff8650, 0xff124a, 0xff172b]
    : [0xfff1ce, 0xfffef0, 0x0e566e, 0x129794, 0x142e47, 0xffc055, 0xaf5423, 0xaffff6, 0x0ce6e2, 0xf3371a];
  const body = workshop(gem, light),
    { loft, turn } = body;
  const fans = [];

  function hull(x, stations) {
    const deck = enemy ? 0x62405d : silk;
    const finish = [deck, gold, blue, ink, brass, brass, ink, blue, gold, deck];
    loft(
      stations.map(([z, w, y, h]) => [
        [x, y + 0.04, z],
        [x + w * 0.86, y, z, 0.69],
        [x + w, y - h * 0.14, z],
        [x + w * 0.97, y - h * 0.52, z, 0.56],
        [x + w * 0.42, y - h * 0.92, z],
        [x, y - h, z, 0.4],
        [x - w * 0.42, y - h * 0.92, z],
        [x - w * 0.97, y - h * 0.52, z, 0.56],
        [x - w, y - h * 0.14, z],
        [x - w * 0.86, y, z, 0.69],
      ]),
      (_, j) => finish[j],
    );
  }
  // Curved pinions with a raised leading edge, enamel stripe, and dipped gold tips.
  function wing(s, sections, base = silk) {
    const bands = [gold, sea, base, base, blue, gold];
    loft(
      sections.map(([x, y, z, w], row) =>
        [
          [0, 0],
          [0.09, 0.08],
          [0.29, 0.13],
          [0.48, 0.12],
          [0.81, 0.035],
          [0.94, 0],
          [1, -0.05],
        ].map(([d, h]) => [s * x, y + h * w, z - d * w, row === 0 ? 0.49 : 1.05]),
      ),
      (i, j) => (i === sections.length - 2 ? gold : bands[j]),
      false,
    );
  }
  function pennant(x, y, z, w, length) {
    const tail = [
      [0, 0],
      [0.18, -0.33],
      [0.38, -0.52],
      [0.59, -0.15],
      [0.8, 0.04],
      [1, -0.26],
    ];
    loft(
      tail.map(([t, h]) =>
        [-1, 0, 1].map((u) => [
          x + u * w * (1 - 0.22 * t) + w * 0.6 * sin(5 * t),
          y + h * w + u * w * 0.25,
          z - length * t + (t === 1 && !u ? 0.18 * length : 0),
        ]),
      ),
      (i, j) => (i === 0 ? gold : j ? flag : 0xbd1d22),
      false,
    );
  }
  function opal(x, y, z, r) {
    turn(
      x,
      y,
      z,
      [
        [-0.54, 0, brass],
        [-0.54, 1, ink],
        [0, 1, gold],
        [0.13, 1.08, gold],
        [0.26, 0.88, sea],
        [0.47, 0.84, gem],
        [0.88, 0.53, light],
        [1.02, 0],
      ].map(([d, w, c]) => [d * r, w * r, c]),
      10,
    );
  }
  function fan(x, y, z, r, forward = false) {
    const profile = [
      [-0.28, 0.91, blue],
      [-0.18, 1, sea],
      [0.03, 1, gem],
      [0.075, 1, gold],
      [0.13, 0.95, cream],
      [0.15, 0.86, brass],
      [0.07, 0.8, ink],
      [-0.22, 0.8, gold],
      [-0.28, 0.91],
    ];
    turn(
      x,
      y,
      z,
      profile.map(([d, w, c]) => [r * d, r * w, c]),
      20,
      forward,
    );
    fans.push({ x, y, z, r, forward });
  }
  function rotor() {
    const vane = workshop(gem, light);
    for (const a of angles(5)) {
      vane.loft(
        [
          [0.12, 0, 0.32],
          [0.55, 0.19, 0.27],
          [0.79, 0.43, 0.16],
        ].map(([r, t, w]) => [-1, 1].map((u) => [r * sin(a + t + u * w), -0.08 * u, r * cos(a + t + u * w)])),
        (i) => (i ? gold : sea),
        false,
      );
    }
    vane.turn(0, 0, 0, [
      [-0.31, 0, brass],
      [-0.08, 0.27, gold],
      [0.11, 0.23, gem],
      [0.24, 0],
    ]);
    return vane.finish();
  }
  function cannon(x, y, z, l, r) {
    turn(
      x,
      y,
      z,
      [
        [-0.12, r * 1.45, ink],
        [l * 0.27, r * 1.45, gold],
        [l * 0.34, r * 1.45, blue],
        [l * 0.38, r, ink],
        [l * 0.78, r, gem],
        [l * 0.84, r, brass],
        [l * 0.88, r * 1.3, gold],
        [l, r * 1.3, cream],
        [l, r * 0.78, ink],
        [l - 0.05, 0],
      ],
      8,
      true,
    );
  }

  function scout() {
    hull(0, [
      [-0.97, 0.012, 0.14, 0.07],
      [-0.52, 0.145, 0.07, 0.23],
      [0.11, 0.245, 0.13, 0.35],
      [0.59, 0.16, 0.085, 0.27],
      [0.98, 0.025, 0.04, 0.06],
      [1.16, 0, 0.07, 0.01],
    ]);
    for (const s of sides) {
      wing(s, [
        [0.1, 0.02, 0.52, 0.82],
        [0.54, 0.22, 0.34, 0.71],
        [0.99, 0.2, 0.12, 0.46],
        [1.32, 0.19, -0.16, 0.22],
        [1.53, 0.31, -0.44, 0],
      ]);
      wing(
        s,
        [
          [0.15, -0.01, 0.07, 0.5],
          [0.56, 0.12, -0.16, 0.42],
          [0.9, 0.11, -0.36, 0.24],
          [1.22, 0.19, -0.7, 0],
        ],
        sea,
      );
      wing(
        s,
        [
          [0.06, 0.05, -0.47, 0.4],
          [0.24, 0.32, -0.75, 0.27],
          [0.39, 0.48, -1.06, 0],
        ],
        sea,
      );
    }
    // Engraved beak and two small, backward-raked streamers.
    turn(
      0,
      0.075,
      0.51,
      [
        [0, 0.094, sea],
        [0.19, 0.081, gold],
        [0.27, 0.085, gold],
        [0.68, 0],
      ],
      6,
      true,
    );
    opal(0, 0.19, 0.18, 0.205);
    fan(0, 0, -0.94, 0.211, true);
    for (const s of sides) pennant(0.25 * s, 0.34, -0.86, 0.064, 0.53);
  }

  function tender() {
    hull(0, [
      [-1, 0, -0.13, 0.02],
      [-0.55, 0.23, -0.26, 0.24],
      [0.5, 0.31, -0.19, 0.37],
      [1.06, 0, 0.04, 0.06],
    ]);
    // Tensioned silk gores; the healing cross follows the camber of the envelope.
    const radii = [
      [-1.08, 0.11],
      [-0.9, 0.32],
      [-0.72, 0.45],
      [-0.66, 0.48],
      [-0.34, 0.58],
      [-0.25, 0.59],
      [0.48, 0.59],
      [0.57, 0.58],
      [0.94, 0.47],
      [1, 0.435],
      [1.21, 0.25],
      [1.31, 0.09],
    ];
    loft(
      radii.map(([z, r]) => angles(16, -PI / 2).map((a) => [r * sin(a), 0.18 + r * cos(a), z])),
      (i, j) => {
        if ([2, 8].includes(i)) return gold;
        if ([4, 6].includes(i)) return sea;
        if (i === 5 && j >= 2 && j <= 5) return enemy ? ink : blue;
        return [silk, cream, sea, sea, silk, cream, sea, sea][j % 8];
      },
    );
    const cross = (w, front, back) =>
      loft(
        [-w, 0, w].map((x) => [front, back].map((z) => [x, 0.783 - 0.81 * x * x, z])),
        0xfffcdf,
        false,
      );
    cross(0.075, -0.18, 0.41);
    cross(0.285, 0.045, 0.185);
    for (const s of sides) {
      wing(s, [
        [0.19, 0.16, -0.5, 0.53],
        [0.58, 0.26, -0.69, 0.49],
        [0.83, 0.49, -1.24, 0],
      ]);
      wing(s, [
        [0.34, -0.05, 0.63, 0.78],
        [0.74, 0.01, 0.33, 0.63],
        [1.04, 0.12, -0.11, 0.27],
        [1.12, 0.31, -0.52, 0],
      ]);
      opal(0.66 * s, 0.07, 0.13, 0.135);
      pennant(0.39 * s, 0.24, -0.99, 0.074, 0.59);
    }
    fan(0, 0.19, -1.09, 0.34, true);
    turn(
      0,
      0.18,
      1.26,
      [
        [0, 0.17, gold],
        [0.08, 0.18, gem],
        [0.2, 0],
      ],
      10,
      true,
    );
  }
  // Gilded catwalks over the recessed strips of blue bridge glass.
  function bridge(y, z, r) {
    // Sun temple: an amber lantern beneath a flared, stepped enamel cupola.
    turn(
      0,
      y,
      z,
      [
        [0, 1.15, ink],
        [0.24, 1.14, gold],
        [0.35, 1, silk],
        [0.75, 0.88, brass],
        [0.84, 1, ink],
        [0.94, 0.96, light],
        [1.26, 1, gold],
        [1.37, 1.2, blue],
        [1.44, 1.25, gold],
        [1.49, 1.22, sea],
        [1.8, 0.73, gold],
        [1.88, 0.74, sea],
        [2.14, 0.33, gold],
        [2.5, 0],
      ].map(([d, w, c]) => [d * r, w * r, c]),
      8,
    );
    for (const a of angles(8, PI / 8))
      turn(sin(a) * r, y + r, z + cos(a) * r, [
        [-r * 0.16, 0.047, brass],
        [r * 0.35, 0.034],
      ]);
  }
  function frigate() {
    hull(0, [
      [-1.37, 0.02, 0.25, 0.1],
      [-0.93, 0.29, 0.2, 0.49],
      [-0.41, 0.4, 0.25, 0.62],
      [0.39, 0.36, 0.21, 0.63],
      [1.06, 0.225, 0.18, 0.43],
      [1.56, 0, 0.21, 0.03],
    ]);
    for (const s of sides) {
      wing(s, [
        [0.24, 0.06, 0.47, 1.24],
        [0.58, 0.14, 0.4, 1.2],
        [0.86, 0.09, -0.52, 0.49],
        [1.23, 0.27, -1.28, 0],
      ]);
      wing(
        s,
        [
          [0.11, 0.19, -0.74, 0.52],
          [0.42, 0.44, -0.83, 0.54],
          [0.63, 0.73, -1.51, 0],
        ],
        sea,
      );
      fan(s * 0.94, 0.135, -0.072, 0.55);
      hull(0.36 * s, [
        [0.02, 0, 0.1, 0.16],
        [0.39, 0.14, 0.26, 0.43],
        [0.72, 0.14, 0.24, 0.38],
        [0.86, 0, 0.11, 0.07],
      ]);
      cannon(s * 0.36, 0.14, 0.66, 0.93, 0.073);
      pennant(0.25 * s, 0.38, -1.1, 0.072, 0.72);
    }
    bridge(0.23, -0.41, 0.27);
    pennant(0, 0.832, -0.41, 0.099, 1.29);
    opal(0, 0.275, 0.31, 0.264);
    turn(
      0,
      0.195,
      1,
      [
        [0, 0.14, sea],
        [0.25, 0.1, gold],
        [0.72, 0],
      ],
      6,
      true,
    );
  }
  function dreadnought() {
    hull(0, [
      [-2.01, 0.04, 0.34, 0.17],
      [-1.61, 0.55, 0.39, 0.65],
      [-0.87, 0.72, 0.34, 0.98],
      [0.41, 0.69, 0.3, 1.05],
      [1.39, 0.45, 0.24, 0.83],
      [1.88, 0.24, 0.3, 0.54],
      [2.3, 0, 0.48, 0.03],
    ]);
    hull(0, [
      [-1.86, 0.035, 0.57, 0.16],
      [-1.21, 0.42, 0.56, 0.33],
      [-0.53, 0.53, 0.56, 0.37],
      [0.09, 0.45, 0.5, 0.26],
      [0.42, 0.01, 0.32, 0.08],
    ]);
    for (const s of sides) {
      wing(s, [
        [0.38, 0.01, 1.25, 2.85],
        [0.74, -0.11, 0.98, 2.5],
        [1.25, 0.13, 0.06, 0.25],
        [1.79, 0.24, -0.22, 0],
      ]);
      wing(
        s,
        [
          [0.31, 0.34, -1, 0.82],
          [0.68, 0.73, -1.25, 0.66],
          [1.04, 1.04, -2.08, 0],
        ],
        sea,
      );
      fan(s * 1.15, 0.16, -0.92, 0.64);
      fan(s * 1.08, 0.15, 0.76, 0.52);
      hull(0.65 * s, [
        [-0.88, 0, 0.26, 0.26],
        [-0.46, 0.19, 0.41, 0.62],
        [0.5, 0.21, 0.38, 0.58],
        [0.91, 0, 0.18, 0.2],
      ]);
      cannon(s * 0.69, 0.295, 0.42, 1.31, 0.108);
      opal(0.65 * s, 0.39, -0.05, 0.167);
      cannon(s * 0.135, 0.54, 1.05, 1.16, 0.09);
      pennant(s * 0.48, 0.57, -1.48, 0.12, 1.1);
    }
    turn(0, 0.29, 0.89, [
      [0, 0.46, blue],
      [0.18, 0.45, gold],
      [0.25, 0.45, silk],
      [0.39, 0.32, sea],
      [0.44, 0.29, sea],
      [0.44, 0],
    ]);
    opal(0, 0.72, 0.88, 0.14);
    bridge(0.57, -0.81, 0.42);
    opal(0, 0.56, -0.035, 0.255);
    pennant(0, 1.51, -0.81, 0.17, 1.69);
  }
  const build = { scout, frigate, tender, dreadnought };
  build[kind]();
  return { hull: body.finish(), rotor: rotor(), fans };
}

export function vessel(kind, enemy = false) {
  const key = `${kind}:${enemy}`;
  if (!plans.has(key)) plans.set(key, design(kind, enemy));
  const { hull, rotor, fans } = plans.get(key);
  const paint = lacquers[enemy ? 1 : 0];
  const group = new T.Group();
  const shell = new T.Mesh(hull, paint);
  shell.castShadow = true;
  group.add(shell);
  const wheels = fans.map(({ x, y, z, r, forward }) => {
    const wheel = new T.Mesh(rotor, paint);
    wheel.scale.setScalar(r);
    wheel.position.set(x, y, z);
    if (forward) wheel.rotation.x = -PI / 2;
    group.add(wheel);
    return wheel;
  });
  group.userData.animate = (t) => {
    for (const wheel of wheels) wheel.rotation.y = wheel.position.x < 0 ? -t * 5 : t * 5;
  };
  return group;
}
