import { paint, patch, skin, tau } from "./dive-skin.js";

function shield(c, random, points) {
  const x = points.reduce((v, p) => v + p[0], 0) / points.length;
  const y = points.reduce((v, p) => v + p[1], 0) / points.length + 14;
  const edge = new Path2D();
  for (const [a, b] of points) edge.lineTo(a, b);
  edge.closePath();
  const base = c.createRadialGradient(x, y, 3, x, y, 118);
  base.addColorStop(0, "#674321");
  base.addColorStop(0.56, random() > 0.47 ? "#af692e" : "#96712d");
  base.addColorStop(0.86, "#c39a47");
  base.addColorStop(1, "#664323");
  c.fillStyle = base;
  c.fill(edge);
  c.save();
  c.clip(edge);
  for (let i = 0; i < 230; i++) {
    const a = tau * random(),
      r = 14 + random() * 75;
    c.fillStyle = i % 2 ? "#ffda715a" : "#27111148";
    c.beginPath();
    c.ellipse(x + r * Math.cos(a), y + r * Math.sin(a), 4 + random() * 28, random() * 3, a, 0, tau);
    c.fill();
  }
  for (let i = 0; i < 4; i++) {
    const s = 1 - 0.058 * i;
    c.strokeStyle = i % 2 ? "#522c1944" : "#ffdc8355";
    c.lineWidth = 3;
    c.save();
    c.translate(x * (1 - s), y * (1 - s));
    c.scale(s, s);
    c.stroke(edge);
    c.restore();
  }
  c.restore();
  c.lineWidth = 8;
  c.strokeStyle = "#efc16c";
  c.stroke(edge);
  c.lineWidth = 4;
  c.strokeStyle = "#352d1c";
  c.stroke(edge);
}
// Green turtles have five vertebral and four pairs of costal scutes.
function dorsal(c, random) {
  c.translate(384, 384);
  c.fillStyle = "#fae3ac";
  c.fillRect(-384, -384, 768, 768);
  c.lineJoin = "round";
  const edge = [
    [-88, -283],
    [-43, -207],
    [-107, -130],
    [-58, -64],
    [-112, 22],
    [-59, 94],
    [-96, 163],
    [-43, 211],
    [-71, 252],
    [0, 300],
  ];
  const rim = [
    [0, -308],
    [-88, -283],
    [-165, -228],
    [-229, -148],
    [-264, -56],
    [-262, 43],
    [-233, 134],
    [-183, 210],
    [-99, 272],
    [0, 300],
  ];
  const ends = [1, 3, 5, 7, 9];
  for (let i = 0; i < 5; i++) {
    const half = edge.slice(Math.max(i * 2 - 1, 0), 2 * i + 2);
    if (!i) half.unshift(rim[0]);
    shield(c, random, [...half, ...half.toReversed().map(([x, y]) => [-x, y])]);
  }
  for (const s of [1, -1]) {
    c.save();
    c.scale(s, 1);
    for (let i = 0; i < 4; i++) {
      const row = edge.slice(2 * i, 2 * i + 3),
        outer = rim.slice(ends[i], ends[i + 1] + 1);
      shield(c, random, [...row, ...outer.reverse()]);
    }
    for (let i = 0; i < 9; i++) {
      const [x, y] = rim[i],
        [a, b] = rim[i + 1];
      shield(c, random, [
        [x, y],
        [a, b],
        [a * 1.16, b * 1.16],
        [x * 1.16, y * 1.16],
      ]);
    }
    c.restore();
  }
}
function ventral(c) {
  c.fillStyle = "#ffebae";
  c.fillRect(0, 0, 768, 768);
  c.translate(384, 384);
  c.lineCap = "round";
  c.lineWidth = 5;
  c.strokeStyle = "#cf9558";
  c.stroke(
    new Path2D(
      "M0 -280L0 270 M-130 -180L0 -157L130 -180 M-200 -81L0 -58L200 -81 M-240 24L0 35L240 24 M-194 151L0 130L194 151 M-100 219L0 200L100 219",
    ),
  );
}
function shell(upper) {
  return patch(64, 18, (u, v) => {
    const a = tau * u,
      q = (v * Math.PI) / 2,
      r = Math.sin(q),
      f = Math.cos(a),
      scallop = 0.006 * Math.cos(24 * a) * r ** 12;
    const x = Math.sin(a) * r * (0.407 - 0.048 * f + scallop),
      z = 0.025 + r * (0.54 + scallop) * f;
    const y = 0.01 + (upper ? 0.275 : -0.137) * Math.cos(q) ** 1.45 - 0.034 * r * r * f;
    return [x, y, z, 0xffffff, 0.5 + x * 1.13, 0.5 + (z - 0.025) * 0.88];
  });
}
export function carapace(parent) {
  skin(parent, [shell(true)], paint(768, 768, dorsal));
  skin(
    parent,
    [shell(false)],
    paint(384, 384, (c) => {
      c.scale(0.5, 0.5);
      ventral(c);
    }),
  );
}
