import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { walks, altitude } from "./highland.js";
import { offTrail } from "./mountain-forest.js";

const granite = 0x878479,
  ink = 0x263c3f,
  bronze = 0x365959,
  brass = 0xd59a4b;
function lay(pose, x, z) {
  const dx = altitude(x + 0.35, z) - altitude(x - 0.35, z),
    dz = altitude(x, z + 0.35) - altitude(x, z - 0.35);
  pose.quaternion.premultiply(
    new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(-dx, 0.7, -dz).normalize()),
  );
}
function lantern(g, x, z, s) {
  const y = altitude(x, z);
  const stone = (h, w, d, tint) => g.stone(x, y + h * s, z, w * s, d * s, w * s, tint, Math.PI / 8);
  stone(-0.12, 0.54, 0.41, granite);
  stone(0.12, 0.37, 0.096, ink);
  stone(0.36, 0.25, 0.46, granite);
  stone(0.57, 0.51, 0.072, bronze);
  stone(0.617, 0.35, 0.036, brass);
  g.glow(x, y + 0.742 * s, z, 0.216 * s, 0.26 * s, 0.216 * s);
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      g.box(x + i * 0.105 * s, y + 0.74 * s, z + j * 0.105 * s, 0.027 * s, 0.27 * s, 0.027 * s, ink);
  stone(0.89, 0.58, 0.083, ink);
  stone(0.962, 0.39, 0.083, bronze);
  stone(1.038, 0.127, 0.12, brass);
  lay(g.shine(x, z, 3.15 * s, y + 0.044), x, z);
  g.block(x, z, 0.45 * s, 0.45 * s, 0, y + 1.1 * s);
}
function portrait(c) {
  c.fillStyle = "#214752";
  c.fillRect(0, 0, 320, 896);
  c.fillStyle = "#ffc163";
  c.beginPath();
  c.arc(160, 302, 98, 0, 7);
  c.fill();
  for (let i = 0; i < 5; i++) {
    c.fillStyle = ["#f2ccac", "#db997e", "#b95e4c", "#553c45", "#152e39"][i];
    c.beginPath();
    c.moveTo(0, 896);
    for (let j = 0; j <= 41; j++)
      c.lineTo(j * 8, 325 + i * 51 + 64 * Math.sin(j * 0.108 + i * 2.57) + 7 * Math.sin(j * 0.74 + i));
    c.lineTo(320, 896);
    c.fill();
  }
  c.textAlign = "center";
  c.fillStyle = "#ffe4c4";
  c.font = "500 61px serif";
  c.fillText("山 道", 160, 140);
  c.font = "600 54px system-ui";
  c.fillText("North", 160, 676);
  c.fillText("Gate", 160, 739);
  c.fillStyle = "#ed714a";
  c.fillRect(32, 804, 256, 7);
}
function northGate(g) {
  const art = paint(320, 896, portrait);
  const material = new T.MeshLambertMaterial({ map: art, emissiveMap: art, emissive: 0x5c5144 });
  const banner = g.form(new T.PlaneGeometry(), material, false);
  for (const i of [-1, 1]) {
    const x = i * 2.86,
      z = -38.79;
    g.stone(x, 0.3, z, 0.78, 0.6, 0.78, granite);
    g.box(x, 2.04, z, 0.19, 3.18, 0.19, ink);
    g.box(x, 3.53, z, 0.26, 0.07, 0.26, brass);
    g.box(x, 3.27, z, 1.12, 0.076, 0.074, 0xbb7143);
    g.box(x, 0.94, z, 0.92, 0.058, 0.092, ink);
    for (const side of [-1, 1]) banner(x, 2.1, z + side * 0.132, 0.83, 2.31, 1, 0xffffff, side > 0 ? 0 : Math.PI);
    g.block(x, z, 0.76, 0.76, 0, 3.6);
    lantern(g, i * 1.85, -37.54, 1.03);
  }
}
function milestone(g, x, z, yaw, labels) {
  const y = altitude(x, z);
  const art = paint(768, 368, (c) => {
    c.fillStyle = "#243e41";
    c.fillRect(0, 0, 768, 368);
    c.fillStyle = "#e8a259";
    c.fillRect(24, 24, 10, 320);
    c.fillStyle = "#ffcb95";
    c.font = "bold 33px system-ui";
    c.fillText("山    /    M O U N T A I N    G A R D E N", 70, 81);
    c.font = "bold 67px system-ui";
    labels.forEach(([arrow, name], idx) => {
      c.fillStyle = "#ffbd8b";
      c.fillText(arrow, 68, 199 + idx * 110);
      c.fillStyle = "#fff7da";
      c.fillText(name, 176, 199 + idx * 110, 538);
    });
  });
  const panel = new T.Mesh(
    new T.PlaneGeometry(1.68, 0.805),
    new T.MeshLambertMaterial({ map: art, emissiveMap: art, emissive: 0x777777 }),
  );
  panel.rotation.y = yaw;
  panel.position.set(x + 0.087 * Math.sin(yaw), y + 1.38, z + 0.087 * Math.cos(yaw));
  g.group.add(panel);
  g.box(x, y + 0.54, z, 0.176, 1.35, 0.116, ink, yaw);
  g.box(x, y + 1.38, z, 1.75, 0.881, 0.149, 0xbe7b49, yaw);
  g.box(x, y + 1.85, z, 1.91, 0.09, 0.34, ink, yaw);
  g.block(x, z, 1.75, 0.16, yaw, y + 1.9);
  g.action({
    id: `ridgeMap${z}`,
    label: "Mountain map",
    kind: "map",
    x,
    y: y + 1.38,
    z,
    w: 1.75,
    h: 0.89,
    d: 0.18,
    yaw,
  });
}
function beside(route, k, offset) {
  const [x, , z] = route[k],
    [u, , v] = route[k - 1],
    [a, , b] = route[k + 1];
  const yaw = Math.atan2(b - v, a - u);
  return [x + Math.sin(yaw) * offset, z - Math.cos(yaw) * offset];
}
function ascent(g, route) {
  for (let k = 9; k < route.length - 4; k += 13) {
    const [x, z] = beside(route, k, k % 2 ? 1.74 : -1.74);
    if (z > -41 || !offTrail(x, z, 1.61) || (Math.abs(x) < 10.9 && z < -61 && z > -80)) continue;
    if (Math.hypot(x - 4.27, z + 60.93) > 1.36) lantern(g, x, z, 0.92);
  }
}
function handline(g, route) {
  for (const side of [-1, 1]) {
    let prev;
    for (let k = 4; k < route.length - 3; k += 4) {
      const [x, z] = beside(route, k, side * 2.05);
      const y = altitude(x, z);
      g.stone(x, y + 0.286, z, 0.17, 1.05, 0.17, 0x7e543c);
      g.stone(x, y + 0.84, z, 0.173, 0.078, 0.173, brass);
      g.block(x, z, 0.17, 0.17, 0, y + 0.9);
      const p = new T.Vector3(x, y + 0.722, z);
      if (prev) {
        const mid = prev.clone().lerp(p, 0.5);
        mid.y -= 0.117;
        g.stem(prev, mid, 0.057, 0xb58f58);
        g.stem(mid, p, 0.057, 0xb58f58);
        const dir = p.clone().sub(prev);
        g.block(mid.x, mid.z, 0.04, Math.hypot(dir.x, dir.z), Math.atan2(dir.x, dir.z), mid.y + 0.22);
      }
      prev = p;
    }
  }
}
export function trailhead(g) {
  northGate(g);
  milestone(g, 2.12, -42, -0.49, [
    ["↑", "Twin Veils"],
    ["↑", "Mistfall Tea"],
  ]);
  milestone(g, 4.27, -60.93, -0.38, [
    ["←", "Mistfall Tea"],
    ["→", "Telescope"],
  ]);
  milestone(g, -18.6, -92.4, 0.37, [
    ["↗", "Ridge Crossing"],
    ["→", "Telescope"],
  ]);
  for (const route of walks) ascent(g, route);
  handline(g, walks[3]);
}
