import * as T from "./graphics.js";
import { paint, place, box, mesh, beam, materials, pane } from "./architecture-kit.js";
import { batch } from "./batch.js";
import { impressions, shopGlass } from "./saltworks-art.js";
import { merchantRow, gable } from "./saltworks-row.js";
import { workroom } from "./saltworks-room.js";
import { press } from "./saltworks-press.js";

const both = [-1, 1],
  chalk = 0xffe0ae,
  navy = 0x163347,
  green = 0x19635e,
  cedar = 0x955235,
  gold = 0xf6b654,
  umber = 0x592d31;
function brickwork() {
  const map = paint(512, 512, (c) => {
    c.fillStyle = "#dfa886";
    c.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 16; j++)
      for (let i = -1; i < 8; i++) {
        const x = i * 64 + (j % 2) * 32,
          y = j * 32;
        c.fillStyle = ["#9f4837", "#b2543e", "#bf6349", "#a9533b", "#943c32", "#ad4b36", "#b95634"][
          Math.floor(Math.random() * 7)
        ];
        c.fillRect(x + 1, y + 1, 62, 30);
        c.fillStyle = "#682c314a";
        c.fillRect(x + 1, y + 28, 62, 3);
        c.fillStyle = "#ffe6b941";
        c.fillRect(x + 1, y + 1, 62, 2);
      }
    for (let i = 0; i < 4800; i++) {
      c.fillStyle = i % 2 ? "#44213531" : "#f4bd882e";
      c.fillRect(Math.random() * 512, Math.random() * 512, Math.random() * 6, Math.random() * 3);
    }
  });
  const brick = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0x3c211c });
  return (g, x, y, z, w, h, d) => {
    const m = box(g, brick, x, y, z, w, h, d);
    const { uv, position, normal } = m.geometry.attributes;
    for (let i = 0; i < uv.count; i++) {
      const u = normal.getX(i) ? position.getZ(i) + z : position.getX(i) + x;
      uv.setXY(i, u / 2.96, (normal.getY(i) ? position.getZ(i) : position.getY(i) + y) / 2.96);
    }
    m.castShadow = true;
  };
}
function foundry(g, x, y, z, yaw) {
  const point = (u, v) => [x + Math.cos(yaw) * u + Math.sin(yaw) * v, z - Math.sin(yaw) * u + Math.cos(yaw) * v];
  return {
    print: impressions(),
    shop: shopGlass(),
    brick: brickwork(),
    glass: new T.MeshLambertMaterial({ color: 0x345064, emissive: 0xffb961 }),
    block(u, v, w, d, h, angle = 0) {
      g.block(...point(u, v), w, d, yaw + angle, y + h);
    },
    shade(u, v, w, d, h = 0.048) {
      g.ao(...point(u, v), w, d, y + h);
    },
    light(u, v, w) {
      g.shine(...point(u, v), w, y + 0.061);
    },
    roses(wall, u, v) {
      box(wall, umber, u, v - 0.12, 0.285, 1.392, 0.234, 0.376);
      box(wall, cedar, u, v - 0.034, 0.294, 1.437, 0.062, 0.403);
      const axis = wall.localToWorld(new T.Vector3(0, 0, 1)).sub(wall.localToWorld(new T.Vector3()));
      const angle = Math.atan2(axis.x, axis.z);
      for (let j = -2; j <= 2; j++) {
        const p = wall.localToWorld(new T.Vector3(u + 0.259 * j, v + 0.115, 0.336));
        g.green(p.x, p.y, p.z, 0.646, 0.408, 1, 0xf8ffdd, angle, 0.224);
        const q = wall.localToWorld(new T.Vector3(u + 0.259 * j, v + 0.169 + 0.07 * Math.sin(j * 12.1 + u), 0.431));
        g.pink(q.x, q.y, q.z, 0.308, 0.258, 1, j % 2 ? 0xff737f : 0xffb1ac, angle, -0.199);
      }
    },
    action(angle) {
      g.action({
        id: "press",
        kind: "press",
        label: "Letterpress",
        x,
        y: y + 1.18,
        z,
        w: 2.884,
        h: 2.37,
        d: 2.111,
        yaw: yaw + angle,
      });
    },
  };
}
function roof(shell) {
  const pitch = 0.434;
  for (const s of both) {
    const x = s * 2.91;
    box(shell, navy, x, 5.339, 0, 6.532, 0.187, 9.912).rotation.z = -pitch * s;
    for (let j = -9; j <= 9; j++) box(shell, 0x396160, x, 5.438, j * 0.523, 6.482, 0.076, 0.06).rotation.z = -pitch * s;
    box(shell, green, s * 5.868, 3.9, 0, 0.16, 0.218, 9.97);
    gable(shell, green, 0, 4, -4.5 * s, 11.52, 2.64);
    box(shell, navy, 0, 4.022, 4.548 * s, 11.484, 0.236, 0.223);
    for (const a of both) {
      box(shell, chalk, x, 5.334, 4.955 * a, 6.514, 0.196, 0.135).rotation.z = -pitch * s;
      box(shell, navy, x, 5.171, 4.955 * a, 6.379, 0.124, 0.111).rotation.z = -pitch * s;
    }
    for (let i = 1; i <= 7; i++) box(shell, 0x276f67, 0, 4.17 + i * 0.289, s * 4.509, 10.743 - i * 1.247, 0.04, 0.04);
  }
  box(shell, green, 0, 6.715, 0, 0.253, 0.21, 10.109);
  for (const z of [-4.316, -2.154, 0, 2.154, 4.316]) {
    box(shell, umber, 0, 3.864, z, 11.363, 0.212, 0.217);
    for (const s of both) {
      beam(shell, cedar, [0, 6.524, z], [5.493 * s, 3.952, z], 0.188);
      beam(shell, umber, [3.002 * s, 3.894, z], [0.08 * s, 5.583, z], 0.126);
    }
    box(shell, umber, 0, 5.104, z, 0.184, 2.57, 0.17);
  }
}
function windowWall(shell, k, s) {
  const wall = place(shell, 5.41 * s, 0, 0, (Math.PI * s) / 2);
  k.brick(wall, 0, 0.509, 0, 9, 1.02, 0.234);
  k.brick(wall, 0, 3.76, 0, 9, 0.717, 0.235);
  box(wall, chalk, 0, 1.049, 0, 9.16, 0.152, 0.409);
  for (let i = -2; i <= 2; i++) {
    const x = i * 2.136;
    k.brick(wall, x, 2.206, 0, 0.489, 2.414, 0.24);
    box(wall, chalk, x, 3.414, 0, 0.638, 0.175, 0.316);
  }
  for (let i = -2; i < 2; i++) {
    const x = i * 2.136 + 1.068;
    pane(wall, x, 2.226, 0, 1.656, 2.378);
    for (const a of [-1, 0, 1]) {
      box(wall, navy, x + 0.77 * a, 2.262, 0, 0.109, 2.387, 0.195);
      box(wall, navy, x, 2.253 + 0.853 * a, 0, 1.659, 0.074, 0.161);
    }
  }
  k.block(5.41 * s, 0, 0.31, 9.114, 4.251);
}
function doors(shell, k, s) {
  const wing = place(shell, 3.563 * s, 0, 4.5);
  k.brick(wing, 0, 2.038, 0, 3.872, 4.079, 0.261);
  box(wing, umber, 0, 0.209, 0, 3.913, 0.409, 0.35);
  box(wing, chalk, 0, 0.489, 0, 3.93, 0.172, 0.374);
  const door = place(wing, -s * 0.695, 0, 0.222);
  box(door, green, 0, 1.566, 0, 2.151, 3.079, 0.138);
  for (let j = -4; j <= 4; j++) box(door, navy, j * 0.241, 1.571, 0.07, 0.026, 3.037, 0.033);
  for (const a of both) box(door, navy, a, 1.57, 0.102, 0.156, 3.1, 0.089);
  for (const y of [0.171, 1.552, 3.027]) box(door, navy, 0, y, 0.103, 2.132, 0.17, 0.108);
  for (const y of [0.859, 2.282]) box(door, navy, 0, y, 0.097, 2.33, 0.139, 0.086).rotation.z = 0.571 * s;
  box(door, gold, -0.86 * s, 1.347, 0.21, 0.058, 0.406, 0.091);
  box(wing, chalk, -1.93 * s, 1.643, 0, 0.17, 3.41, 0.343);
  k.block(s * 3.572, 4.564, 4.062, 0.669, 4.146);
}
function fanlight(g, k) {
  const port = place(g, 0, 5.342, 4.56);
  mesh(port, new T.CircleGeometry(0.813, 40), k.glass, 0, 0, 0.014);
  mesh(port, new T.TorusGeometry(0.817, 0.094, 6, 40), navy, 0, 0, 0.056);
  mesh(port, new T.TorusGeometry(0.739, 0.042, 6, 40), chalk, 0, 0, 0.057);
  for (let i = 0; i < 6; i++) box(port, chalk, 0, 0, 0.048, 1.436, 0.042, 0.048).rotation.z = (i * Math.PI) / 6;
  mesh(port, new T.CircleGeometry(0.132, 16), gold, 0, 0, 0.08);
}
function sconce(g, k, s) {
  const lamp = place(g, s * 4.831, 0, 4.589);
  box(lamp, navy, 0, 2.589, 0.318, 0.088, 0.086, 0.718);
  beam(lamp, navy, [0, 2.018, 0.024], [0, 2.566, 0.561], 0.058);
  box(lamp, gold, 0, 2.475, 0.581, 0.038, 0.262, 0.038);
  mesh(lamp, new T.CylinderGeometry(0.073, 0.333, 0.237, 6), navy, 0, 2.319, 0.581);
  mesh(lamp, new T.CylinderGeometry(0.245, 0.157, 0.48, 6), materials().glow, 0, 1.977, 0.581);
  mesh(lamp, new T.CylinderGeometry(0.184, 0.091, 0.123, 6), navy, 0, 1.684, 0.581);
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI * i) / 3;
    beam(
      lamp,
      navy,
      [0.249 * Math.sin(a), 2.21, 0.581 + 0.249 * Math.cos(a)],
      [0.162 * Math.sin(a), 1.736, 0.581 + 0.162 * Math.cos(a)],
      0.022,
    );
  }
  k.light(s * 4.831, 5.17, 3.149);
  k.block(s * 4.831, 5.127, 0.49, 0.48, 2.627);
}
function editions(g, k) {
  const wall = place(g, 0, 0, -4.648, Math.PI);
  box(wall, umber, 0, 0.336, 0.016, 11.038, 0.311, 0.032);
  box(wall, chalk, 0, 0.512, 0.026, 11.053, 0.063, 0.051);
  for (let j = 0; j < 4; j++) {
    const x = (j - 1.5) * 2.42;
    box(wall, navy, x, 1.765, 0.022, 1.483, 2.087, 0.043);
    box(wall, chalk, x, 1.765, 0.044, 1.373, 1.979, 0.021);
    k.print(wall, j, x, 1.765, 0.058, 1.227, 1.84);
  }
}
function workshop(shell, k) {
  box(shell, materials().wood, 0, -0.043, 0, 11, 0.167, 9.36);
  roof(shell);
  k.brick(shell, 0, 2, -4.5, 11.055, 4.126, 0.295);
  k.block(0, -4.327, 11.114, 0.735, 4.6);
  k.brick(shell, 0, 3.624, 4.5, 3.262, 0.886, 0.276);
  for (const s of both) {
    windowWall(shell, k, s);
    doors(shell, k, s);
    sconce(shell, k, s);
    box(shell, chalk, 5.414 * s, 2.026, 4.5, 0.363, 4.153, 0.381);
  }
  editions(shell, k);
  fanlight(shell, k);
  box(shell, navy, 0, 3.755, 4.759, 10.972, 0.161, 0.119);
  box(shell, gold, 0, 3.837, 4.885, 4.782, 1.249, 0.142);
  k.print(shell, "press", 0, 3.84, 4.961, 4.695, 1.171);
  k.shade(0, 0, 15, 13, 0.023);
}
export function saltworks(g, x, y, z, yaw = 0) {
  const k = foundry(g, x, y, z, yaw);
  const district = place(g.group, x, y, z, yaw),
    street = place(district, 0, 0, 0),
    interior = place(district, 0, 0, 0);
  merchantRow(street, k);
  workshop(street, k);
  batch(street);
  const furniture = place(interior, 0, 0, 0);
  workroom(furniture, k);
  batch(furniture);
  const turn = press(interior, k);
  return ({ eye, night, rain, time, reduced }) => {
    k.glass.emissiveIntensity = 0.059 + 0.782 * night + 0.18 * rain;
    k.shop.emissiveIntensity = 0.064 + 0.932 * night + 0.128 * rain;
    interior.visible = Math.hypot(eye.x - x, eye.z - z) < 26;
    if (interior.visible) turn(reduced ? 0 : time);
  };
}
