import * as T from "./graphics.js";

const { cos, sin, PI, sqrt } = Math;
const turn = 2 * PI;
const v = (x, y, z) => new T.Vector3(x, y, z);
const polar = (a, r, y) => v(r * cos(a), y, r * sin(a));
const color = (c, gain = 1) => new T.Color(c).multiplyScalar(gain);

// Stitch rings directly into a shared reef patch. The fourth attribute is
// compliance in metres: holdfasts, stone corals and sponge walls stay fixed.
export class Patch {
  xyz = [];
  rgb = [];
  bend = [];
  index = [];
  add(p, c, b = 0) {
    this.xyz.push(p.x, p.y, p.z);
    this.rgb.push(c.r, c.g, c.b);
    return this.bend.push(b) - 1;
  }
  join(a, b, n, loop = true, startPole = false, endPole = false) {
    for (let i = 0; i < (loop ? n : n - 1); i++) {
      const j = (i + 1) % n;
      if (!startPole) this.index.push(a + i, b + i, a + j);
      if (!endPole) this.index.push(a + j, b + i, b + j);
    }
  }
  lathe(center, n, profile, warp = (p) => p) {
    let last,
      pole = false;
    for (const [r, y, c, b] of profile) {
      const start = this.bend.length;
      for (let i = 0; i < n; i++) {
        const a = (turn * i) / n;
        this.add(warp(polar(a, r, y), a).add(center), c, b);
      }
      if (last !== undefined) this.join(last, start, n, true, pole, r === 0);
      pole = r === 0;
      last = start;
    }
  }
  // A branch may run nearly horizontally. Use its chord, not world Y,
  // for the cross section, keeping a consistent frame over its length.
  branch(n, sections) {
    const axis = sections.at(-1)[0].clone().sub(sections[0][0]).normalize();
    const u = v(0, 0, 1);
    if (Math.abs(axis.z) > 0.93) u.set(1, 0, 0);
    u.cross(axis).normalize();
    const w = u.clone().cross(axis);
    let last;
    for (const [p, r, c, b] of sections) {
      const start = this.bend.length;
      for (let i = 0; i < n; i++) {
        const a = (turn * i) / n;
        this.add(
          p
            .clone()
            .addScaledVector(u, r * cos(a))
            .addScaledVector(w, r * sin(a)),
          c,
          b,
        );
      }
      if (last !== undefined) this.join(last, start, n, true, false, r === 0);
      last = start;
    }
  }
  mesh(material, origin = new T.Vector3()) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(this.xyz, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(this.rgb, 3));
    g.setAttribute("flex", new T.Float32BufferAttribute(this.bend, 1));
    g.setIndex(this.index);
    g.translate(-origin.x, -origin.y, -origin.z);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    g.boundingSphere.radius += 0.4;
    const mesh = new T.Mesh(g, material);
    mesh.position.copy(origin);
    return mesh;
  }
}

export function anemone(g, p, rand) {
  const ripple = (a) => 0.08 * sin(5 * a) + 0.04 * sin(9 * a);
  g.lathe(
    p,
    48,
    [
      [0.34, -0.17, color(0x42205a)],
      [0.39, 0.09, color(0x91236d)],
      [0.6, 0.27, color(0xff51b9), 0.01],
      [0.64, 0.36, color(0xffafef), 0.02],
      [0.55, 0.38, color(0xb166ac), 0.01],
      [0.04, 0.34, color(0x57386f)],
      [0, 0.38, color(0xff854f)],
    ],
    (q, a) => {
      q.y += q.y * ripple(a) * 2;
      return q;
    },
  );
  // Phyllotaxis keeps the centre dense without visible concentric seams.
  for (let i = 0; i < 160; i++) {
    const a = i * 2.4,
      r = 0.59 * sqrt((i + 3) / 163),
      y = 0.33 + 2 * r * r * ripple(a);
    const foot = p.clone().add(polar(a, r, y));
    const tip = foot.clone().add(polar(a, r * 0.29, 0.3 + rand() * 0.14));
    const mint = color(0xb7fd87).lerp(color(0x59efba), rand());
    const mid = foot
      .clone()
      .lerp(tip, 0.52)
      .add(polar(a * 3, 0.05, 0));
    g.branch(5, [
      [foot, 0.035, color(0x28597a), 0.012],
      [mid, 0.034, mint, 0.04],
      [tip, 0.042, color(0xffffad), 0.091],
      [tip.clone().add(v(0, 0.028, 0)), 0, color(0xfff9e3), 0.1],
    ]);
  }
}

// A reticulate fan: each whorl forks into the next; some neighbours
// rejoin, leaving windows of different sizes between the pink ribs.
export function fan(g, p, rand, angle) {
  const base = color(0x9c1845),
    rose = color(0xff416f),
    blush = color(0xffb7a5);
  const bend = (q) => 0.032 * (q.y - p.y) ** 2;
  function stem(a, b, r, t) {
    const c = base.clone().lerp(rose, Math.min(1, t * 1.8));

    g.branch(3, [
      [a, 1.23 * r, c, bend(a)],
      [b, r, c.clone().lerp(blush, 0.35 * t), bend(b)],
    ]);
  }
  const foot = p.clone().add(v(0, 0.31, 0));
  stem(p.clone().add(v(0, -0.2, 0)), foot, 0.074, 0);
  let row = [foot];
  for (let i = 1; i <= 11; i++) {
    const t = i / 11,
      next = [],
      count = 4 * i + 1;
    for (let j = 0; j < count; j++) {
      const a = 2.85 * ((j + 0.6 * rand() - 0.3) / (count - 1) - 0.5);
      const r = t * (1.34 + 0.08 * sin(8 * a)) + 0.09 * rand();
      const q = v(r * sin(a), r * cos(a) + 0.16 * t, 0.19 * sin(5 * a) * t + 0.09 * rand())
        .applyAxisAngle(v(0, 1, 0), angle)
        .add(foot);
      const ancestor = row[Math.round((j * (row.length - 1)) / (count - 1))];
      stem(ancestor, q, 0.012 + 0.035 * (1 - t) ** 3, t);
      if (j > 0 && rand() < 0.56) stem(next[j - 1], q, 0.011, t);
      if (rand() < 0.56)
        g.lathe(q, 4, [
          [0, -0.032, rose, bend(q)],
          [0.031, 0, blush, bend(q)],
          [0, 0.036, blush, bend(q)],
        ]);
      next.push(q);
    }
    row = next;
  }
}

export function sponge(g, p, rand, s) {
  const hue = rand() < 0.55 ? 0xac70fa : 0x548aff;
  for (let i = 0; i < 6; i++) {
    const a = 2.4 * i,
      r = (0.09 + 0.06 * rand()) * s,
      h = (0.76 - 0.057 * i + 0.25 * rand()) * s;
    const offset = 0.059 * i * s;
    const rim = color(0x8bfffa).lerp(color(0xffd4fc), rand());
    g.lathe(
      p,
      7,
      [
        [r, -0.22 * s, color(0x18183c)],
        [1.21 * r, 0.5 * h, color(hue, 0.63)],
        [r, h * 0.96, color(hue)],
        [0.77 * r, h, rim],
        [0, 0.6 * h, color(0x0e0c29)],
      ],
      (q, b) => q.add(polar(a, offset * Math.max(0, q.y / h) + q.y * 0.26, q.x || q.z ? 0.02 * sin(b * 3 + a) : 0)),
    );
  }
}

export function antler(g, p, rand, s) {
  const c = color(rand() < 0.5 ? 0xff684d : 0x26dfdc),
    tip = color(0xffefb1);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const fork = p.clone().add(polar(a, 0.042 * i * s, (0.32 + 0.15 * rand()) * s));
    g.branch(4, [
      [p.clone().add(v(0, -0.1, 0)), 0.12 * s, c.clone().multiplyScalar(0.22)],
      [fork, 0.075 * s, c],
    ]);
    for (let j = -1; j <= 1; j++) {
      const q = fork.clone().add(polar(a + j * 1.34, 0.24 * s, s * (0.12 + 0.28 * rand())));
      const crown = q.clone().add(polar(a + j * 1.34, 0.04 * s, 0.085 * s));
      g.branch(3, [
        [fork, 0.069 * s, c],
        [q, 0.046 * s, c],
        [crown, 0.036 * s, tip],
        [crown.clone().add(v(0, 0.039 * s, 0)), 0, tip],
      ]);
    }
  }
}

export function shelf(g, p, rand, s) {
  const hue = rand() < 0.6 ? 0xff9235 : 0xff5339;
  for (let i = 0; i < 4; i++) {
    const a = 2.4 * i + rand(),
      span = s * (0.39 + 0.22 * rand());
    const height = 0.1 * i * s;
    g.lathe(
      p,
      13,
      [
        [0.11 * s, -0.21 * s, color(0x5c273a)],
        [span, 0.05 * s, color(hue, 0.45)],
        [1.02 * span, 0.09 * s, color(0xffdd7d)],
        [0.86 * span, 0.088 * s, color(hue)],
        [0, 0.015 * s, color(hue, 0.37)],
      ],
      (q, b) => {
        if (q.y > 0) {
          q.y += height + 0.16 * q.x + 0.085 * Math.hypot(q.x, q.z) * sin(a + 5 * b);
          q.add(polar(a, 0.25 * s, 0));
        }
        return q;
      },
    );
  }
}

// Curl the blade back towards the light and twist its edges as it rises.
function blade(g, p, a, span, h, w, c, flex) {
  let last;
  for (let i = 0; i <= 3; i++) {
    const t = i / 3,
      r = span * t;
    const q = p.clone().add(polar(a, r, h * t * (1.5 - 0.5 * t)));
    const tint = c.clone().lerp(color(0xe5ff71), t * t * 0.74);
    const cross = polar(a + PI / 2, w * (0.035 + sin(PI * t)), w * sin(a + 6 * t) * sin(PI * t));
    const start = g.add(q.clone().sub(cross), tint, flex + 0.07 * t);
    g.add(q.add(cross), tint, flex + 0.07 * t);
    if (i) g.join(last, start, 2, false);
    last = start;
  }
}
export function grass(g, p, rand, s) {
  for (let i = 0; i < 15; i++) {
    const a = i * 2.4;
    const q = p.clone().add(polar(a, 0.007 * i * s, -0.12));
    blade(g, q, a, 0.016 * i * s, (0.26 + 0.24 * rand()) * s, 0.04 * s, color(0x127755), 0);
  }
}
export function wrack(g, p, rand, s) {
  for (let i = 0; i < 5; i++) {
    const h = s * (1.06 + rand() * 0.86),
      a = 2.4 * i;
    const root = p.clone().add(v(0, -0.14, 0));
    const sections = [];
    for (let j = 0; j <= 8; j++) {
      const t = j / 8,
        flex = 0.19 * t * t;
      const q = root.clone().add(polar(a + t * 4, (0.15 + 0.047 * i) * s * t, h * t));
      const c = color(0x1e6152).lerp(color(0xafca2e), t);
      sections.push([q, 0.03 - 0.018 * t, c, flex]);
      if (j > 0) blade(g, q, j * 2.4 + a, 0.29 * s, 0.18 + 0.18 * t, 0.069 * s, c, flex);
    }
    g.branch(3, sections);
  }
}
