import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { onRamp } from "./garden-plan.js";
import { newspaper } from "./newsstand.js";
import { promenadeArt } from "./promenade-art.js";
import { deckY as y, sections, runner } from "./promenade-plan.js";

const vermilion = 0xb9422d,
  cedar = 0x974e36,
  blue = 0x193d42,
  bronze = 0x754233,
  gold = 0xf6b957;
const turn = Math.PI / 2;
const edges = [-1, 1];

function planks(c) {
  const rand = Math.random;
  for (let j = 0; j < 32; j++) {
    const v = j * 32;
    c.fillStyle = ["#ab6543", "#bf7b56", "#bc7351", "#c98759", "#aa6041"][Math.floor(rand() * 5)];
    c.fillRect(0, v, 2048, 32);
    for (let i = 0; i < 135; i++) {
      c.fillStyle = i % 2 ? "#fae7aa2e" : "#521f181e";
      c.fillRect(rand() * 2320 - 272, v + rand() * 32, rand() * 265, rand() * 2);
    }
    c.fillStyle = "#663423";
    c.fillRect(0, v, 2048, 2);
    c.fillStyle = "#fad096";
    c.fillRect(0, v + 2, 2048, 1);
    for (let x = Math.floor(rand() * 530); x < 2048; x += 530) {
      c.fillStyle = "#61392e";
      c.fillRect(x, v, 2, 32);
      for (const k of edges) c.fillRect(x + 7 * k, v + 13, 3, 3);
    }
  }
}
function paving(c) {
  planks(c);
  const rand = Math.random;
  c.fillStyle = "#18343b";
  c.fillRect(839, 0, 370, 1024);
  for (let j = 0; j < 4; j++)
    for (let i = -1; i < 8; i++) {
      const x = 883 + j * 71,
        v = i * 128 + (j % 2) * 64;
      c.fillStyle = ["#989693", "#b1a798", "#9f9990", "#bdb3a8", "#aaa699"][Math.floor(rand() * 5)];
      c.fillRect(x, v, 68, 125);
      c.fillStyle = "#ffe9ce9f";
      c.fillRect(x, v, 68, 2);
      c.fillRect(x, v, 2, 124);
      for (let k = 0; k < 255; k++) {
        c.fillStyle = k % 2 ? "#fffffc38" : "#5a423128";
        c.fillRect(x + rand() * 66, v + rand() * 123, rand() * 3.2, rand() * 2.7);
      }
    }
  for (const s of edges) {
    const x = 1024 + s * 163;
    c.fillStyle = "#dda763";
    for (const j of edges) c.fillRect(x + j * 17 - 1, 0, 3, 1024);
    for (let j = 0; j < 16; j++) {
      const v = j * 64;
      c.save();
      c.translate(x, v + 32);
      c.rotate(Math.PI / 4);
      c.fillRect(-8, -8, 16, 16);
      c.fillStyle = "#824732";
      c.fillRect(-4, -4, 8, 8);
      c.restore();
    }
  }
}
function floor(g) {
  const points = [],
    uv = [],
    indices = [];
  function cut(z, west, east) {
    const n = points.length / 3,
      center = runner(z);
    for (const x of [west, east]) {
      points.push(x, y, z);
      uv.push(0.5 + (x - center) / 10, z / 5);
    }
    if (n) indices.push(n - 2, n, n + 1, n - 2, n + 1, n - 1);
  }
  cut(...sections[0]);
  for (let j = 1; j < sections.length; j++) {
    const a = sections[j - 1],
      b = sections[j],
      steps = Math.ceil((b[0] - a[0]) * 3);
    for (let k = 1; k <= steps; k++) cut(...b.map((v, i) => T.MathUtils.lerp(a[i], v, k / steps)));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const map = paint(2048, 1024, paving),
    material = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffab70, emissiveIntensity: 0 });
  const deck = new T.Mesh(geometry, material);
  deck.castShadow = deck.receiveShadow = true;
  g.group.add(deck);
  return material;
}

function pile(g, x, z, a, cap) {
  g.box(x, 0.1, z, 0.193, 1.14, 0.193, bronze, a);
  g.box(x, 0.09, z, 0.218, 0.16, 0.218, blue, a);
  g.box(x, y + 0.45, z, 0.131, 0.9, 0.131, vermilion, a);
  g.box(x, y + 0.091, z, 0.163, 0.19, 0.163, blue, a);
  g.box(x, y + 0.194, z, 0.165, 0.029, 0.165, gold, a);
  g.box(x, y + 0.897, z, 0.168, 0.072, 0.168, blue, a);
  if (cap) {
    g.glow(x, y + 0.994, z, 0.127, 0.128, 0.127);
    g.box(x, y + 1.077, z, 0.205, 0.049, 0.205, blue, a);
    g.facet(x, y + 1.13, z, 0.172, 0.091, 0.172, gold, a);
  }
}
function guard(g, [ax, az], [bx, bz], open, firstPost = true) {
  const dx = bx - ax,
    dz = bz - az,
    a = Math.atan2(dx, dz),
    d = Math.hypot(dx, dz),
    x = (ax + bx) / 2,
    z = (az + bz) / 2;
  g.box(x, y - 0.202, z, 0.16, 0.391, d + 0.02, cedar, a);
  g.box(x, y - 0.35, z, 0.177, 0.087, d + 0.012, blue, a);
  if (open) return;
  g.box(x, y - 0.011, z, 0.173, 0.032, d + 0.006, bronze, a);
  g.block(x, z, 0.168, d + 0.055, a, y + 1.15);
  g.box(x, y + 0.852, z, 0.116, 0.099, d, blue, a);
  g.box(x, y + 0.788, z, 0.085, 0.034, d, gold, a);
  g.box(x, y + 0.216, z, 0.064, 0.065, d, vermilion, a);
  const n = Math.ceil(d / 2.3);
  for (let j = 0; j < n; j++) {
    if (j || firstPost) pile(g, ax + (dx * j) / n, az + (dz * j) / n, a, j === 0 && d > 1.72);
    const span = d / n;
    const count = Math.max(1, Math.round(span / 0.265));
    for (let i = 0; i < count; i++) {
      const t = (j + (i + 0.5) / count) / n;
      g.box(ax + dx * t, y + 0.498, az + dz * t, 0.031, 0.552, 0.03, blue, a);
    }
  }
}
function edgework(g) {
  let gate = false;
  for (let j = 1; j < sections.length; j++) {
    const [a, x, r] = sections[j - 1],
      [b, w, e] = sections[j];
    guard(g, [x, a], [w, b], false);
    const opening = onRamp((r + e) / 2, (a + b) / 2);
    guard(g, [r, a], [e, b], opening);
    if (opening && !gate) pile(g, r, a, 0, true);
    gate = opening;
  }
  const [start, left, right] = sections[0];
  guard(g, [right, start], [left, start], false, false);
  const [z, x, r] = sections.at(-1);
  pile(g, r, z, 0, true);
  guard(g, [x, z], [r, z], false);
}

// A circular borrowed view. Look west along the middle approach: the
// mountain occupies the aperture, with no mast or hanging lantern in it.
function moonGate(g) {
  const x = -51.34,
    h = y + 2.14;
  g.block(x, 0, 0.195, 2.96, 0, h + 1.51);
  const ring = g.form(new T.TorusGeometry(1, 0.049, 8, 72), new T.MeshLambertMaterial());
  for (const [r, shift, c] of [
    [1.383, 0, blue],
    [1.297, 0, vermilion],
    [1.352, 0.056, gold],
  ]) {
    ring(x + shift, h, 0, r, r, 1.37, c, turn);
  }
  for (const s of edges) {
    // The gate sits just beyond the curved apron, on independent piles.
    const z = s * 1.35;
    g.box(x, 0.088, z, 0.223, 1.382, 0.216, bronze);
    g.box(x, 0.019, z, 0.233, 0.197, 0.226, blue);
    g.box(x + 0.344, y - 0.23, z, 0.71, 0.27, 0.161, cedar);
    g.box(x, y + 0.123, z, 0.221, 0.256, 0.215, blue);
    g.box(x, y + 1.144, z, 0.172, 2.29, 0.152, vermilion);
    g.box(x, y + 1.102, z, 0.201, 0.347, 0.185, blue);
    g.box(x, y + 1.29, z, 0.215, 0.049, 0.198, gold);
    g.box(x, y + 0.951, z, 0.209, 0.036, 0.191, gold);
    g.facet(x + 0.107, y + 1.101, z, 0.068, 0.155, 0.119, gold);
    g.box(x, y + 1.76, z, 0.19, 0.048, 0.178, blue);
    g.box(x, y + 1.8, z, 0.181, 0.019, 0.175, gold);
  }
  for (let j = -12; j <= 12; j++) {
    const t = (j * Math.PI) / 18;
    g.box(
      x + 0.12,
      h + 1.355 * Math.cos(t),
      1.355 * Math.sin(t),
      0.016,
      j % 3 ? 0.052 : 0.094,
      j % 3 ? 0.014 : 0.027,
      blue,
      0,
      t,
    );
  }
}
// Inlaid wind rose on the spot where the sun clears the inner rim.
function sightingMark(g) {
  const map = paint(512, 512, (c) => {
    c.translate(256, 256);
    function enamel(r, color) {
      c.fillStyle = color;
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.fill();
    }
    enamel(256, "#50321e");
    enamel(249, "#ffd07d");
    enamel(240, "#183441");
    enamel(201, "#fac074");
    enamel(196, "#114d57");
    for (let i = 0; i < 32; i++) {
      c.fillStyle = "#ffe1a0";
      c.fillRect(-3, 209, 6, i % 4 ? 12 : 24);
      c.rotate(Math.PI / 16);
    }
    for (let i = 0; i < 8; i++) {
      const l = i % 2 ? 124 : 182;
      c.beginPath();
      c.moveTo(0, -l);
      c.lineTo(34, 0);
      c.lineTo(-32, 0);
      c.fillStyle = "#ffda89";
      c.fill();
      c.beginPath();
      c.moveTo(0, -l);
      c.lineTo(34, 0);
      c.lineTo(0, 0);
      c.fillStyle = "#b26b38";
      c.fill();
      c.rotate(Math.PI / 4);
    }
    enamel(53, "#19323e");
    enamel(46, "#ffce84");
    enamel(36, "#df5729");
  });
  const mark = new T.Mesh(new T.CircleGeometry(0.353, 48), new T.MeshLambertMaterial({ map }));
  mark.position.set(-48.4, y + 0.004, 0.43);
  mark.rotation.x = -turn;
  mark.receiveShadow = true;
  g.group.add(mark);
}
function furnish(g) {
  const sites = [];
  function add(type, x, z, yaw = -turn) {
    sites.push({ type, x, y, z, yaw });
  }
  add("seat", -49.1, -17.1);
  add("seat", -49.1, 17);
  add("tea", -45.25, 5.25);
  add("dango", -45.25, 10.7);
  for (const [x, z] of [
    [-48.66, -28.8],
    [-44.42, -21.7],
    [-45.3, -11.7],
    [-48.85, -1.98],
    [-48.83, 1.98],
    [-44.43, 14.1],
    [-48.28, 20.56],
    [-44.54, 26.43],
    [-49.04, 28.3],
  ])
    add("lantern", x, z, turn);
  for (const [x, z, x2, z2] of [
    [-48.89, -8.42, -44.43, -8.22],
    [-48.86, 2.8, -44.38, 2.67],
    [-48.47, 13.42, -44.41, 13.14],
  ])
    sites.push({ type: "lights", x, y, z, x2, z2, yaw: 0 });
  return promenadeArt(g, sites);
}
export function promenade(g) {
  const surface = floor(g);
  edgework(g);
  moonGate(g);
  sightingMark(g);
  const stalls = furnish(g),
    paper = newspaper(g, -45.37, y, -5.65, -turn);
  return (frame) => {
    surface.emissiveIntensity = frame.night * 0.32;
    stalls(frame);
    paper(frame);
  };
}
