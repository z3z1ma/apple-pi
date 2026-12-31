import { foliage } from "./garden-lens.js";
import { shore } from "./shore.js";
import { highlands } from "./mountain.js";
import { tailor } from "./tailor.js";
import { boarding } from "./ferry.js";
import { foot, ridge } from "./garden-ridge.js";
import { ridgeGarden, shade } from "./garden-terrace.js";
import { glasshouse } from "./conservatory.js";
import * as T from "./graphics.js";
import { nursery, paint, pondPrint } from "./garden-art.js";
import { ponds } from "./garden-water.js";

import { approaches } from "./garden-quay.js";
import { promenade } from "./promenade.js";
import { grove } from "./garden-plan.js";
import { earth, causeway } from "./garden-paths.js";
import { details, verges } from "./garden-craft.js";
const tau = Math.PI * 2,
  ink = 0x304044,
  wood = 0xb96939,
  stone = 0xbcb7a4;
const both = [-1, 1];
function crown(g, p, s, card, full) {
  for (let i = 0; i < (full ? 15 : 7); i++) {
    const a = i * 2.4,
      r = g.r() * 0.95 * s;
    const tint = new T.Color().setScalar(0.65 + g.r() * 0.65);
    card(
      p.x + r * Math.cos(a),
      p.y + s * (g.r() - 0.4),
      p.z + r * Math.sin(a),
      s * (1.28 + g.r()),
      s * 1.32,
      1,
      tint,
      a,
      0.09 + g.r() * 0.93,
      g.r() - 0.5,
    );
  }
}
function trunk(g, x, z, s, bark) {
  const root = new T.Vector3(x, ridge(x), z),
    bend = root.clone().add(new T.Vector3(0.37 - g.r() * 0.74, 1.3, 0.19).multiplyScalar(s));
  const fork = bend.clone().add(new T.Vector3(0.52 - g.r(), 0.88, -0.39).multiplyScalar(s));
  // Lift the orchard boughs above head height and espalier the two
  // crowns framing the glasshouse, keeping the fanlight in view.
  if (x > foot) {
    bend.y = root.y + Math.max(2.16, 1.3 * s);
    bend.x = x + 0.45 * (bend.x - x);
    fork.y = bend.y + 0.88 * s;
  }
  g.branch(root, bend, 0.58 * s, bark);
  g.branch(bend, fork, 0.43 * s, bark);
  g.block(x, z, 0.62 * s, 0.62 * s, 0, x > foot ? fork.y + 0.42 * s : 2.6 * s);
  shade(g, x, z, 3 * s, 2.7 * s);
  return { bend, fork };
}
function tree(g, x, z, s, card, full = true) {
  const bark = card === g.pink ? 0x926165 : 0x7a6457;
  const { bend, fork } = trunk(g, x, z, s, bark);
  const clipped = x > 30 && Math.abs(z) < 4;
  const spin = g.r() * tau;
  for (let i = 0; i < (full ? 8 : 5); i++) {
    const a = spin + i * 2.4,
      v = new T.Vector3(Math.cos(a), 0, Math.sin(a));
    if (clipped) v.z *= 0.39;
    const start = i === 0 && s > 1 ? bend : fork;
    const mid = start.clone().addScaledVector(v, s * (0.6 + g.r()));
    mid.y += s * (0.78 + i * 0.23);
    g.branch(start, mid, s * 0.21, bark);
    const p = mid.clone().addScaledVector(v, s * (1.05 - 0.11 * i));
    p.y += s * (0.5 + g.r() * 0.66);
    g.branch(mid, p, s * 0.124, bark);
    crown(g, p, (clipped ? 0.76 : 1) * s * (0.78 + g.r() * 0.52), card, full);
  }
}
function bank(g, x, z, size) {
  if (x > foot) size = Math.min(1.51, size);
  shade(g, x, z, size * 2.1, size * 1.7);
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4,
      h = size * (0.5 + g.r() * 0.53),
      dx = x + size * g.r() * Math.cos(a) * 0.58,
      dz = z + size * g.r() * Math.sin(a) * 0.45;
    g.green(dx, ridge(dx) + h * 0.42, dz, h * 1.44, h, 1, i % 3 === 0 ? 0xc1d5a6 : 0xffffff, a, 0.1 + g.r() * 0.85);
    g.grass(
      dx + 0.41 * Math.sin(a),
      ridge(dx + 0.41 * Math.sin(a)) + h * 0.24,
      dz + 0.4 * Math.cos(a),
      h * 0.71,
      h * 0.62,
      1,
      0xffffff,
      a,
    );
  }
}
function light(g, x, z) {
  g.ao(x, z, 1.4, 1.4);
  g.shine(x, z, 3.4);
  g.box(x, 0.23, z, 0.23, 0.46, 0.23, ink);
  g.glow(x, 0.61, z, 0.234, 0.3, 0.234);
  g.box(x, 0.79, z, 0.31, 0.065, 0.31, ink);
  for (const i of both) for (const j of both) g.box(x + i * 0.119, 0.61, z + j * 0.119, 0.022, 0.3, 0.022, ink);
  g.block(x, z, 0.29, 0.29, 0, 0.83);
}
function bench(g, x, z) {
  g.block(x, z, 2.48, 0.68, 0, 0.52);
  g.ao(x, z, 3.4, 1.5);
  for (const i of both) {
    g.box(x + i * 0.91, 0.19, z, 0.22, 0.38, 0.63, ink);
    g.seat(`rest${x + i}_${z}`, x + i * 0.58, 0.46, z, z < 0 ? Math.PI : 0);
  }
  for (let i = -2; i <= 2; i++) g.box(x, 0.421, z + i * 0.132, 2.48, 0.08, 0.12, i % 2 ? 0xc7854e : wood);
}
function sideGarden(g, i, j) {
  const z = 17 * j,
    x = i * 12;
  // Slatted cedar passage screens the little grove beyond the doors.
  for (const end of both) {
    const dz = z + end * 1.88;
    for (const p of both) {
      g.box(x + p * 1.38, 1.6, dz, 0.15, 3.2, 0.15, ink);
      g.block(x + p * 1.38, dz, 0.15, 0.15, 0, 3.2);
    }
    g.box(x, 3.16, dz, 6, 0.26, 0.14, wood);
  }
  for (let k = -13; k <= 13; k++) g.box(x + k * 0.222, 3.37, z, 0.074, 0.18, 4.4, wood);
  g.box(x, 3.49, z, 6, 0.07, 4.51, ink);
  const side = i * 13.38;
  for (const dz of [12.3, 21.55]) {
    tree(g, side, dz * j, 0.32, dz === 12.3 ? g.red : g.green);
    bank(g, side, dz * j, 1.48);
    light(g, i * 13.4, (dz + 1.39) * j);
  }
}
function deck(g) {
  const boards = paint(1024, 1024, (c) => {
    for (let k = 0; k < 28; k++) {
      const y = (k * 1024) / 28;
      c.fillStyle = ["#ba7751", "#c78457", "#bc744c", "#c37d52"][k % 4];
      c.fillRect(0, y, 1024, 38);
      c.fillStyle = "#653526";
      c.fillRect(0, y, 1024, 1.9);
      c.fillStyle = "#ffcd9a";
      c.fillRect(0, y + 2, 1024, 1);
      for (const x of [48, 976]) {
        c.fillStyle = "#643424";
        c.beginPath();
        c.arc(x, y + 18, 2.3, 0, tau);
        c.fill();
      }
    }
    for (let i = 0; i < 13500; i++) {
      c.fillStyle = i % 2 ? "#5225142e" : "#fff2c629";
      c.fillRect(g.r() * 1024, g.r() * 1024, 10 + g.r() * 105, 0.8);
    }
  });
  causeway(g, boards);
}
function sign(g, x, z) {
  for (const direction of both) signFace(g, x, z, direction);
  g.box(x, 1.21, z, 1.05, 1.3, 0.15, wood);
  g.box(x, 0.29, z, 0.18, 0.58, 0.14, ink);
  g.block(x, z, 1.05, 0.15, 0, 1.86);
  g.action({ id: `directions${z}`, kind: "map", label: "Campus map", x, y: 1.21, z, w: 1.05, h: 1.3, d: 0.17 });
}
function signFace(g, x, z, direction) {
  const yaw = direction === 1 ? 0 : Math.PI;
  const tex = paint(512, 640, (c) => {
    if (direction * z > 0) return pondPrint(c);
    c.fillStyle = "#143d3c";
    c.fillRect(0, 0, 512, 640);
    c.font = "bold 24px system-ui";
    c.fillStyle = "#ffbe86";
    c.fillText("庭   /   WATER GARDEN", 40, 66);
    const list =
      direction === 1
        ? ["↑   Atelier", "↖   Library", "↗   Observatory", "←   Café", "→   Gallery", "↓   Forum"]
        : ["↑   Forum", "↖   Gallery", "↗   Café", "←   Observatory", "→   Library", "↓   Atelier"];
    list.forEach((label, i) => {
      c.fillStyle = "#ffffff40";
      c.fillRect(40, 103 + i * 85, 432, 2);
      c.fillStyle = "#fff8e6";
      c.font = "500 44px system-ui";
      c.fillText(label, 40, 161 + i * 85);
    });
  });
  const panel = new T.Mesh(
    new T.PlaneGeometry(0.98, 1.225),
    new T.MeshLambertMaterial({ map: tex, emissiveMap: tex, emissive: 0x777777 }),
  );
  panel.position.set(x, 1.21, z + direction * 0.079);
  panel.rotation.y = yaw;
  g.group.add(panel);
}
// Shift the same trees to the jambs, preserving the random stream for
// the orchard and the rest of the garden beyond the two openings.
function gateGrove(g, j) {
  for (let k = -5; k <= 5; k++) {
    let x = k * 7.3 + g.r() * 2;
    const z = (34 + g.r() * 2) * j;
    if (k === 0) x = j < 0 ? -4.1 : 7;
    else if (j > 0) x = k < 0 ? Math.min(x, -7) : Math.max(x, 10.7);
    tree(g, x, z, 1 + g.r() * 0.7, k % 4 === 1 ? g.pink : g.green, false);
    bank(g, x, z, 2.6);
  }
}
// Long warm flagstones bridge the garden loop and the granite streets.
// Two threads of blue glazed tile run out to the harbour wall.
function southWalk(g) {
  for (let i = 0; i < 10; i++) {
    const z = 32.015 + i * 0.63;
    const widths = i % 2 ? [0.79, 1.58, 0.79] : [1.58, 1.58];
    let left = -1.58;
    for (const [j, w] of widths.entries()) {
      g.box(left + w / 2, -0.023, z, w - 0.021, 0.056, 0.608, [0xc7b296, 0xd9c5a4, 0xbcafa0][(i + j) % 3]);
      left += w;
    }
    for (const side of both) {
      g.box(side * 1.693, -0.024, z, 0.19, 0.056, 0.61, i % 2 ? 0x2e696a : 0x40827c);
      g.box(side * 1.693, 0.005, z, 0.043, 0.009, 0.61, 0xffc572);
    }
  }
}
function edge(g) {
  for (const j of both) {
    const opening = j < 0 ? 3 : 4;
    const spans = [
      [-44, -opening],
      [opening, foot],
    ];
    for (const [left, right] of spans) {
      const x = (left + right) / 2,
        w = right - left;
      g.box(x, 0.46, 38.75 * j, w, 0.92, 0.45, stone);
      g.box(x, 0.94, 38.75 * j, w, 0.075, 0.53, ink);
      g.block(x, 38.75 * j, w, 0.5);
    }
    gateGrove(g, j);
    for (const i of both) {
      // Keep the west canopy off the vendor roofs and three crossings.
      const row = i < 0 ? [7.8, 12.2, 17.4, 28.8, 32.7] : [6.3, 12, 20.75, 24.1, 31];
      const [offset, scale, spread] = i < 0 ? [39.25, 0.72, 2.4] : [38.8, 0.59, 2.32];
      for (const [k, station] of row.entries()) {
        const x = (offset + g.r() * 2) * i,
          z = station * j;
        tree(g, x, z, (1 + g.r()) * scale, k === 2 ? g.red : g.green, false);
        bank(g, x, z, spread);
      }
      bench(g, 17 * i, 30.6 * j);
      light(g, 15.36 * i, 30.6 * j);
    }
  }
}
function court(g) {
  for (const [x, z, s, kind] of grove) {
    tree(g, x, z, s, g[kind]);
    g.rock(x, 0.03, z, 1.75 * s, 0.49, 1.46 * s, 0x626555, 0.53);
    bank(g, x, z, 1.22 * s);
    const a = g.r() * Math.PI;
    bank(g, x + Math.cos(a) * 0.88, z + Math.sin(a) * 0.46, s * 0.91);
  }
  for (const pair of [
    [-17, -2.02],
    [-29, -3.12],
    [16, -2.26],
    [30, -2.15],
    [16, 3.02],
    [29, 3.32],
    [-20.6, 3.05],
    [-31, 3.11],
  ]) {
    const [x, z] = pair;
    bench(g, x, z);
    light(g, x + 1.61, z);
  }
  for (const pair of [
    [-26.38, -7.63],

    [-11.08, -2.15],
    [10.47, -2.09],
    [-10.46, 2.43],
    [9.66, 6.96],
    [22.18, -7.52],
    [-25.88, 7.84],
    [25.87, 7.44],
  ])
    light(g, ...pair);
  details(g);
}
function petals(g) {
  const n = 220,
    mesh = new T.InstancedMesh(
      new T.OctahedronGeometry(),
      new T.MeshLambertMaterial({ color: 0xffc3c4, emissive: 0x552228 }),
      n,
    );
  const pose = new T.Object3D();
  g.group.add(mesh);
  mesh.frustumCulled = false;
  const seeds = Array.from({ length: n }, () => [g.r() * 10 - 5, g.r() * 7, g.r() * 16 - 8]);
  return (t) => {
    seeds.forEach(([x, y, z], i) => {
      const a = t + i,
        h = (y + t * 0.42) % 7;
      pose.position.set(x + h * 0.43 + Math.sin(a) * 0.44, Math.max(0.028, 5.5 - h), z + 0.4 * Math.cos(a));
      pose.rotation.set(h > 5.46 ? 0 : Math.cos(a), a, 0);
      pose.scale.set(0.037, 0.006, 0.019);
      pose.updateMatrix();
      mesh.setMatrixAt(i, pose.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}
// Three little bronze bells with paper sails, hanging under each arcade.
function chimes(g) {
  const bells = [],
    sails = new T.InstancedMesh(
      new T.BoxGeometry(0.111, 0.38, 0.012).translate(0, -0.24, 0),
      new T.MeshLambertMaterial(),
      12,
    );
  const pose = new T.Object3D();
  g.group.add(sails);
  for (const i of both)
    for (const j of both) {
      const x = 12 * i,
        z = 15.12 * j,
        cord = { swing: 0 };
      g.action({
        id: `chime${x}_${z}`,
        label: "Ring the wind chimes",
        kind: "inspect",
        x,
        y: 2.36,
        z,
        w: 1.55,
        h: 0.93,
        d: 0.32,
        run() {
          cord.swing = 1;
          g.sound("chime");
        },
      });
      for (let k = -1; k <= 1; k++) {
        const dx = x + k * 0.62,
          y = 2.45 + Math.abs(k) * 0.22;
        g.box(dx, (y + 3.06) / 2, z, 0.013, 3.06 - y, 0.013, ink);
        g.rock(dx, y, z, 0.22, 0.19, 0.22, 0x428483);
        g.rock(dx, y - 0.061, z, 0.26, 0.047, 0.26, 0xe9b164);
        sails.setColorAt(bells.length, new T.Color([0xf2694e, 0xfde6b3, 0x6bcbc0][k + 1]));
        bells.push({ x: dx, y: y - 0.07, z, cord });
      }
    }
  sails.frustumCulled = false;
  return ({ time, rain, dt }) => {
    bells.forEach(({ x, y, z, cord }, idx) => {
      pose.position.set(x, y, z);
      const gust = Math.sin(time * 2.4 + idx) * (0.16 + 0.24 * rain) + Math.sin(time * 13) * cord.swing;
      pose.rotation.set(gust, Math.cos(time + idx), 0.18 + gust * 0.6);
      pose.updateMatrix();
      sails.setMatrixAt(idx, pose.matrix);
      if (idx % 3 === 2) cord.swing *= Math.exp(-dt * 1.3);
    });
    sails.instanceMatrix.needsUpdate = true;
  };
}
export function garden(kit) {
  const g = nursery(kit);
  const bulb = new T.MeshLambertMaterial({ color: 0xffdb93, emissive: 0xffb45d });
  g.glow = g.form(new T.BoxGeometry(), bulb, false);
  earth(g, g.lawn, g.grit);
  court(g);
  deck(g);
  for (const j of both) {
    sign(g, 2.61 * j, -j * 2.1);
    for (const i of both) sideGarden(g, i, j);
  }
  edge(g);
  southWalk(g);
  const wind = chimes(g),
    water = ponds(g),
    fall = petals(g);
  verges(g);
  approaches(g);
  const market = promenade(g);
  boarding(g);
  const tailorShop = tailor(g);
  const terrace = ridgeGarden(g, tree, bank);
  const glass = glasshouse(g);
  g.plant();
  foliage(g.group);
  const mountain = highlands(g);
  const coast = shore(g);
  return (frame) => {
    g.lamp.opacity = frame.night * 0.72;
    bulb.emissiveIntensity = 0.54 + frame.night * 1.9;
    water(frame);
    wind(frame);
    market(frame);
    tailorShop(frame);
    glass(frame);
    mountain(frame);
    coast(frame);
    terrace(frame);
    fall(frame.time);
  };
}
