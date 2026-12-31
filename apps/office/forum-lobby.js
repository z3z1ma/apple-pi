import * as T from "./graphics.js";
import { batch } from "./batch.js";
import { directory, panel } from "./forum-art.js";
import { part, planter, cup, ink, dark, wood, oak, brass, jade, linen, red } from "./forum-craft.js";

const yaw = -Math.PI / 2;
function bell(k) {
  const { drum, ball } = k,
    button = part(k.group, 2.897, 1.004, 4.535);
  drum(k.root, ink, 2.897, 0.996, 4.535, 0.093, 0.031, 0.111);
  ball(button, brass, 0, 0.021, 0, 0.087, 0.066, 0.087);
  drum(button, dark, 0, 0.094, 0, 0.011, 0.048);
  drum(button, brass, 0, 0.118, 0, 0.037, 0.011);
  batch(button);
  let age = 1;
  k.action({
    id: "bell",
    kind: "bell",
    label: "Ring the desk bell",
    x: 2.897,
    y: 1.075,
    z: 4.535,
    w: 0.244,
    d: 0.244,
    h: 0.195,
    run() {
      age = 0;
      k.sound("bell");
    },
  });
  return (dt) => {
    age = Math.min(1, age + dt);
    button.rotation.z = Math.sin(age * 76) * 0.165 * Math.exp(-age * 6);
    button.position.y = 1.004 - 0.027 * Math.max(0, 1 - age * 7);
  };
}
// A station clock faces the entry. Local wall time is independent of
// campus lighting, so the clock still makes sense in a long session.
function stationClock(k) {
  const { drum, box } = k;
  const frame = part(k.root, 3.17, 2.879, 3.79, yaw),
    hands = part(k.group, 3.17, 2.879, 3.79, yaw);
  for (const x of [-0.214, 0.214]) drum(frame, ink, x, 0.98, 0, 0.012, 1.19);
  for (const [color, r, z, h] of [
    [ink, 0.528, 0, 0.162],
    [brass, 0.488, 0.077, 0.034],
    [linen, 0.464, 0.089, 0.028],
  ]) {
    drum(frame, color, 0, 0, z, r, h, r, 48).rotation.x = Math.PI / 2;
  }
  for (let i = 0; i < 60; i++) {
    const a = (i * Math.PI) / 30;
    box(
      frame,
      ink,
      0.418 * Math.sin(a),
      0.418 * Math.cos(a),
      0.108,
      i % 5 ? 0.007 : 0.022,
      i % 5 ? 0.021 : 0.063,
      0.009,
    ).rotation.z = -a;
  }
  drum(frame, brass, 0, 0, 0.148, 0.033, 0.086).rotation.x = Math.PI / 2;
  const h = box(hands, ink, 0, 0, 0.116, 0.033, 0.283, 0.008),
    m = box(hands, ink, 0, 0, 0.129, 0.023, 0.393, 0.008),
    s = box(hands, red, 0, 0, 0.14, 0.011, 0.46, 0.008);
  h.geometry.translate(0, 0.109, 0);
  m.geometry.translate(0, 0.166, 0);
  s.geometry.translate(0, 0.137, 0);
  let last;
  return () => {
    const now = Math.floor(Date.now() / 1000);
    if (now === last) return;
    last = now;
    const time = new Date(now * 1000),
      minute = time.getMinutes() + time.getSeconds() / 60;
    h.rotation.z = (-(time.getHours() + minute / 60) * Math.PI) / 6;
    m.rotation.z = (-minute * Math.PI) / 30;
    s.rotation.z = (-time.getSeconds() * Math.PI) / 30;
  };
}
function counter(k) {
  const { box, root, slab, glow } = k,
    g = part(root, 3.17, 0, 3.88, yaw);
  k.block(3.17, 3.88, 0.917, 4.958, 0, 2.16);
  k.shadow(g, 0, 0, 0, 6.95, 1.818);
  slab(g, dark, 0, 0.097, 0, 4.712, 0.194, 0.695, 0.29);
  slab(g, glow, 0, 0.198, 0, 4.75, 0.025, 0.697, 0.29);
  slab(g, jade, 0, 0.55, 0, 4.822, 0.695, 0.801, 0.34);
  for (let i = -29; i <= 29; i++) box(g, 0x4c7872, i * 0.071, 0.548, 0.408, 0.025, 0.672, 0.022);
  slab(g, brass, 0, 0.905, 0, 4.845, 0.044, 0.83, 0.37);
  slab(g, linen, 0, 0.951, 0, 4.928, 0.061, 0.915, 0.411);
  for (const [a, kind, label] of [
    [-1.474, "inbox", "Correspondence"],
    [-0.107, "people", "Find someone"],
  ]) {
    box(g, ink, a, 1.008, 0, 0.39, 0.047, 0.264, 0.02);
    box(g, ink, a, 1.169, -0.049, 0.118, 0.308, 0.076);
    box(g, ink, a, 1.534, 0, 1.296, 0.798, 0.076, 0.029);
    k.display({ id: kind, kind, label, x: 3.124, y: 1.534, z: 3.88 + a, w: 1.238, h: 0.738, yaw });
  }
  box(g, dark, 1.497, 1.576, 0, 1.492, 1.152, 0.076, 0.03);
  panel(g, 1.497, 1.576, 0.043, 1.408, 0.88, directory);
  k.action({
    id: "directory",
    frontOnly: true,
    kind: "map",
    label: "Campus map",
    x: 3.122,
    y: 1.576,
    z: 5.377,
    w: 1.462,
    d: 0.101,
    h: 1.034,
    yaw,
  });
  planter(k, g, -2.242, 0.984, 0.055, 0.285);
}
function pigeonholes(k) {
  const { box, root } = k,
    g = part(root, 6.64, 0, 3.97, yaw);
  k.block(6.64, 3.97, 0.594, 4.105, 0, 2.34);
  box(g, dark, 0, 1.137, -0.199, 4.1, 2.271, 0.112);
  for (let i = -3; i <= 3; i++) box(g, wood, (2 / 3) * i, 1.68, 0.041, 0.054, 1.16, 0.411);
  for (let i = 0; i <= 3; i++) box(g, oak, 0, 1.1 + i * 0.387, 0.032, 4.091, 0.048, 0.458);
  for (let i = -3; i < 3; i++) {
    const x = ((i + 0.5) * 2) / 3;
    for (let j = 0; j < 4; j++) {
      box(g, wood, x, 0.153 + j * 0.266, 0.075, 0.644, 0.252, 0.413);
      box(g, brass, x, 0.215 + j * 0.266, 0.305, 0.159, 0.029, 0.05);
    }

    for (let j = 0; j < 3; j++) {
      const y = 1.134 + j * 0.387;
      box(g, ink, x, y - 0.037, 0.266, 0.148, 0.05, 0.02);
      box(g, linen, x, y - 0.037, 0.278, 0.119, 0.029, 0.005);
    }
  }
  planter(k, g, -1.624, 2.289, 0.014, 0.56);
  planter(k, g, 1.523, 2.289, 0.014, 0.386);
  return mail(k);
}
// One envelope per correspondence, in reading order, not simulated activity.
// The reference and hover label read from the very same slice as the geometry.
function mail(k) {
  const envelope = new T.CanvasTexture(stationery());
  envelope.colorSpace = T.SRGBColorSpace;
  const mail = new T.InstancedMesh(
    new T.BoxGeometry(0.477, 0.278, 0.024),
    new T.MeshLambertMaterial({ map: envelope }),
    18,
  );
  const shelf = part(k.group, 6.64, 0, 3.97, yaw);
  shelf.add(mail);
  let inbox = [];
  for (let i = 0; i < 18; i++) {
    const x = (((i % 6) - 2.5) * 2) / 3,
      y = 2.037 - Math.floor(i / 6) * 0.387;
    mail.setMatrixAt(i, new T.Matrix4().makeRotationX(-0.207).setPosition(x, y, 0.162));
    mail.setColorAt(i, new T.Color([0xffe9ba, 0xcce6dc, 0xffd0ad][i % 3]));
    k.action({
      id: `letter${i}`,
      kind: "inbox",
      x: 6.441,
      y,
      z: 3.97 + x,
      w: 0.584,
      h: 0.352,
      d: 0.132,
      yaw,
      frontOnly: true,
      label: () => inbox[i]?.title || "Check the post",
      ref: () => inbox[i]?.ref,
    });
  }
  mail.computeBoundingSphere();
  mail.count = 0;
  return (rows) => {
    inbox = rows;
    mail.count = Math.min(18, inbox.length);
  };
}
function stationery() {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 144;
  const c = canvas.getContext("2d");
  c.fillStyle = "#ebe7e2";
  c.fillRect(0, 0, 256, 144);
  c.strokeStyle = "#a79182";
  c.lineWidth = 3;
  c.stroke(new Path2D("M0 144 L128 47 L256 144"));
  const fold = new Path2D("M0 0 L128 89 L256 0");
  c.fillStyle = "#fff";
  c.fill(fold);
  c.stroke(fold);
  c.fillStyle = "#c94a3a";
  c.beginPath();
  c.arc(128, 80, 18, 0, Math.PI * 2);
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = "#f6ae6d";
  c.stroke(new Path2D("M118 80 L128 70 L138 80 L128 90 Z"));
  return canvas;
}
function sofa(k) {
  const { box, root, slab, drum } = k,
    g = part(root, -6.92, 0, 4.212, -yaw);
  k.block(-6.92, 4.212, 1.06, 3.687, 0, 0.952);
  slab(g, 0x685644, 0, 0.002, 1.06, 4.26, 0.004, 3.71, 0.138);
  slab(g, 0xbda078, 0, 0.005, 1.06, 4.168, 0.003, 3.617, 0.101);
  for (let i = -27; i <= 27; i++) box(g, 0xaf8c69, i * 0.073, 0.007, 1.06, 0.004, 0.001, 3.46);
  k.shadow(g, 0, 0.008, 0, 5.69, 2.045);
  slab(g, dark, 0, 0.132, 0, 3.472, 0.214, 0.799, 0.245);
  box(g, 0x92452d, 0, 0.274, 0, 3.683, 0.219, 0.986, 0.1);
  box(g, red, 0, 0.657, -0.391, 3.65, 0.741, 0.287, 0.13).rotation.x = -0.09;
  for (const s of [-1, 1]) box(g, red, 1.721 * s, 0.501, 0, 0.246, 0.536, 1.046, 0.113);
  for (let i = -1; i <= 1; i++) {
    box(g, 0xcc6040, 1.055 * i, 0.394, 0.112, 1.044, 0.203, 0.816, 0.097);
    box(g, 0xdc6b43, 1.055 * i, 0.751, -0.172, 1.042, 0.489, 0.261, 0.12).rotation.x = -0.182;
    k.seat(`lounge${i}`, -6.833, 0.493, 4.212 - i * 1.055, yaw);
  }
  for (const s of [-1, 1])
    box(g, s === 1 ? jade : linen, 1.423 * s, 0.71, 0.147, 0.366, 0.459, 0.46, 0.14).rotation.z = 0.203 * s;
  const t = part(root, -5.013, 0, 4.212, -yaw);
  k.block(-5.013, 4.212, 0.958, 2.22, 0, 0.474);
  k.shadow(t, 0, 0.008, 0, 3.19, 1.685);
  slab(t, wood, 0, 0.417, 0, 2.237, 0.069, 0.978, 0.44);
  slab(t, oak, 0, 0.457, 0, 2.24, 0.029, 0.98, 0.44);
  for (const s of [-1, 1]) drum(t, jade, 0.56 * s, 0.208, 0, 0.138, 0.397, 0.213);
  cup(k, t, -0.699, 0.473, 0.013, jade);
  k.action({
    id: "tea",
    kind: "drink",
    x: -5,
    y: 0.535,
    z: 4.911,
    w: 0.225,
    h: 0.164,
    d: 0.225,
    label: "Sip the matcha",
    run() {
      k.sound("sip");
      return "Warm matcha · toasted rice and a grassy finish";
    },
  });
  for (let i = 0; i < 3; i++)
    box(t, [red, dark, linen][i], 0.617, 0.496 + 0.047 * i, 0.08, 0.392, 0.045, 0.272).rotation.y = i * 0.169;
}
// A real one-minute timer. The neck stays fixed; volume, not the height
// of a cone, is proportional to elapsed time. Turning in mid-flow reverses it.
function hourglass(k) {
  const { drum, shape, glass } = k,
    x = -5.004,
    y = 0.783,
    z = 4.212;
  const pivot = part(k.group, x, y, z),
    frame = part(pivot);
  drum(k.root, dark, x, 0.486, z, 0.202, 0.032);
  for (const s of [-1, 1]) {
    drum(frame, wood, 0, s * 0.243, 0, 0.155, 0.034);
    drum(frame, brass, 0, s * 0.223, 0, 0.134, 0.01);
    shape(
      frame,
      glass,
      0,
      0.11 * s,
      0,
      new T.CylinderGeometry(s > 0 ? 0.115 : 0.006, s > 0 ? 0.006 : 0.115, 0.219, 24, 1, true),
    );
  }
  for (let i = 0; i < 3; i++)
    drum(frame, brass, Math.sin(2.094 * i) * 0.137, 0, Math.cos(2.094 * i) * 0.137, 0.009, 0.473);
  batch(frame);
  const sand = part(k.group, x, y, z);
  const top = drum(sand, brass, 0, 0, 0, 0.103, 0.207, 0.002);
  const bottom = drum(sand, brass, 0, 0, 0, 0.003, 0.197, 0.1);
  const stream = drum(k.group, brass, x, y - 0.108, z, 0.002, 0.214);
  let left = 0,
    turnUntil = 0,
    emptyAt = 0;
  k.action({
    id: "minute",
    kind: "timer",
    label: () => (left > 0 ? `Turn the glass · ${Math.ceil(left)}s left` : "Turn the minute glass"),
    x,
    y,
    z,
    w: 0.365,
    h: 0.6,
    d: 0.365,
    run() {
      const now = performance.now();
      if (now < turnUntil) return;
      turnUntil = now + 725;
      emptyAt = turnUntil + 60000 - Math.max(0, emptyAt - now);
      k.sound("light");
    },
  });
  // Measure real elapsed time, even if the pavilion was culled while away.
  function tick() {
    const now = performance.now();
    const remaining = Math.max(0, (turnUntil - now) / 725);
    pivot.rotation.x = Math.PI * (1 - remaining);
    sand.rotation.x = remaining > 0 ? pivot.rotation.x : 0;
    stream.visible = now >= turnUntil && now < emptyAt;
    left = Math.max(0, (emptyAt - Math.max(now, turnUntil)) / 1000);
    if (remaining > 0) return;
    const h = Math.cbrt(left / 60),
      b = Math.cbrt(1 - left / 60);
    top.scale.setScalar(h);
    top.position.y = 0.1035 * h;
    bottom.scale.setScalar(b);
    bottom.position.y = -0.216 + 0.0985 * b;
    top.visible = left > 0;
    bottom.visible = left < 60;
  }
  tick();
  return tick;
}
function lantern(k, x, z, s) {
  const { drum, root, ball, glow } = k;
  k.shadow(root, x, 0, z, 1.23, 1.23);
  drum(root, dark, x, 0.051, z, 0.306, 0.096);
  drum(root, ink, x, 0.756 * s, z, 0.019, 1.5 * s);
  ball(root, glow, x, 1.414 * s, z, 0.32, 0.436, 0.32);
  for (let i = -4; i <= 4; i++) {
    const r = 0.321 * Math.sqrt(1 - (i * 0.211) ** 2);
    drum(root, wood, x, 1.414 * s + i * 0.092, z, r, 0.008, r, 24);
  }
  drum(root, dark, x, 1.414 * s + 0.438, z, 0.083, 0.051);
  k.block(x, z, 0.556, 0.556);
}
export function lobby(k) {
  counter(k);
  const updateMail = pigeonholes(k),
    clock = stationClock(k);
  sofa(k);
  lantern(k, -7.849, 2.259, 1.23);
  lantern(k, -7.849, 5.972, 1);
  for (const x of [-3.319, 7.862]) {
    planter(k, k.root, x, 0, 2.016, 1.134);
    k.block(x, 2.016, 0.747, 0.747);
  }
  const ring = bell(k),
    minute = hourglass(k);
  return ({ dt, data }) => {
    updateMail(data?.inbox ?? []);
    clock();
    ring(dt);
    minute();
  };
}
