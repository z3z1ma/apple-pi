import * as T from "./graphics.js";
import { place, mesh, box, beam, paint, materials } from "./architecture-kit.js";
import { batch } from "./batch.js";

const pi = Math.PI,
  sides = [-1, 1];
const black = 0x252737,
  indigo = 0x213956,
  cream = 0xffe8bd,
  gold = 0xffbd49,
  cedar = 0xa4512b,
  oak = 0xf2aa61,
  bark = 0x562932,
  persimmon = 0xe84429,
  jade = 0x13655b,
  sage = 0x8fbb56,
  petal = 0xff918d;
function ball(g, c, x, y, z, w, h, d, n = 10) {
  const b = mesh(g, new T.SphereGeometry(1, n, Math.ceil(n * 0.6)), c, x, y, z);
  b.scale.set(w, h, d);
  return b;
}
function drum(g, c, x, y, z, r, h, b = r, n = 10) {
  return mesh(g, new T.CylinderGeometry(r, b, h, n), c, x, y, z);
}
// Closely spaced bamboo hoops show through the thin paper. Bake the
// shading into the paper, not a point light per lantern on the whole street.
function paper(g) {
  const map = paint(256, 256, (c) => {
    const wash = c.createLinearGradient(0, 0, 0, 256);
    for (const [k, v] of [
      [0, "#261e27"],
      [0.093, "#341c20"],
      [0.1, "#bf4932"],
      [0.4, "#fff5ce"],
      [0.56, "#fff8ea"],
      [0.9, "#dc5534"],
      [0.91, "#341c20"],
      [1, "#261e27"],
    ])
      wash.addColorStop(k, v);
    c.fillStyle = wash;
    c.fillRect(0, 0, 256, 256);
    c.fillStyle = "#75382065";
    for (let i = 0; i < 32; i++) c.fillRect(0, 8 * i, 256, 1.9);
    for (let i = 0; i < 8; i++) c.fillRect(32 * i, 0, 1.6, 256);
    c.fillStyle = "#ffd571";
    for (const y of [17, 237]) c.fillRect(0, y, 256, 3);
  });
  const profile = [
    [0, -0.5],
    [0.26, -0.5],
    [0.26, -0.43],
    [0.37, -0.385],
    [0.47, -0.28],
    [0.5, 0],
    [0.47, 0.28],
    [0.37, 0.385],
    [0.26, 0.43],
    [0.26, 0.5],
    [0, 0.5],
  ];
  const geometry = new T.LatheGeometry(
    profile.map(([r, y]) => new T.Vector2(r, y)),
    12,
  );
  return g.form(geometry, new T.MeshBasicMaterial({ map }), false, false);
}
function pedestal(base, h) {
  box(base, bark, 0, h / 2, 0, 0.098, h, 0.098);
  box(base, indigo, 0, 0.23, 0, 0.185, 0.46, 0.185);
  for (const y of [0.075, 0.419, h - 0.121]) box(base, gold, 0, y, 0, 0.194, 0.035, 0.194);
  box(base, black, 0, h, 0, 0.176, 0.09, 0.176);
}
function lantern(g, assets, { x, y, z, yaw = 0 }) {
  const post = place(assets.fixed, x, y, z, yaw);
  pedestal(post, 1.118);
  box(post, black, 0, 1.21, 0, 0.401, 0.118, 0.401);
  assets.lamp(x, y + 1.62, z, 0.444, 0.733, 0.444, 0xffbc72);
  for (const s of sides) box(post, bark, s * 0.226, 1.614, 0, 0.042, 0.791, 0.053);
  box(post, black, 0, 2.026, 0, 0.538, 0.098, 0.538);
  box(post, persimmon, 0, 2.081, 0, 0.565, 0.031, 0.565);
  drum(post, indigo, 0, 2.192, 0, 0.103, 0.197, 0.399, 4).rotation.y = pi / 4;
  ball(post, gold, 0, 2.326, 0, 0.061, 0.101, 0.061, 8);
  g.shine(x, z, 2.38, y + 0.013);
  g.block(x, z, 0.471, 0.471, yaw, y + 2.43);
}
function stringLights(g, { fixed, lamp, poles }, { x, y, z, x2, z2 }) {
  const len = Math.hypot(x2 - x, z2 - z),
    count = Math.max(2, Math.round(len / 0.81));
  const high = y + 3.71;
  for (const [u, v] of [
    [x, z],
    [x2, z2],
  ]) {
    const key = `${u},${v}`;
    if (poles.has(key)) continue;
    poles.add(key);
    pedestal(place(fixed, u, y, v), 3.78);
    g.block(u, v, 0.19, 0.19, 0, high + 0.16);
  }
  let prev = [x, high, z];
  for (let i = 1; i <= count; i++) {
    const t = i / count,
      u = x + (x2 - x) * t,
      v = z + (z2 - z) * t,
      h = high - 1.71 * t * (1 - t);
    const end = [u, h, v];
    beam(fixed, black, prev, end, 0.025);
    prev = end;
    if (i === count) break;
    box(fixed, black, u, h - 0.086, v, 0.02, 0.183, 0.02);
    lamp(u, h - 0.368, v, 0.327, 0.432, 0.327, [0xff7746, 0xffdf96, 0xff6a41, 0xfff1cd][i % 4]);
    if (i % 2 === 1) g.shine(u, v, 2.6, y + 0.012);
  }
}
function bench(g, { fixed }, { x, y, z, yaw }) {
  const b = place(fixed, x, y, z, yaw);
  for (let i = -2; i <= 2; i++) box(b, i % 2 ? cedar : oak, 0, 0.362, 0.024 + i * 0.117, 2.52, 0.093, 0.106);
  for (const s of sides) {
    const u = s * 0.77;
    box(b, indigo, u, 0.167, 0, 0.128, 0.334, 0.593);
    box(b, black, u, 0.495, -0.308, 0.103, 0.948, 0.115).rotation.x = -0.09;
    box(b, jade, s * 0.45, 0.431, 0.021, 0.829, 0.055, 0.563);
    box(b, gold, s * 0.45, 0.423, 0.302, 0.821, 0.012, 0.011);
    drum(b, indigo, s * 1.102, 0.49, 0, 0.147, 0.17, 0.119);
    drum(b, gold, s * 1.102, 0.574, 0, 0.153, 0.031);
    for (let i = 0; i < 9; i++) {
      const angle = i * 2.4,
        pot = place(b, s * 1.102, 0.581, 0, angle);
      ball(pot, [sage, jade, 0x46934d][i % 3], 0, 0.091, 0.072, 0.042, 0.164, 0.032, 6).rotation.x = 0.4 + i * 0.096;
      if (i % 3 === 1) ball(pot, petal, 0, 0.226, 0.128, 0.059, 0.041, 0.057, 6);
    }
    g.seat(`river-${z}-${s}`, x + s * 0.45 * Math.cos(yaw), y + 0.458, z - s * 0.45 * Math.sin(yaw), yaw + pi);
  }
  for (let i = 0; i < 3; i++)
    box(b, cedar, 0, 0.586 + 0.146 * i, -0.307 - 0.013 * i, 2.537, 0.123, 0.076).rotation.x = -0.09;
  box(b, gold, 0, 0.957, -0.341, 2.554, 0.028, 0.084);
  g.block(x, z, 2.6, 0.78, yaw, y + 0.98);
}
// Bent copper eaves over striped linen. A ridge lantern made in the shape
// of the day's specialty lets the two stalls read even from the bridges.
function canopy(b, c) {
  for (const s of sides) {
    for (const d of sides) {
      box(b, bark, s * 1.578, 1.278, d * 0.763, 0.124, 2.556, 0.122);
      box(b, oak, s * 1.578, 1.168, d * 0.763, 0.127, 0.112, 0.127);
      beam(b, cedar, [s * 1.578, 1.953, d * 0.763], [s * 1.084, 2.464, d * 0.763], 0.106);
    }
    box(b, bark, 0, 2.428, s * 0.767, 3.5, 0.161, 0.176);
    for (let j = -9; j <= 9; j++) {
      const u = j * 0.202;
      box(b, j % 2 ? c : indigo, u, 2.735, s * 0.561, 0.205, 0.129, 1.24).rotation.x = s * 0.362;
      box(b, gold, u, 2.751, s * 0.565, 0.016, 0.139, 1.246).rotation.x = s * 0.362;
    }
    box(b, bark, 0, 2.474, s * 1.099, 3.873, 0.11, 0.122);
    box(b, oak, 0, 2.531, s * 1.147, 3.89, 0.041, 0.082);
    box(b, materials().glow, 0, 2.401, s * 0.767, 3.034, 0.036, 0.078);
    box(b, c, s * 1.563, 2.105, 0, 0.079, 0.555, 1.481);
    for (let j = -2; j <= 2; j++) box(b, cream, s * 1.612, 2.005, j * 0.29, 0.023, 0.069, 0.262);
  }
  box(b, c, 0, 2.988, 0, 3.94, 0.126, 0.228);
  box(b, gold, 0, 3.065, 0, 3.937, 0.041, 0.184);
}
function joinery(b, c) {
  box(b, bark, 0, 0.461, 0.586, 3.184, 0.922, 0.583);
  box(b, oak, 0, 0.944, 0.556, 3.365, 0.099, 0.692);
  box(b, black, 0, 0.068, 0.59, 3.207, 0.116, 0.601);
  for (let i = -12; i <= 12; i++) box(b, i % 2 ? oak : cedar, i * 0.128, 0.482, 0.884, 0.09, 0.669, 0.042);
  box(b, c, 0, 0.492, 0.907, 1.908, 0.439, 0.052);

  box(b, cedar, 0, 1.092, -0.764, 3.16, 2.184, 0.105);
  for (let i = -10; i <= 10; i++) box(b, oak, i * 0.151, 1.15, -0.831, 0.043, 2.26, 0.061);
  for (const y of [1.018, 1.51, 2.003]) box(b, bark, 0, y, -0.598, 3.118, 0.071, 0.322);
  for (const s of sides) {
    box(b, c, s * 1.552, 0.503, -0.215, 0.101, 0.995, 1.059);
    box(b, oak, s * 1.552, 1.004, -0.215, 0.148, 0.064, 1.063);
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 2; j++) {
        const x = s * (1.342 - i * 0.256),
          y = 1.211 + j * 0.492;
        drum(b, [c, cream, indigo][(i + j) % 3], x, y, -0.572, 0.097, 0.311);
        drum(b, gold, x, y + 0.154, -0.572, 0.101, 0.032);
        box(b, cream, x, y, -0.474, 0.083, 0.138, 0.01);
        box(b, persimmon, x, y, -0.465, 0.034, 0.082, 0.01);
      }
  }
}
function kettle(b, x, y, z, s) {
  const t = place(b, x, y, z);
  t.scale.setScalar(s);
  drum(t, gold, 0, 0.016, 0, 0.122, 0.036);
  ball(t, jade, 0, 0.169, 0, 0.236, 0.162, 0.201, 16);
  drum(t, gold, 0, 0.299, 0, 0.138, 0.026);
  drum(t, jade, 0, 0.327, 0, 0.076, 0.041, 0.14);
  ball(t, gold, 0, 0.375, 0, 0.041, 0.045, 0.041);
  drum(t, jade, -0.246, 0.221, 0, 0.053, 0.257, 0.089).rotation.z = 0.951;
  drum(t, gold, -0.35, 0.298, 0, 0.066, 0.027).rotation.z = 0.951;
  mesh(t, new T.TorusGeometry(0.132, 0.032, 6, 18), oak, 0.229, 0.182, 0);
}
function sweets(b, x, y, z, s, roll) {
  const stick = place(b, x, y, z);
  stick.scale.setScalar(s);
  stick.rotation.z = roll;
  drum(stick, oak, 0, 0.17, 0, 0.011, 0.34);
  for (let j = 0; j < 3; j++) ball(stick, [sage, cream, petal][j], 0, 0.139 + j * 0.099, 0, 0.055, 0.056, 0.055);
}
function counter(b, tea) {
  if (tea) {
    kettle(b, 0, 3.071, 0, 2.23);
    kettle(b, -0.864, 0.992, 0.617, 0.92);
    for (let i = 0; i < 4; i++) {
      const x = 0.556 + i * 0.231;
      drum(b, indigo, x, 1.008, 0.618, 0.107, 0.025);
      drum(b, cream, x, 1.095, 0.618, 0.087, 0.151, 0.054);
      drum(b, 0x87a83f, x, 1.172, 0.618, 0.076, 0.007);
      drum(b, jade, x, 1.128, 0.618, 0.081, 0.017);
    }
  } else {
    for (const s of sides) sweets(b, s * 0.031, 2.968, 0, 3.36, -s * 0.51);
    for (const s of sides) {
      box(b, bark, s * 0.935, 1.032, 0.602, 1.041, 0.077, 0.398);
      box(b, gold, s * 0.935, 1.046, 0.602, 1.051, 0.022, 0.407);
      for (let j = -2; j <= 2; j++) sweets(b, s * 0.935 + j * 0.186, 1.066, 0.625, 1.079, -j * 0.097);
    }
  }
}
function ears(head, tea, s) {
  const x = s * 0.225;
  if (tea) {
    ball(head, bark, x, 0.227, 0, 0.121, 0.133, 0.078);
    ball(head, 0xe4876b, x, 0.229, 0.054, 0.074, 0.078, 0.031);
  } else {
    const ear = place(head, x, 0.251, 0);
    ear.rotation.z = -s * 0.314;
    drum(ear, s === 1 ? cedar : cream, 0, 0, 0, 0.014, 0.272, 0.151, 6);
    drum(ear, petal, 0, -0.006, 0.044, 0.009, 0.196, 0.107, 6);
  }
}
function face(head, tea) {
  const fur = tea ? 0xbe7442 : cream;
  ball(head, fur, 0, 0, 0, 0.355, 0.292, 0.291, 18);
  for (const s of sides) {
    ears(head, tea, s);
    if (tea) ball(head, bark, s * 0.143, 0.002, 0.226, 0.156, 0.113, 0.058).rotation.z = s * 0.314;
    if (!tea) ball(head, s === 1 ? cedar : black, s * 0.158, 0.151, 0.173, 0.103, 0.115, 0.054).rotation.z = -s * 0.387;
    ball(head, black, s * 0.139, 0.012, 0.283, 0.029, 0.039, 0.018);
    ball(head, 0xfff9dd, s * 0.144, 0.027, 0.298, 0.009, 0.009, 0.006, 6);
    ball(head, cream, s * 0.062, -0.079, 0.259, 0.113, 0.076, 0.064);
    ball(head, 0xf48f75, s * 0.215, -0.077, 0.215, 0.057, 0.027, 0.028);
    for (let i = 0; i < 2; i++)
      beam(head, bark, [s * 0.179, -0.077 - i * 0.029, 0.253], [s * 0.331, -0.052 - i * 0.068, 0.194], 0.009);
    beam(head, black, [0, -0.098, 0.327], [s * 0.039, -0.123, 0.318], 0.009);
    beam(head, black, [s * 0.039, -0.123, 0.318], [s * 0.074, -0.111, 0.314], 0.009);
  }
  ball(head, tea ? black : 0x985035, 0, -0.059, 0.321, 0.049, 0.034, 0.032);
  box(head, bark, 0, -0.091, 0.327, 0.01, 0.037, 0.011);
  if (tea) {
    ball(head, sage, 0, 0.281, 0.048, 0.169, 0.046, 0.089).rotation.z = 0.17;
    beam(head, jade, [-0.098, 0.259, 0.075], [0.198, 0.335, 0.075], 0.014);
  } else {
    for (const s of sides)
      ball(head, persimmon, 0.221 + s * 0.049, 0.212, 0.132, 0.067, 0.041, 0.048).rotation.z = s * 0.42;
    ball(head, gold, 0.221, 0.214, 0.173, 0.033, 0.038, 0.028);
  }
}
function keeper(group, x, y, z, yaw, tea) {
  const stall = place(group, x, y, z, yaw),
    coat = tea ? jade : persimmon;
  const body = place(stall, 0, 0, 0),
    head = place(stall, 0, 1.528, 0.065),
    paw = place(stall, 0.256, 1.12, 0.166);
  face(head, tea);
  drum(body, coat, 0, 0.949, 0, 0.214, 0.793, 0.325);
  ball(body, coat, 0, 1.171, 0, 0.263, 0.194, 0.211);
  ball(body, cream, 0, 1.042, 0.133, 0.195, 0.327, 0.101);
  drum(body, bark, 0, 0.312, 0, 0.226, 0.624, 0.269);
  drum(body, persimmon, 0, 1.253, 0, 0.247, 0.058);
  ball(body, gold, 0, 1.212, 0.253, 0.057, 0.061, 0.058);
  box(body, bark, 0, 1.19, 0.311, 0.012, 0.034, 0.011);
  const fur = tea ? bark : cream;
  ball(body, coat, -0.237, 1.098, 0.172, 0.092, 0.105, 0.217);
  ball(body, fur, -0.237, 1.078, 0.397, 0.092, 0.089, 0.103);
  ball(paw, coat, 0, 0, 0.069, 0.088, 0.099, 0.173);
  ball(paw, fur, 0, 0.008, 0.246, 0.096, 0.096, 0.101);
  for (const part of [body, head, paw]) batch(part);
  let greeting = 0;
  return {
    greet() {
      greeting = 1;
    },
    tick({ eye, time, dt, reduced }) {
      const dx = eye.x - x,
        dz = eye.z - z;
      stall.visible = dx * dx + dz * dz < 24 * 24;
      if (!stall.visible) return;
      greeting = reduced ? 0 : Math.max(0, greeting - dt * 0.73);
      const wave = Math.sin(greeting * pi);
      const t = reduced ? 0 : time + (tea ? 1 : 4);
      const angle = Math.atan2(Math.sin(Math.atan2(dx, dz) - yaw), Math.cos(Math.atan2(dx, dz) - yaw));
      head.rotation.y = T.MathUtils.clamp(angle, -0.64, 0.64) * Math.max(0, 1 - Math.hypot(dx, dz) / 6);
      head.rotation.z = Math.sin(0.98 * t) * 0.05;
      head.rotation.x = 0.16 * wave + 0.029 * Math.sin(1.8 * t);
      paw.rotation.x = -0.15 - wave * (0.927 + 0.22 * Math.sin(15 * t));
      paw.rotation.z = -0.41 * wave;
    },
  };
}
// Two enamel panels on a single sheet. Rows of overlapping waves on
// the counter echo the river, keeping the lettering above head height.
function sign(b, tea) {
  const map = paint(1024, 384, (c) => {
    c.fillStyle = tea ? "#0a574b" : "#a52924";
    c.fillRect(0, 0, 1024, 384);
    const base = c.fillStyle;
    c.lineWidth = 4;
    c.strokeStyle = c.fillStyle = "#ffebbe";
    c.strokeRect(12, 11, 1000, 170);
    c.font = "bold 94px Georgia,serif";
    c.letterSpacing = "8px";
    c.textAlign = "center";
    c.fillText(tea ? "RIVER TEA" : "DANGO", 516, 129, 708);
    for (const x of [91, 933]) {
      c.beginPath();
      c.arc(x, 96, 46, 0, pi * 2);
      c.stroke();
      for (let i = 0; i < 5; i++) {
        const a = i * pi * 0.4;
        c.beginPath();
        c.ellipse(x + 19 * Math.sin(a), 96 - 19 * Math.cos(a), 9, 16, a, 0, pi * 2);
        c.fill();
      }
    }
    c.beginPath();
    c.rect(18, 210, 988, 156);
    c.clip();
    c.fillStyle = base;
    c.lineWidth = 8;
    for (let j = 0; j < 3; j++) {
      for (let i = -1; i <= 8; i++) {
        for (const r of [88, 66, 44, 22]) {
          c.beginPath();
          c.arc(i * 176 + (j % 2) * 88, 284 + j * 58, r, pi, 2 * pi);
          c.fill();
          c.stroke();
        }
      }
    }
  });
  const plate = new T.MeshBasicMaterial({ map });
  function panel(w, h, y, z, row) {
    const geo = new T.PlaneGeometry(w, h);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) + row) / 2);
    mesh(b, geo, plate, 0, y, z);
  }
  box(b, bark, 0, 2.245, 1.053, 2.174, 0.433, 0.117);
  panel(2.112, 0.396, 2.245, 1.117, 1);
  panel(1.85, 0.357, 0.492, 0.939, 0);
  for (let i = -4; i <= 4; i++) {
    const y = 2.286 - (0.111 * Math.abs(i)) / 4;
    box(b, tea ? jade : persimmon, i * 0.388, y, 0.844, 0.373, 0.407, 0.024);
    box(b, cream, i * 0.388, y - 0.153, 0.86, 0.344, 0.023, 0.011);
  }
}
function offer(g, site, vendor, tea) {
  const { x, y, z, yaw, type } = site;
  const title = tea ? "Riverside matcha" : "Three-colour dango";
  const body = tea
    ? "The tanuki on the canal whisked this bowl until the surface looked like moss. A little bitter, then sweet."
    : "Pink blossom, white snow and green leaves. A little wooden skewer holds all three seasons together.";
  g.action({
    id: `market-${type}`,
    kind: "inspect",
    label: `Take ${title.toLowerCase()}`,
    x: x + Math.sin(yaw) * 0.818,
    y: y + 1.255,
    z: z + Math.cos(yaw) * 0.818,
    yaw,
    w: 3.172,
    h: 1.461,
    d: 0.308,
    run() {
      vendor.greet();
      g.sound(type);
      g.carry({
        ref: `market:${type}`,
        kind: "treat",
        local: true,
        title,
        subtitle: "Canal promenade",
        body,
        agents: [],
      });
    },
  });
}
function shop(g, assets, site) {
  const { x, y, z, yaw, type } = site,
    tea = type === "tea";
  const b = place(assets.fixed, x, y, z, yaw),
    c = tea ? jade : persimmon;
  canopy(b, c);
  joinery(b, c);
  counter(b, tea);
  sign(b, tea);
  for (const s of sides) {
    const p = new T.Vector3(s * 1.365, 1.825, 0.999).applyAxisAngle(new T.Vector3(0, 1, 0), yaw);
    assets.lamp(x + p.x, y + p.y, z + p.z, 0.326, 0.552, 0.326, tea ? 0xffd473 : 0xff6344);
    box(b, black, s * 1.365, 2.243, 0.999, 0.029, 0.311, 0.029);
    box(b, gold, s * 1.365, 1.489, 0.999, 0.051, 0.152, 0.051);
    box(b, materials().glow, s * 1.56, 0.866, 0.914, 0.029, 0.075, 0.029);
  }
  g.shine(x + Math.sin(yaw) * 1.325, z + Math.cos(yaw) * 1.325, 3.293, y + 0.014);
  g.block(x, z, 3.4, 1.8, yaw, y + 3.18);
  const vendor = keeper(assets.street, x, y, z, yaw, tea);
  offer(g, site, vendor, tea);
  assets.vendors.push(vendor);
}
export function promenadeArt(g, sites) {
  const street = place(g.group, 0, 0, 0);
  const assets = { street, fixed: place(street, 0, 0, 0), lamp: paper(g), poles: new Set(), vendors: [] };
  const add = { seat: bench, lantern, lights: stringLights, tea: shop, dango: shop };
  for (const site of sites) add[site.type](g, assets, site);
  batch(assets.fixed);
  // Compensate locally for the cool moonlight without adding dynamic
  // lights to every material in the city or washing out black ink.
  const shell = materials().shell,
    lit = shell.clone();
  street.traverse((m) => {
    if (m.material === shell) m.material = lit;
  });
  return (frame) => {
    const n = frame.night;
    lit.color.setRGB(1 + 2.82 * n, 1 + 1.51 * n, 1 + 0.71 * n);
    for (const vendor of assets.vendors) vendor.tick(frame);
  };
}
