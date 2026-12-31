import { indexPlate } from "./ops-charts.js";
import * as T from "./graphics.js";
import { ink, iron, brass, paper, flame, jade, paint, decal, part, pose } from "./ops-model.js";

// A continuous woodblock landscape on the two perforated roller screens.
function horizon(c, w, h) {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#f6e4bf");
  sky.addColorStop(0.72, "#f4af75");
  sky.addColorStop(1, "#ef7443");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#ea533b";
  c.beginPath();
  c.arc(w * 0.63, h * 0.34, 107, 0, Math.PI * 2);
  c.fill();
  for (let i = 0; i < 54; i++) {
    const x = w * (0.5 + 0.49 * Math.sin(1.73 * i)),
      y = 25 + ((i * 49) % 205);
    c.fillStyle = "#fff3ce91";
    c.fillRect(x, y, 13 + ((i * 65) % 271), 1 + (i % 5));
  }
  const colors = ["#d57b57", "#b2614d", "#824858", "#466070", "#234953", "#173337"];
  colors.forEach((color, i) => {
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) {
      const p = (x / w) * 11 + i * 6.9;
      c.lineTo(
        x,
        h *
          (0.41 +
            0.106 * i +
            0.115 * Math.sin(p) +
            0.041 * Math.sin(3 * p) +
            0.013 * Math.cos(9 * p) +
            0.004 * Math.sin(17 * x)),
      );
    }
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = color;
    c.fill();
    c.strokeStyle = "#ffe6ac9b";
    c.stroke();
  });
  c.fillStyle = "#1a3140";
  c.font = "500 58px serif";
  c.fillText("星", 59, 90);
  c.fillText("空", 59, 162);
  c.fillStyle = "#23374946";
  for (let y = 0; y < h; y += 6) c.fillRect(0, y, w, 1);
}
function frame(c, w, h) {
  c.fillStyle = "#182135";
  c.fillRect(0, 0, w, h);
  c.textBaseline = "middle";
  for (let i = 0; i < 18; i++) {
    const y = 4 + i * 56,
      network = i === 4 || i === 13;
    c.fillStyle = network ? "#ffcf81" : i % 2 ? "#445664" : "#34505b";
    c.fillRect(0, y, w, 52);
    c.fillStyle = "#172332";
    c.fillRect(20, y + 6, 279, 39);
    if (network) {
      patchPanel(c, y);
    } else {
      drives(c, y);
    }
    c.fillStyle = "#f4e4cd";
    c.font = "14px monospace";
    c.fillText(String(i + 1).padStart(2, "0"), 318, y + 14);
    c.fillStyle = i % 3 ? "#73d9cb" : "#f3b972";
    c.fillRect(317, y + 29, 8, 7);
    c.fillStyle = "#192633";
    c.fillRect(371, y + 9, 6, 35);
    c.fillRect(6, y + 9, 6, 35);
  }
}
function drives(c, y) {
  for (let x = 24; x < 292; x += 46) {
    c.fillStyle = "#748592";
    c.fillRect(x, y + 9, 41, 32);
    c.fillStyle = "#243440";
    c.fillRect(x, y + 11, 41, 29);
    c.fillStyle = "#101828";
    for (let i = 0; i < 4; i++) c.fillRect(x + 4, y + 14 + i * 6, 19, 3);
    c.fillStyle = "#ed9561";
    c.fillRect(x + 30, y + 12, 8, 8);
  }
}
function patchPanel(c, y) {
  for (let x = 25; x < 288; x += 22) {
    c.fillStyle = "#8c9fa6";
    c.fillRect(x, y + 10, 18, 30);
    c.fillStyle = "#172332";
    c.fillRect(x + 2, y + 13, 14, 11);
    c.fillRect(x + 2, y + 27, 14, 11);
  }
}
function rack(m, g, x, face, dots) {
  const { box, strip, path } = m;
  box(g, ink, x, 1.34, 0.471, 0.883, 2.36, 0.067);
  decal(g, face, x, 1.34, 0.506, 0.79, 2.14);
  for (const sign of [-1, 1]) {
    box(g, iron, x + sign * 0.416, 1.34, 0.517, 0.042, 2.27, 0.034);
    box(g, brass, x + sign * 0.415, 1.39, 0.544, 0.014, 0.44, 0.044);
    for (const y of [1.17, 1.61]) box(g, ink, x + sign * 0.415, y, 0.529, 0.035, 0.046, 0.072);
  }
  for (let i = 0; i < 18; i++) dots.push(pose(g, x + 0.325, 2.346 - i * (2.14 / 18), 0.51));
  strip(g, 0x9cf7e9, x, 0.214, 0.508, 0.56, 0.01, 0.006);
  for (let i = 0; i < 5; i++) {
    const a = x - 0.34 + i * 0.09,
      y = 1.87 - (i % 2) * 1.064;
    path(
      g,
      [flame, jade, brass, paper, iron][i],
      [
        [a, y, 0.507],
        [a, y, 0.58],
        [a + 0.085, y - 0.055 - i * 0.016, 0.602],
        [a + 0.137, y - 0.029, 0.551],
        [a + 0.137, y - 0.029, 0.509],
      ],
      0.007,
    );
  }
}
function cork({ box }, g) {
  box(g, ink, 0, 1.47, -0.527, 2.52, 1.52, 0.046, 0.022);
  box(g, 0xb57c50, 0, 1.47, -0.565, 2.46, 1.46, 0.038);
  box(g, brass, 0, 0.72, -0.578, 2.48, 0.025, 0.118);
}
function shutter({ kit }, g, screen, id, open) {
  const { x, y, z, yaw } = pose(g, 0, 2.51, 0.646);
  const roll = part(kit.group, x, y, z, yaw);
  const mesh = decal(roll, screen, 0, 0, 0, 3.54, 2.39);
  mesh.geometry.translate(0, -1.195, 0);
  const edge = new T.Mesh(new T.BoxGeometry(3.53, 0.044, 0.052), new T.MeshLambertMaterial({ color: brass }));
  roll.add(edge);
  let target = open ? 0.06 : 1,
    amount = target;
  let initialized = false;
  function adjust({ dt, reduced }) {
    if (initialized && amount === target) return;
    initialized = true;
    amount = reduced || Math.abs(amount - target) < 0.0001 ? target : T.MathUtils.damp(amount, target, 5, dt);
    mesh.scale.y = amount;
    const uv = mesh.geometry.getAttribute("uv");
    uv.setY(0, amount);
    uv.setY(1, amount);
    uv.needsUpdate = true;
    edge.position.y = -2.39 * amount;
  }
  adjust({ dt: 0 });
  kit.action({
    ...pose(g, 0, 1.37, 0.668),
    id: `screen-${id}`,
    label: () => (target === 1 ? "Raise the mountain screen" : "Lower the mountain screen"),
    kind: "inspect",
    frontOnly: true,
    w: 3.55,
    h: 2.52,
    d: 0.065,
    run() {
      kit.sound("door");
      target = target === 1 ? 0.06 : 1;
    },
  });
  return adjust;
}
function indexStrip(m, g, side) {
  const kind = side === 1 ? "services" : "commands";
  const display = paint(512, 704, () => {});
  const ctx = display.map.image.getContext("2d");
  const active = [];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.89;
    m.box(g, ink, x, 1.39, 0.555, 0.79, 0.313, 0.087, 0.02);
    const uv = decal(g, display, x, 1.39, 0.602, 0.741, 0.255).geometry.getAttribute("uv");
    for (let j = 0; j < 4; j++) uv.setY(j, (uv.getY(j) + 3 - i) / 4);
    m.kit.action({
      ...pose(g, x, 1.39, 0.608),
      id: `index-${kind}-${i}`,
      kind,
      w: 0.807,
      h: 1.24,
      d: 0.12,
      frontOnly: true,
      label: () => (active[i] ? `Read ${active[i].title}` : `Browse ${kind}`),
      ref: () => active[i]?.ref,
    });
  }
  let unavailable;
  return ({ data }) => {
    const failed = !!data?.errors?.[kind];
    for (let i = 0; i < 4; i++) {
      const row = failed ? null : data?.[kind]?.[i];
      if (unavailable === failed && row === active[i]) continue;
      active[i] = row;
      indexPlate(ctx, i, kind, row, failed);
      display.map.needsUpdate = true;
    }
    unavailable = failed;
  };
}
function bank(m, assets, side, outer, dots) {
  const { kit, root, box, strip, post } = m,
    x = side * (outer ? 7.6 : 4.2),
    yaw = (-side * Math.PI) / 2;
  const g = part(root, x, 0, 4.15, yaw);
  m.shade(g, 0, 0, 6.38, 2.41);
  kit.block(x, 4.15, 3.72, 1.21, yaw, 2.77);
  box(g, ink, 0, 1.3, 0, 3.66, 2.56, 1.004, 0.036);
  box(g, iron, 0, 0.066, 0, 3.45, 0.132, 1.03);
  for (let i = 0; i < 4; i++) rack(m, g, (i - 1.5) * 0.89, assets.face, dots);
  for (const end of [-1, 1]) {
    const ex = end * 1.84;
    box(g, iron, ex, 1.32, 0.04, 0.055, 2.58, 1.093);
    for (let i = 0; i < 8; i++) box(g, ink, ex + end * 0.031, 2.014 + i * 0.05, 0.044, 0.014, 0.022, 0.74);
    box(g, brass, ex + end * 0.032, 1.86, 0.046, 0.02, 0.014, 0.72);
    box(g, jade, end * 1.803, 1.3, 0.6, 0.074, 2.52, 0.126);
    post(g, iron, end * 1.43, 3.56, 0, 0.026, 1.68);
  }
  box(g, 0xbd7449, 0, 2.603, 0.067, 3.78, 0.16, 1.27, 0.035);
  strip(g, 0xffdf9c, 0, 2.585, 0.704, 3.57, 0.042, 0.018);
  box(g, ink, 0, 3.684, 0, 3.62, 0.062, 0.36);
  for (let i = 0; i < 3; i++) box(g, [brass, flame, jade][i], 0, 3.741, -0.112 + i * 0.109, 3.62, 0.058, 0.085);
  if (!outer && side === 1) cork(m, g);
  if (outer) return indexStrip(m, g, side);
  return shutter(m, g, assets.mural, side, side > 0);
}
function activity(group, dots) {
  const lights = new T.InstancedMesh(new T.BoxGeometry(0.026, 0.014, 0.006), new T.MeshBasicMaterial(), dots.length);
  const matrix = new T.Matrix4(),
    color = new T.Color();
  dots.forEach(({ yaw, x, y, z }, i) => lights.setMatrixAt(i, matrix.makeRotationY(yaw).setPosition(x, y, z)));
  group.add(lights);
  let prev = -1;
  return (time) => {
    const step = Math.floor(time * 7);
    if (step === prev) return;
    prev = step;
    for (let i = 0; i < dots.length; i++) {
      const blink = Math.sin(i * 14.27 + step * 0.419) * Math.cos(i * 0.223 - step * 1.2);
      lights.setColorAt(i, color.setHex(blink < -0.27 ? 0x34546b : 0x82ffce));
    }
    lights.instanceColor.needsUpdate = true;
  };
}
export function vault(m) {
  const dots = [],
    actions = [],
    assets = { face: paint(384, 1024, frame), mural: paint(1024, 688, horizon) };
  for (const s of [-1, 1]) for (const outer of [true, false]) actions.push(bank(m, assets, s, outer, dots));
  const flash = activity(m.kit.group, dots);
  flash(0);
  return (state) => {
    if (!state.reduced) flash(state.time);
    for (const action of actions) action(state);
  };
}
