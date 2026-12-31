import * as T from "./graphics.js";
import { Model, tint } from "./avatar-model.js";

// Distant figures keep the same silhouette and palette, down to the hair ties.
function silhouette(m, { skin, coat, hair, cut, width, height, accent, outfit, accessory }) {
  const h = 0.657 * height;
  m.loft(
    coat,
    [
      [-0.04, 0.16, 0.115],
      [0.2, 0.16, 0.11],
      [0.41, 0.218, 0.107],
      [0.47, 0.08, 0.072],
    ].map(([y, x, z]) => [y * height, x * width, z]),
    0,
    8,
  );
  m.loft(
    skin,
    [
      [h - 0.23, 0.05, 0.05],
      [h - 0.14, 0.06, 0.06, -0.05],
      [h - 0.05, 0.118, 0.12, -0.03],
      [h + 0.08, 0.117, 0.127, -0.03],
      [h + 0.13, 0.065, 0.05],
    ],
    0,
    9,
  );
  m.surface(12, 5, (a, t) => {
    const phi = (1 - t) * (1.28 + 1.12 * Math.min(1, a * a));
    return [
      0.146 * Math.sin(phi) * Math.sin(a),
      h + 0.175 * Math.cos(phi),
      -0.012 - 0.155 * Math.sin(phi) * Math.cos(a),
      hair,
    ];
  });
  for (const s of [-1, 1]) m.ball("#3f3041", s * 0.045, h - 0.01, -0.142, 0.016, 0.011, 0.006, 5);
  if (cut === 2) m.ball(hair, 0, h + 0.13, 0.11, 0.079, 0.079, 0.072, 6);
  if (cut === 4) m.ball(hair, 0, h + 0.063, 0.139, 0.071, 0.121, 0.062, 7);
  if ([1, 3].includes(cut)) m.ball(hair, 0, h - 0.033, 0.051, 0.139, 0.106, 0.1, 7);
  if (accessory === 1) for (const s of [-1, 1]) m.ball(accent, s * 0.152, h - 0.019, -0.024, 0.031, 0.056, 0.051, 6);
  if (outfit === 0) m.ball(coat, 0, 0.39 * height, 0.091, 0.16, 0.079, 0.061, 7);
  if (outfit === 1)
    m.loft(
      accent,
      [
        [0.266 * height, 0.19 * width, 0.117],
        [0.309 * height, 0.198 * width, 0.119],
      ],
      0,
      8,
    );
  if (outfit >= 2)
    m.loft(
      "#fff0d8",
      [
        [0.24 * height, 0.003, 0.003, -0.116],
        [0.43 * height, 0.088, 0.043, -0.088],
        [0.47 * height, 0.06, 0.06, -0.012],
      ],
      0,
      8,
    );
  m.ball(accent, 0.113, 0.38, -0.097, 0.021, 0.021, 0.012, 5);
}

function limb(parent, s, { pants, skin, coat, outfit }) {
  const a = new Model(),
    b = new Model(),
    c = new Model();
  a.loft(
    pants,
    [
      [-0.42, 0.062, 0.062],
      [-0.28, 0.078, 0.077],
      [0.032, 0.092, 0.095],
    ],
    0,
    6,
  );
  a.ball(pants, 0, -0.395, 0, 0.059, 0.059, 0.059, 6);
  b.loft(
    pants,
    [
      [-0.4, 0.057, 0.063],
      [0, 0.065, 0.065],
    ],
    0,
    6,
  );
  b.ball("#302a3d", 0, -0.426, -0.049, 0.068, 0.055, 0.142, 7);
  c.loft(
    outfit === 2 ? "#fff0d8" : coat,
    [
      [-0.5, 0.042, 0.042, -0.044],
      [-0.266, 0.065, 0.065],
      [0, 0.067, 0.069],
      [0.06, 0.01, 0.01],
    ],
    0,
    6,
  );
  c.ball(skin, 0, -0.577, -0.064, 0.041, 0.091, 0.044, 6);
  const leg = a.mesh(parent),
    shin = b.mesh(leg),
    arm = c.mesh(parent);
  leg.position.x = s * 0.085;
  shin.position.y = -0.397;
  arm.position.x = s * 0.203;
  return (hip, sit, swing, carry) => {
    leg.position.y = hip;
    leg.rotation.x = 1.43 * sit + s * swing * 0.25;
    shin.rotation.x = -1.43 * sit;
    arm.position.y = hip + 0.398;
    const reach = carry ? (s < 0 ? 0.15 + sit * 0.68 : 0.91) : 0.62 * sit - s * swing * 0.3;
    arm.rotation.x = reach;
    arm.scale.y = carry ? (s < 0 ? 0.81 - 0.29 * sit : 0.62) : 1 - 0.44 * sit;
  };
}

export function distant(parent, style) {
  const group = new T.Group();
  parent.add(group);
  const m = new Model();
  silhouette(m, style);
  const body = m.mesh(group),
    left = limb(group, -1, style),
    right = limb(group, 1, style);
  group.traverse((part) => {
    part.castShadow = false;
  });
  return {
    group,
    update(sit, swing, book, umbrella) {
      const hip = 0.879 - 0.323 * sit - 0.028 * swing * swing;
      body.position.y = hip;
      body.rotation.y = -0.102 * swing;
      left(hip, sit, swing, book);
      right(hip, sit, swing, umbrella);
    },
  };
}

function parasol(color) {
  const m = new Model();
  const ebony = "#423443",
    brass = "#e2a252";
  m.loft(
    ebony,
    [
      [-0.118, 0.016, 0.016],
      [0.963, 0.008, 0.008],
    ],
    0,
    7,
  );
  m.loft(
    brass,
    [
      [-0.025, 0.017, 0.017],
      [-0.012, 0.017, 0.017],
      [0, 0.008, 0.008],
    ],
    0,
    7,
  );
  m.ball(ebony, 0, 0.964, 0, 0.016, 0.029, 0.016, 8);
  // Scallops between the stays, a thin dyed border and a woven stripe.
  m.surface(72, 12, (a, t, j) => {
    const pleat = Math.cos(a * 12);
    const r = 0.622 * (1 - t) * (1 + pleat * 0.014);
    const y = 0.946 - 0.218 * (1 - t) ** 1.77 - 0.018 * pleat * (1 - t) ** 3;
    const stripe = j === 1 || j === 10;
    return [r * Math.sin(a), y, -r * Math.cos(a), stripe ? "#ffdfa9" : tint(color, 0.88 - 0.18 * pleat)];
  });
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const p = (r, y) => [r * Math.sin(a), y, -r * Math.cos(a)];
    m.stroke(ebony, [p(0, 0.94), p(0.32, 0.863), p(0.63, 0.703)], 0.003, 0.003, [Math.cos(a), 0, Math.sin(a)], 4);
    m.ball(brass, ...p(0.63, 0.704), 0.008, 0.011, 0.008, 5);
  }
  const mesh = m.mesh(new T.Group());
  mesh.material.side = T.DoubleSide;
  return mesh;
}

export function notebook(color) {
  const cover = new T.RoundedBoxGeometry(0.034, 0.245, 0.32, 1, 0.011);
  const pages = new T.BoxGeometry(0.028, 0.231, 0.318).translate(0, 0, -0.007);
  const band = new T.BoxGeometry(0.036, 0.247, 0.013).translate(0, 0, -0.105);
  const parts = [cover, pages.toNonIndexed(), band.toNonIndexed()];
  for (const [i, p] of parts.entries()) {
    const c = new T.Color([color, "#ffeac2", "#443240"][i]);
    const colors = new T.BufferAttribute(new Float32Array(p.attributes.position.count * 3), 3);
    for (let j = 0; j < colors.count; j++) colors.setXYZ(j, c.r, c.g, c.b);
    p.setAttribute("color", colors);
  }
  return new T.Mesh(T.mergeGeometries(parts), new T.MeshLambertMaterial({ vertexColors: true }));
}

export function props() {
  const umbrellas = ["#21847d", "#d85239", "#4d5b83", "#f9b552"].map(parasol);
  const books = ["#39516c", "#ae4a38", "#438770"].map(notebook);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "#21132096");
  gradient.addColorStop(1, "#21132000");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1.13, 0.8).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  shadow.position.y = 0.015;
  return (group, index) => {
    const umbrella = umbrellas[index % umbrellas.length].clone(),
      book = books[index % books.length].clone();
    group.add(umbrella, book, shadow.clone());
    umbrella.visible = book.visible = false;
    return { umbrella, book };
  };
}
