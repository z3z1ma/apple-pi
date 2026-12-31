import * as T from "./graphics.js";
import { beam, box, mesh, place } from "./architecture-kit.js";
import { paint } from "./garden-art.js";
import { batch } from "./batch.js";
import { steeringWheel } from "./ferry-deck.js";

const navy = 0x143447,
  blue = 0x126274,
  sea = 0x28868e,
  shadow = 0x142332,
  oak = 0xb86834,
  rose = 0x683128,
  gold = 0xf1b451,
  cream = 0xfff0cb,
  red = 0xe94426,
  steel = 0xbad2d5,
  rope = 0xf4d49c,
  sides = [-1, 1];

// Stations from the transom to the raked stem. Above the waterline the
// cove stripe follows the sheer; below it the keel springs up at each end.
function radius(z) {
  const t = (z - 0.62) / 4.22;
  return 1.23 * (1 - t * t * (0.84 - 0.16 * t));
}
function sheer(z) {
  return 0.745 + 0.012 * (z - 1) ** 2;
}
function section(t, s, width, h) {
  const z = 3.6 - 7.2 * t;
  return [
    s * width * radius(z),
    h > 0 ? h * sheer(z) : h * (1 - 0.58 * (z / 3.6) ** 2),
    z * (0.96 + 0.04 * Math.min(h, 1)),
  ];
}
function skin(g) {
  // Lower stations retreat from the ends. Carry the same intersections
  // out across the stern, leaving a single unbroken stripe round the boat.
  const profile = [
    [0, -0.72, 0x81302b],
    [0.54, -0.47, 0xac3829],
    [0.86, -0.12, red],
    [0.9, 0.01, cream],
    [0.913, 0.075, blue],
    [0.95, 0.25, navy],
    [0.994, 0.69, gold],
    [0.996, 0.722, navy],
    [1, 0.784, cream],
    [1, 0.918, rose],
    [1.015, 0.958, oak],
    [1.015, 1.03, cream],
    [0.934, 1.03, cream],
    [0.934, 1, 0],
  ];
  for (let j = 1; j < profile.length; j++) {
    const [w, h, tint] = profile[j - 1],
      [u, y] = profile[j];
    const strip = new T.PlaneGeometry(1, 1, 60, 1),
      p = strip.attributes.position;
    for (let i = 0; i <= 60; i++) {
      const s = i < 30 ? 1 : -1,
        t = Math.abs(i - 30) / 30;
      p.setXYZ(i, ...section(1 - t, s, u, y));
      p.setXYZ(i + 61, ...section(1 - t, s, w, h));
    }
    strip.computeVertexNormals();
    mesh(g, strip, tint, 0, 0, 0);
    const cap = new T.PlaneGeometry(),
      c = cap.attributes.position;
    for (const [k, s] of sides.entries()) {
      c.setXYZ(k, ...section(0, s, u, y));
      c.setXYZ(k + 2, ...section(0, s, w, h));
    }
    cap.computeVertexNormals();
    mesh(g, cap, tint, 0, 0, 0);
  }
}
function planks(c) {
  c.fillStyle = "#663021";
  c.fillRect(0, 0, 512, 1536);
  for (let i = 0; i < 25; i++) {
    const x = 20.48 * i;
    c.fillStyle = ["#c87d46", "#d38952", "#e19b5d", "#c77b4a", "#d79053", "#d88e4d"][i % 6];
    c.fillRect(x + 1, 0, 19, 1536);
    c.fillStyle = "#ffd297";
    c.fillRect(x + 1, 0, 1, 1536);
    for (let j = 0; j < 100; j++) {
      c.fillStyle = j % 2 ? "#ffecbf30" : "#752e291a";
      c.fillRect(x + 2 + ((j * 3.89) % 16), (123 * j + i * 86) % 1536, 1, Math.sin(j) * 70 + 77);
    }
    for (let k = 0; k < 3; k++) {
      const y = (i * 169 + k * 512) % 1536;
      c.fillStyle = "#703729";
      c.fillRect(x, y, 20, 1.5);
      for (const offset of [-7, 6]) c.fillRect(x + 9, y + offset, 3, 3);
    }
  }
}
function deck(g) {
  const top = new T.PlaneGeometry(1, 1, 6, 30),
    { position, uv } = top.attributes;
  for (let i = 0; i < position.count; i++) {
    const t = Math.floor(i / 7) / 30,
      z = 7.2 * t - 3.6,
      x = radius(z) * ((i % 7) / 3 - 1);
    position.setXYZ(i, x, sheer(z), z);
    uv.setXY(i, x / 2.46 + 0.5, 1 - t);
  }
  top.computeVertexNormals();
  mesh(g, top, new T.MeshLambertMaterial({ map: paint(512, 1536, planks) }), 0, 0, 0);
  const name = paint(1024, 256, (c) => {
    c.fillStyle = "#123247";
    c.fillRect(0, 0, 1024, 256);
    c.strokeStyle = "#d6a15a";
    c.lineWidth = 6;
    c.strokeRect(11, 10, 1002, 236);
    c.fillStyle = "#ffe0a3";
    c.textAlign = "center";
    c.font = "bold 145px Georgia";
    c.fillText("P E T R E L", 512, 149);
    c.font = "bold 49px Georgia";
    c.fillText("✦    M A R I N E R ’ S   P O I N T    ✦", 512, 225);
  });
  mesh(g, new T.PlaneGeometry(1.06, 0.265), new T.MeshLambertMaterial({ map: name }), 0, 0.383, 3.536).rotation.x =
    0.173;
}
function post(g, c, x, y, z, r, h, bottom = r) {
  return mesh(g, new T.CylinderGeometry(r, bottom, h, 12), c, x, y, z);
}
function soft(g, c, x, y, z, w, h, d, r) {
  return mesh(g, new T.RoundedBoxGeometry(w, h, d, 1, r), c, x, y, z);
}
function winch(g, x, y, z) {
  post(g, navy, x, y + 0.024, z, 0.103, 0.048, 0.12);
  post(g, steel, x, y + 0.097, z, 0.063, 0.115, 0.094);
  for (let i = 0; i < 3; i++) post(g, rope, x, y + 0.066 + 0.023 * i, z, 0.095 - i * 0.003, 0.019);
  post(g, navy, x, y + 0.169, z, 0.099, 0.045, 0.065);
  post(g, gold, x, y + 0.196, z, 0.053, 0.013);
  post(g, shadow, x, y + 0.205, z, 0.025, 0.013);
}
function coachroof(g, glass) {
  soft(g, rose, 0, 0.85, -0.485, 1.58, 0.18, 2.45, 0.073);
  soft(g, cream, 0, 1.085, -0.48, 1.515, 0.54, 2.382, 0.17);
  soft(g, rose, 0, 1.324, -0.475, 1.51, 0.09, 2.31, 0.044);
  soft(g, cream, 0, 1.382, -0.475, 1.56, 0.112, 2.4, 0.053);
  for (const s of sides) {
    for (let j = -1; j <= 1; j++) {
      const z = -0.491 + j * 0.627;
      soft(g, navy, s * 0.751, 1.115, z, 0.048, 0.272, 0.589, 0.024);
      soft(g, gold, s * 0.777, 1.116, z, 0.019, 0.241, 0.56, 0.009);
      soft(g, glass, s * 0.789, 1.116, z, 0.015, 0.193, 0.506, 0.007);
      box(g, 0x81bebc, s * 0.798, 1.16, z, 0.007, 0.017, 0.49);
      box(g, navy, s * 0.807, 1.116, z - 0.137, 0.009, 0.201, 0.021);
    }
    for (const z of [-1.315, -0.44, 0.431]) post(g, gold, 0.6 * s, 1.49, z, 0.023, 0.145);
    beam(g, oak, [0.6 * s, 1.556, -1.423], [0.6 * s, 1.556, 0.531], 0.045);
    winch(g, s * 0.465, 1.44, 0.461);
  }
  // Smoke glass lifting hatch and a louvred companionway.
  box(g, rose, 0, 1.448, -1.18, 0.61, 0.061, 0.522);
  box(g, gold, 0, 1.48, -1.18, 0.574, 0.024, 0.486);
  box(g, glass, 0, 1.498, -1.18, 0.522, 0.015, 0.43);
  box(g, shadow, 0, 1.056, 0.714, 0.824, 0.612, 0.074);
  for (const s of sides) {
    box(g, oak, s * 0.175, 1.031, 0.761, 0.34, 0.539, 0.039);
    for (let i = 0; i < 6; i++) box(g, rose, s * 0.175, 0.878 + 0.063 * i, 0.789, 0.27, 0.042, 0.029).rotation.x = 0.46;
    post(g, gold, s * 0.055, 1.242, 0.809, 0.026, 0.052).rotation.x = Math.PI / 2;
  }
  soft(g, navy, 0, 1.481, 0.42, 0.661, 0.099, 0.765, 0.044);
  for (let i = -3; i <= 3; i++) box(g, oak, i * 0.081, 1.534, 0.43, 0.076, 0.021, 0.689);
}
function cockpit(g, s) {
  const bank = place(g, s * 0.761, 0, 1.953, -s * 0.057);
  soft(bank, cream, 0, 0.912, 0, 0.471, 0.346, 2.14, 0.058);
  box(bank, rose, 0, 1.08, 0, 0.48, 0.049, 2.16);
  for (const sign of sides) {
    soft(bank, blue, 0, 1.146, sign * 0.52, 0.441, 0.114, 1.016, 0.056);
    soft(bank, sea, 0, 1.164, sign * 0.52, 0.45, 0.027, 1.023, 0.012);
  }
  soft(bank, navy, s * 0.206, 1.256, 0, 0.097, 0.321, 2.11, 0.046);
  for (let k = -3; k <= 3; k++) post(bank, gold, s * 0.154, 1.29, k * 0.292, 0.019, 0.014).rotation.z = Math.PI / 2;
  winch(g, s * 1.047, sheer(0.69), 0.69);
  // A coiled spare sheet on the stern locker.
  for (let j = 0; j < 5; j++)
    mesh(g, new T.TorusGeometry(0.067 + j * 0.022, 0.012, 4, 18), rope, s * 0.519, 0.82, 3.271).rotation.x =
      -Math.PI / 2 - 0.054;
}
function rail(g, s) {
  let last;
  for (const z of [-3.5, -2.82, -1.85, -0.67, 0.47, 1.48, 2.58, 3.47]) {
    const x = s * 0.967 * radius(z),
      y = sheer(z),
      h = y + 0.573;
    post(g, navy, x, y + 0.058, z, 0.043, 0.076, 0.061);
    post(g, steel, x, y + 0.308, z, 0.018, 0.557);
    post(g, gold, x, h, z, 0.033, 0.057);
    if (last) {
      const ends = z < -1 || z > 2;
      beam(g, ends ? steel : rope, last, [x, h, z], ends ? 0.034 : 0.019);
      beam(g, steel, [last[0], last[1] - 0.248, last[2]], [x, h - 0.248, z], 0.015);
    }
    last = [x, h, z];
  }
  for (const z of [-1.85, 1.48]) {
    const x = s * (radius(z) + 0.09),
      y = sheer(z);
    beam(g, rope, [x, y - 0.11, z], [s * 0.967 * radius(z), y + 0.55, z], 0.022);
    post(g, blue, x, y - 0.287, z, 0.087, 0.389);
    post(g, cream, x, y - 0.279, z, 0.091, 0.287);
    for (const sign of sides) post(g, red, x, y - 0.279 + sign * 0.107, z, 0.093, 0.023);
  }
  for (const z of [-2.45, 3.205]) {
    const x = s * (radius(z) - 0.166),
      y = sheer(z);
    box(g, navy, x, y + 0.025, z, 0.087, 0.061, 0.147);
    beam(g, steel, [x, y + 0.076, z - 0.142], [x, y + 0.076, z + 0.142], 0.037);
  }
}
function buoy(g) {
  const ring = place(g, -0.48, 1.175, 3.56);
  for (const s of sides) beam(ring, rope, [s * 0.088, 0.182, 0], [s * 0.088, 0.227, -0.093], 0.029);
  mesh(ring, new T.TorusGeometry(0.203, 0.064, 9, 36), red, 0, 0, 0);
  mesh(ring, new T.TorusGeometry(0.282, 0.012, 5, 36), rope, 0, 0, 0);
  for (let j = 0; j < 4; j++) {
    mesh(ring, new T.TorusGeometry(0.203, 0.067, 9, 4, 0.41), cream, 0, 0, 0).rotation.z = (j * Math.PI) / 2 - 0.205;
  }
}
function helm(g) {
  post(g, navy, 0, 0.802, 2.048, 0.18, 0.108, 0.257);
  post(g, cream, 0, 1.124, 2.048, 0.094, 0.598, 0.159);
  post(g, navy, 0, 1.427, 2.048, 0.156, 0.183);
  post(g, gold, 0, 1.526, 2.048, 0.167, 0.037);
  post(g, rose, 0, 1.587, 2.048, 0.124, 0.088, 0.153);
  mesh(g, new T.SphereGeometry(0.118, 14, 8), blue, 0, 1.592, 2.048);
  post(g, gold, 0, 1.672, 2.048, 0.102, 0.017);
  for (const s of sides) beam(g, steel, [s * 0.19, 0.75, 1.953], [s * 0.19, 1.71, 1.953], 0.032);
  beam(g, steel, [-0.202, 1.71, 1.953], [0.202, 1.71, 1.953], 0.032);
}
// A steering compass on the starboard coaming. Its card turns beneath
// a fixed red lubber line so the deck view works with the HUD hidden.
function compassCard(c) {
  c.translate(256, 256);
  c.fillStyle = "#102f3f";
  c.fillRect(-256, -256, 512, 512);
  c.fillStyle = "#ffdc88";
  for (let i = 0; i < 72; i++) {
    c.fillRect(-3, -254, 6, i % 3 ? 12 : 27);
    c.rotate(Math.PI / 36);
  }
  c.textAlign = "center";
  c.font = "bold 88px Georgia";
  for (const label of ["N", "E", "S", "W"]) {
    c.fillStyle = label === "N" ? "#ff6545" : "#fff3ce";
    c.fillText(label, 0, -149);
    c.fill(new Path2D("M-24 0L0 -137L24 0Z"));
    c.fillStyle = "#e7ac54";
    c.fill(new Path2D("M0 0L0 -137L24 0Z"));
    c.rotate(Math.PI / 2);
  }
  c.beginPath();
  c.arc(0, 0, 18, 0, 7);
  c.fill();
}
function compass(root, g) {
  const x = 0.563,
    y = 1.405,
    z = 1.412,
    tilt = -0.58;
  const casework = place(g, x, y, z);
  casework.rotation.x = tilt;
  box(g, navy, x - 0.02, 1.028, z - 0.055, 0.124, 0.156, 0.219);
  beam(g, steel, [x - 0.045, 1.041, z - 0.055], [x, y, z], 0.06);
  for (const [r, h, d, c] of [
    [0.186, 0.089, -0.061, navy],
    [0.178, 0.04, -0.012, oak],
    [0.171, 0.024, 0.017, gold],
    [0.16, 0.02, 0.029, rose],
  ])
    mesh(casework, new T.CylinderGeometry(r, r, h, 36), c, 0, 0, d).rotation.x = Math.PI / 2;
  box(casework, red, 0, 0.146, 0.049, 0.011, 0.052, 0.013);
  const map = paint(512, 512, compassCard),
    face = place(root, x, y, z);
  face.rotation.x = tilt;
  return mesh(face, new T.CircleGeometry(0.151, 48), new T.MeshBasicMaterial({ map }), 0, 0, 0.041);
}
export function hull(root) {
  const g = place(root, 0, 0, 0),
    glass = new T.MeshPhongMaterial({ color: 0x124257, shininess: 35, specular: 0xa2f6ff, emissive: 0xeb7022 });
  skin(g);
  deck(g);
  coachroof(g, glass);
  helm(g);
  for (const s of sides) {
    rail(g, s);
    cockpit(g, s);
  }
  beam(g, steel, [-0.871, 1.396, 3.47], [0.871, 1.396, 3.47], 0.035);
  buoy(g);
  const card = compass(root, g);
  batch(g);
  const wheel = batch(steeringWheel(root));
  wheel.position.set(0, 1.481, 2.24);
  wheel.rotation.set(-0.09, Math.PI, 0, "YXZ");
  const rudder = place(root, 0, 0, 3.28);
  soft(rudder, navy, 0, -0.316, 0.061, 0.073, 1.013, 0.348, 0.034);
  return (boat, night) => {
    card.rotation.z = -boat.yaw;
    wheel.rotation.z = boat.rudder * 1.37;
    rudder.rotation.y = boat.rudder * 0.48;
    glass.emissiveIntensity = night * 1.21;
  };
}
