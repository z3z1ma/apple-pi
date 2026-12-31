import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { coast, ground, shoreline } from "./shore-plan.js";

function granite(c, r) {
  c.fillStyle = "#897973";
  c.fillRect(0, 0, 1024, 1024);
  for (let j = 0; j < 20; j++)
    for (let i = -1; i < 10; i++) {
      const x = 102.4 * (i + 0.5 * (j % 2)),
        y = 51.2 * j;
      c.fillStyle = "#e4d6b9";
      c.beginPath();
      c.roundRect(x + 1, y + 1, 101, 50, 4);
      c.fill();
      c.fillStyle = ["#c6b195", "#c2b297", "#c3a68a", "#b4a592", "#b8a990", "#bfab92"][Math.floor(r() * 6)];
      c.beginPath();
      c.roundRect(x + 2, y + 3, 99, 47, 5);
      c.fill();
    }
  for (let j = 0; j < 51000; j++) {
    c.fillStyle = j % 2 ? "#81656a2a" : "#fffdec45";
    c.fillRect(r() * 1024, r() * 1024, 1 + r() * 6, 1 + r() * 3);
  }
}
function timber(c, r) {
  c.fillStyle = "#623f36";
  c.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 24; i++) {
    const x = (i * 1024) / 24;
    c.fillStyle = "#fad6a1";
    c.fillRect(x + 1, 0, 41, 1024);
    c.fillStyle = ["#c48963", "#ad674a", "#ce9466", "#b77851", "#b37553"][Math.floor(r() * 5)];
    c.fillRect(x + 3, 0, 39, 1024);
    for (let j = 0; j < 160; j++) {
      c.fillStyle = j % 2 ? "#683d331a" : "#ffd39e2a";
      c.fillRect(x + 4 + r() * 33, r() * 1024, r() * 3, r() * 230);
    }
    for (const y of [18, 1006])
      for (const dx of [10, 34]) {
        c.fillStyle = "#714439";
        c.beginPath();
        c.arc(x + dx, y, 2.4, 0, 7);
        c.fill();
      }
  }
}
// The two ribbons share vertices all the way around the coves. Below
// the ridge, use metre sections to follow the compound grade to 3mm.
function ribbon(g, deck) {
  const pos = [],
    uv = [],
    index = [];
  const ends = shoreline
    .map(([x]) => x)
    .concat([37, 38, 40, 41, 42, 43, 44])
    .sort((a, b) => a - b);
  for (const [j, x] of ends.entries()) {
    const end = coast(x),
      rows = deck ? [end - 4, end] : [38, 39, 40, 41, 42, 43, 44, 45, 46, end - 4];
    for (const [i, z] of rows.entries()) {
      const n = pos.length / 3,
        a = n - rows.length;
      pos.push(x, ground(x, z), z);
      uv.push(x / 5, deck ? i : -z / 5);
      if (i && j) index.push(a - 1, a, n, n, n - 1, a - 1);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const map = paint(1024, 1024, (c) => (deck ? timber : granite)(c, g.r));
  const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ map }));
  mesh.receiveShadow = true;
  g.group.add(mesh);
}
const ink = 0x263e47;
function rail(g, x, z, length, yaw, y = 0) {
  const n = Math.ceil(length / 2.3);
  g.block(x, z, length, 0.16, yaw, y + 0.93);
  for (const h of [0.34, 0.65, 0.89])
    g.box(x, y + h, z, length + 0.04, h === 0.89 ? 0.084 : 0.029, 0.083, h === 0.89 ? 0xb97448 : ink, yaw);
  for (let k = 0; k <= n; k++) {
    const t = (k / n - 0.5) * length,
      px = x + t * Math.cos(yaw),
      pz = z - t * Math.sin(yaw);
    g.box(px, y + 0.46, pz, 0.12, 0.96, 0.12, ink, yaw);
    g.box(px, y + 0.96, pz, 0.15, 0.06, 0.15, 0xdbac69, yaw);
  }
}
function seaWall(g, a, b) {
  const [x, z] = a,
    dx = b[0] - x,
    dz = b[1] - z,
    yaw = Math.atan2(-dz, dx),
    l = Math.hypot(dx, dz),
    px = x + dx / 2,
    pz = z + dz / 2;
  const behind = (offset) => [px - offset * Math.sin(yaw), pz - offset * Math.cos(yaw)];
  const [u, v] = behind(0.26);
  g.box(u, -1.11, v, l + 0.26, 2.16, 0.55, 0x536264, yaw);
  g.box(u, -0.095, v, l + 0.22, 0.18, 0.64, 0x865039, yaw);
  g.box(px, -0.38, pz, l + 0.04, 0.13, 0.21, 0xa27151, yaw);
  // Keep the border on the actual joint even at sharp bends.
  g.box(px, 0.008, pz - 4, l + 0.035, 0.016, 0.12, 0x7f4936, yaw);
  g.box(px, 0.008, pz - 3.88, l * 0.98, 0.016, 0.017, 0xfad48a, yaw);
  const [rx, rz] = behind(0.11);
  if (Math.abs(px + 33) < 2.6 || Math.abs(px - 21) < 3) return;
  rail(g, rx, rz, l, yaw);
}
function compass(c) {
  c.translate(512, 512);
  for (const [radius, color] of [
    [505, "#885642"],
    [498, "#f1cb84"],
    [479, "#214f59"],
    [407, "#e1b660"],
    [398, "#ebdfbb"],
  ]) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(0, 0, radius, 0, 7);
    c.fill();
  }
  for (let i = 0; i < 64; i++) {
    c.rotate(Math.PI / 32);
    c.fillStyle = "#ffe4ac";
    c.fillRect(-4, 419, 8, i % 4 ? 17 : 46);
  }
  for (let i = 0; i < 16; i++) {
    const l = i % 2 ? 237 : i % 4 ? 302 : 386;
    for (const sign of [-1, 1]) {
      c.fillStyle = sign === 1 ? "#287481" : "#183b4c";
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(sign * 55, 92);
      c.lineTo(0, l);
      c.fill();
    }
    c.rotate(Math.PI / 8);
  }
  c.fillStyle = "#e97141";
  c.beginPath();
  c.arc(0, 0, 78, 0, 7);
  c.fill();
}
export function waterfront(g) {
  ribbon(g, false);
  ribbon(g, true);
  const joins = [...shoreline, ...[-35.6, -30.4, 18, 24].map((x) => [x, coast(x)])].sort(([a], [b]) => a - b);
  for (let i = 1; i < joins.length; i++) seaWall(g, joins[i - 1], joins[i]);
  for (const x of [-44, 60]) {
    const length = coast(x) - 46;
    rail(g, x, 46 + length / 2, length, Math.PI / 2);
    g.box(x, -1, 42 + length / 2, 0.4, 1.98, length + 8, 0x536264);
    for (let j = 39; j < 46; j++) rail(g, x, j + 0.5, 1, Math.PI / 2, ground(x, j + 0.5));
  }
  const rose = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map: paint(1024, 1024, compass), alphaTest: 0.4 }),
    false,
  );
  rose(42, 0.01, 82, 6.9, 6.9, 1, 0xffffff, 0, -Math.PI / 2);
}
