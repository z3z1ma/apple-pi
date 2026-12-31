import * as T from "./graphics.js";
import { steeringWheel } from "./ferry-deck.js";
import { batch } from "./batch.js";
import { paint } from "./garden-art.js";
import { pier, breakwater, harborLights } from "./harbor-plan.js";
import { lighthouse } from "./harbor-beacon.js";
import { casting } from "./harbor-pier.js";

const sides = [-1, 1],
  iron = 0x273944,
  brass = 0xf2b25c,
  sea = 0x257073;

// Painted in metre repeats, so the joins and nail spacing carry through
// from the long jetty to the wider casting platform at its end.
function boards(c, r) {
  c.fillStyle = "#603931";
  c.fillRect(0, 0, 1024, 1024);
  const plank = ["#b77957", "#bb8262", "#d29566", "#c99471", "#bc7557"];
  for (let i = 0; i < 16; i++) {
    const y = i * 64;
    c.fillStyle = "#f6d5a1";
    c.fillRect(0, y + 2, 1024, 61);
    c.fillStyle = plank[Math.floor(r() * 5)];
    c.fillRect(0, y + 4, 1024, 59);
    for (let k = 0; k < 240; k++) {
      c.fillStyle = k % 3 ? "#5d273523" : "#fff2be4a";
      c.fillRect(r() * 1060 - 36, y + 5 + r() * 55, r() * 166 + 6, r() * 2);
    }
    for (let k = 0; k < 2; k++) {
      const x = r() * 880 + 72,
        v = y + 17 + r() * 28;
      for (let j = 4; j > 0; j--) {
        c.fillStyle = j % 2 ? "#59261e6b" : "#fff6b32e";
        c.beginPath();
        c.ellipse(x, v, j * j * 2.8, j * 2.5, 0.012, 0, 7);
        c.fill();
      }
    }
    for (const x of [14, 1010])
      for (const dy of [18, 47]) {
        c.fillStyle = "#58382e";
        c.beginPath();
        c.arc(x, y + dy, 3, 0, 7);
        c.fill();
        c.fillStyle = "#edce95";
        c.fillRect(x - 1, y + dy - 2, 2, 2);
      }
  }
}
function setts(c, r) {
  c.fillStyle = "#635f60";
  c.fillRect(0, 0, 1024, 1024);
  for (let j = 0; j < 16; j++)
    for (let i = -1; i < 8; i++) {
      const x = i * 128 + 64 * (j % 2),
        y = j * 64;
      const color = ["#b5ada4", "#b2aaa0", "#a9a09c", "#c1b6a2", "#bab4a7"][Math.floor(r() * 5)];
      for (const n of [2, 4]) {
        c.fillStyle = n === 2 ? "#f6dcb7" : color;
        c.beginPath();
        c.roundRect(x + n, y + n, 125 - n, 62 - n, r() * 7 + 3);
        c.fill();
      }
    }
  for (let i = 0; i < 37500; i++) {
    c.fillStyle = i % 2 ? "#493b453d" : "#fffcea5c";
    c.fillRect(r() * 1024, r() * 1024, r() * 10 + 1, r() * 5 + 1);
  }
}
function floor(g, areas, draw) {
  const timber = areas === pier;
  const surface = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map: paint(1024, 1024, (c) => draw(c, g.r)) }),
    false,
  );
  for (const [a, b, c, d] of areas) {
    const x = (a + b) / 2,
      z = (c + d) / 2,
      w = b - a,
      l = d - c;
    const h = timber ? 0.24 : 1.95;
    g.box(x, -h / 2 - 0.008, z, w, h, l, timber ? 0x814e3b : 0x515664);
    const nx = Math.round(w / 5),
      nz = Math.round(l / 4);
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++)
        surface(a + (w * (i + 0.5)) / nx, 0, c + (l * (j + 0.5)) / nz, w / nx, l / nz, 1, 0xffffff, 0, -Math.PI / 2);
  }
}
function lantern(g, x, z) {
  g.ao(x, z, 1.5, 1.5);
  g.shine(x, z, 5.4);
  g.block(x, z, 0.38, 0.38, 0, 2.73);
  for (const [y, h, w, c] of [
    [0.24, 0.54, 0.34, iron],
    [1.2, 1.9, 0.136, iron],
    [0.55, 0.1, 0.24, brass],
    [2.04, 0.08, 0.26, brass],
    [2.12, 0.12, 0.44, iron],
    [2.61, 0.12, 0.56, sea],
    [2.73, 0.15, 0.23, brass],
  ])
    g.round(x, y, z, w, h, w, c);
  g.glow(x, 2.36, z, 0.31, 0.4, 0.31);
  for (const i of sides) for (const j of sides) g.box(x + i * 0.155, 2.36, z + j * 0.155, 0.042, 0.42, 0.042, iron);
}
function lookout(g, x, z) {
  g.ao(x, z, 3.4, 1.43);
  g.block(x, z, 2.15, 0.65, 0, 0.54);
  for (const i of sides) {
    g.box(x + i * 0.76, 0.2, z, 0.25, 0.4, 0.61, sea);
    g.seat(`harbor${x + i}_${z}`, x + i * 0.5, 0.465, z, Math.PI);
  }
  for (let j = -2; j <= 2; j++) g.box(x, 0.424, z + j * 0.127, 2.15, 0.082, 0.117, j % 2 ? 0xc57d46 : 0xe29a56);
}
// The granite curb sits atop the wall. Random battered slabs below it
// break up the waterline without encroaching on the level walking surface.
function wall(g, x, z, len, yaw = 0) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw),
    n = Math.ceil(len / 1.48),
    w = len / n;
  g.block(x, z, len, 0.42, yaw, 0.58);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * w - len / 2,
      u = x + c * t,
      v = z - s * t;
    g.box(u, 0.2, v, w - 0.02, 0.43, 0.39, i % 2 ? 0x726e70 : 0x807976, yaw);
    g.box(u, 0.451, v, w - 0.012, 0.12, 0.49, 0xdac5a4, yaw);
    for (let k = 0; k < 3; k++) {
      const a = t + w * (g.r() - 0.5),
        b = g.r() * 1.2;
      g.facet(
        x + c * a + s * b,
        -0.82 + g.r() * 0.29,
        z - s * a + c * b,
        1.3 + g.r(),
        0.86 + g.r() * 0.55,
        1.12 + g.r(),
        [0x44465a, 0x6e6363, 0x5b5661][k],
        g.r() * 6,
        0.25,
        0.23,
      );
    }
  }
}
function channel(g) {
  floor(g, breakwater, setts);
  for (const side of sides) {
    const x = -33 + side * 2.37;
    wall(g, x, 91.5, 13, (side * Math.PI) / 2);
    wall(g, -33 + side * 4.16, 98.23, 3.25, Math.PI);
    wall(g, -33 + side * 5.77, 104.5, 13, (side * Math.PI) / 2);
    lookout(g, -33 + side * 3.81, 108.42);
  }
  wall(g, -33, 110.77, 11.12);
}
function piles(g, x, zs) {
  const point = (z, y) => new T.Vector3(x, y, z);
  for (const [i, z] of zs.entries()) {
    g.round(x, -0.5, z, 0.396, 3.2, 0.396, 0x60392e);
    for (const y of [-0.35, 0.22, 0.92]) g.round(x, y, z, 0.432, 0.107, 0.432, iron);
    g.round(x, 1.107, z, 0.41, 0.04, 0.41, 0xe5b47c);
    if (i === 0) continue;
    const start = zs[i - 1];
    for (const h of [0.57, 0.89]) {
      let p = point(start, h);
      for (let k = 1; k <= 6; k++) {
        const t = k / 6,
          q = point(start + (z - start) * t, h - 0.8 * t * (1 - t));
        g.stem(p, q, 0.064, 0xe5bb82);
        p = q;
      }
    }
  }
}
function jetty(g) {
  floor(g, pier, boards);
  for (const s of sides) {
    const x = 21 + s * 2.75,
      outer = 21 + s * 5.75;
    piles(g, x, [83, 86, 89, 92, 95, 98, 101, 104]);
    piles(g, outer, [105.3, 109, 112.7]);
    for (const [u, z, len] of [
      [x, 93.5, 23],
      [outer, 109, 8],
    ]) {
      g.block(u, z, 0.4, len, 0, 1.13);
      g.box(u, -0.33, z, 0.35, 0.35, len, 0x573730);
      g.box(u, 0.056, z, 0.31, 0.127, len, 0x9a5941);
    }
    for (const z of [105.21, 112.74]) {
      const u = 21 + s * 4.37;
      g.block(u, z, 3.17, 0.36, 0, 0.87);
      for (const y of [0.36, 0.82]) g.box(u, y, z, 3.04, 0.12, 0.14, y > 0.5 ? 0xcf7747 : iron);
    }
    lookout(g, 21 + 3.96 * s, 109.9);
  }
  g.block(21, 112.81, 5.86, 0.6, 0, 1.36);
  g.box(21, 0.36, 112.72, 5.69, 0.11, 0.125, iron);
  g.box(21, 0.79, 112.72, 5.69, 0.13, 0.19, sea);
  for (const u of [18.25, 19.57, 22.43, 23.75]) g.round(u, -0.44, 112.72, 0.32, 2.72, 0.32, iron);
  casting(g);
}
// The hub sits on the brass point of the wind rose, in reach of the
// lookout. The departure board faces back up the street, toward −Z.
function sailing(g) {
  const x = 42,
    z = 82;
  g.ao(x, z, 2, 1.5);
  g.shine(x, z, 4);
  g.block(x, z, 1.2, 0.54, 0, 1.81);
  g.action({ id: "voyage", kind: "voyage", label: "Set sail", x, y: 1.01, z, w: 1.36, h: 1.77, d: 0.64 });
  for (const [y, w, h, color] of [
    [0.08, 0.99, 0.14, iron],
    [0.16, 0.88, 0.05, brass],
    [0.28, 0.8, 0.2, sea],
    [0.42, 0.61, 0.12, iron],
    [0.85, 0.34, 0.87, sea],
    [1.18, 0.38, 0.12, brass],
    [1.3, 0.35, 0.14, iron],
    [1.41, 0.32, 0.1, brass],
  ])
    g.round(x, y, z + 0.08, w, h, w, color);
  const wheel = batch(steeringWheel(g.group));
  wheel.position.set(x, 1.23, z - 0.19);
  wheel.rotation.x = 0.12;
  wheel.scale.setScalar(1.69);
  g.box(x, 0.406, z - 0.333, 1.34, 0.41, 0.09, brass);
  const sign = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({
      map: paint(1024, 288, (c) => {
        c.fillStyle = "#123a46";
        c.fillRect(0, 0, 1024, 288);
        c.strokeStyle = "#e6b569";
        c.lineWidth = 6;
        c.strokeRect(14, 14, 996, 260);
        c.textAlign = "center";
        c.fillStyle = "#ffe29e";
        c.font = "bold 47px Georgia";
        c.fillText("✦   P E T R E L   ✦", 512, 80);
        c.font = "bold 144px Georgia";
        c.fillStyle = "#fff3d6";
        c.fillText("Set sail", 512, 224);
      }),
    }),
    false,
  );
  sign(x, 0.406, z - 0.381, 1.3, 0.37, 1, 0xffffff, Math.PI);
}
export function harbor(nursery) {
  const round = nursery.form(new T.CylinderGeometry(0.5, 0.5, 1, 12), new T.MeshLambertMaterial());
  const g = { ...nursery, round };
  for (const [x, z] of harborLights) lantern(g, x, z);
  channel(g);
  jetty(g);
  sailing(g);
  // Five crossed slabs approximate a round tower for the body and camera.
  for (let i = 0; i < 5; i++) g.block(-33, 104, 5.24, 1.66, (i * Math.PI) / 5, 18.6);
  return lighthouse(g);
}
