import { labels } from "./vinyl-art.js";
import { trackFor } from "./sound-score.js";
import { easel } from "./cafe-print.js";
import { service } from "./cafe-sparrow.js";
import * as T from "./graphics.js";
import { part, ink, jade, leaf, honey, walnut, brass, paper, red } from "./cafe-craft.js";

function cup(k, g, x, y, z, color) {
  k.round(g, color, x, y + 0.069, z, 0.084, 0.138, 0.061);
  k.round(g, paper, x, y + 0.137, z, 0.085, 0.009);
  k.round(g, 0xc69b76, x, y + 0.142, z, 0.078, 0.004);
  k.hoop(g, color, x + 0.084, y + 0.081, z, 0.039, 0.011);
}
function machine(k) {
  const { room, box, round, occlusion } = k,
    g = part(room, 0.45, 1.02, -2.78);
  occlusion(room, 0.45, 1.02, -2.78, 1.65, 1.14);
  box(g, ink, 0, 0.043, 0, 1.24, 0.086, 0.8, 0.038);
  box(g, jade, 0, 0.32, -0.183, 1.19, 0.54, 0.4, 0.047);
  box(g, red, 0, 0.545, 0, 1.276, 0.2, 0.76, 0.048);
  box(g, brass, 0, 0.655, 0, 1.23, 0.031, 0.71, 0.013);
  for (const side of [-1, 1]) {
    const x = 0.298 * side;
    box(g, ink, side * 0.572, 0.265, 0.042, 0.069, 0.39, 0.564, 0.024);
    round(g, brass, x, 0.438, 0.22, 0.096, 0.06);
    round(g, ink, x, 0.403, 0.22, 0.078, 0.04);
    round(g, brass, x, 0.373, 0.22, 0.026, 0.022);
    round(g, paper, x * 1.71, 0.545, 0.38, 0.066, 0.021).rotation.x = Math.PI / 2;
    box(g, ink, x * 1.71, 0.56, 0.395, 0.008, 0.055, 0.01).rotation.z = 0.5;
    cup(k, g, x, 0.099, 0.22, side > 0 ? paper : 0xe9b262);
    for (let i = 0; i < 3; i++) cup(k, g, side * (0.115 + 0.196 * i), 0.673, -0.078, paper);
  }
  for (let i = -12; i <= 12; i++) box(g, 0xa69784, i * 0.042, 0.092, 0.203, 0.024, 0.013, 0.319);
}
function brew(k, x, id, title, color, body) {
  const { kit, mobile, round, oval, take, timers } = k;
  const stream = mobile(x, 1.382, -2.56),
    foam = mobile(x, 1.262, -2.56),
    steam = mobile(x, 1.28, -2.56);
  round(stream, color, 0, -0.072, 0, 0.008, 0.144, 0.005);
  round(foam, color, 0, 0.0025, 0, 0.079, 0.005);
  for (let i = 0; i < 5; i++) {
    for (const sign of [-1, 1])
      oval(
        foam,
        paper,
        sign * (0.022 - i * 0.003),
        0.005,
        i * 0.018 - 0.043,
        0.027 - i * 0.004,
        0.0015,
        0.007,
      ).rotation.y = sign * 0.44;
  }
  oval(foam, paper, 0, 0.005, 0.009, 0.003, 0.0016, 0.054);
  for (let i = -1; i <= 1; i++) {
    for (let j = 0; j < 6; j++) {
      const x = i * 0.033 + 0.005 * Math.sin(j * 0.91 + i);
      oval(steam, paper, x, j * 0.011 + i * 0.009, 0, 0.0038, 0.009, 0.0038, 5).rotation.z =
        -0.38 * Math.cos(j * 0.91 + i);
    }
  }
  let state = "idle",
    elapsed = 0;
  function run() {
    if (state === "idle") {
      state = "brewing";
      elapsed = 0;
      kit.sound("brew");
      return `Brewing ${title.toLowerCase()}…`;
    }
    if (state === "brewing") return "Almost there…";
    take(id, title, body);
    kit.sound("sip");
    state = "idle";
  }
  const labels = {
    idle: `Brew ${title.toLowerCase()}`,
    brewing: `Brewing ${title.toLowerCase()}…`,
    ready: `Take ${title.toLowerCase()}`,
  };
  kit.action({ id, label: () => labels[state], kind: "drink", x, y: 1.4, z: -2.53, w: 0.582, h: 0.72, d: 0.49, run });
  timers.push(({ dt, time, reduced }) => {
    elapsed += dt;
    if (state === "brewing" && elapsed > 2.3) state = "ready";
    stream.visible = state === "brewing";
    stream.scale.y = Math.min(1, elapsed * 6);
    foam.visible = state !== "idle";
    foam.scale.setScalar(Math.min(1, elapsed * 0.45));
    steam.visible = state === "ready";
    steam.position.y = 1.29 + (reduced ? 0 : 0.025 * Math.sin(time * 5));
    steam.position.x = x + (reduced ? 0 : 0.016 * Math.sin(time * 4));
  });
}
function pastry(k, g, i) {
  const { round, oval, hoop } = k;
  round(g, paper, 0, 0.01, 0, 0.153, 0.02, 0.135);
  if (i === 0) {
    oval(g, 0xc47427, 0, 0.06, 0, 0.14, 0.103, 0.14, 16);
    const crust = part(g, 0, 0.06, 0, 0.63);
    for (let x = -2; x <= 2; x++)
      for (let z = -2; z <= 2; z++) {
        const dx = x * 0.047,
          dz = z * 0.047,
          dy = 0.1 * Math.sqrt(1 - (dx * dx + dz * dz) / 0.0196);
        const tile = k.box(crust, honey, dx, dy, dz, 0.046, 0.017, 0.046, 0.008);
        tile.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(dx, dy * 1.84, dz).normalize());
      }
  } else if (i === 1) {
    round(g, honey, 0, 0.087, 0, 0.109, 0.14);
    round(g, paper, 0, 0.091, 0, 0.11, 0.037);
    round(g, paper, 0, 0.167, 0, 0.111, 0.033);
    for (let j = -1; j <= 1; j++) {
      const berry = part(g, j * 0.058, 0.203, 0.03 * Math.cos(j * 3));
      oval(berry, red, 0, 0, 0, 0.04, 0.05, 0.04, 10);
      for (let l = -1; l <= 1; l++)
        oval(berry, brass, l * 0.016, 0.013 * l, 0.04 - 0.005 * Math.abs(l), 0.0025, 0.004, 0.0025, 5);
      oval(berry, leaf, 0, 0.043, 0, 0.029, 0.008, 0.014);
    }
  } else {
    const roll = part(g, 0, 0.116, 0, 0.15);
    round(roll, leaf, 0, 0, 0, 0.102, 0.186).rotation.x = Math.PI / 2;
    for (let j = 0; j < 3; j++) hoop(roll, paper, 0, 0, 0.093, 0.023 + j * 0.029, 0.009);
  }
}
function bakery(k) {
  const { kit, room, box, mobile, timers, take } = k;
  box(room, walnut, -1.87, 1.091, -2.62, 1.93, 0.148, 0.755, 0.04);
  box(room, brass, -1.87, 1.171, -2.62, 1.942, 0.023, 0.77);
  box(room, honey, -1.87, 1.616, -2.62, 1.942, 0.044, 0.77, 0.018);
  for (const x of [-2.8, -0.94]) for (const z of [-2.97, -2.28]) box(room, brass, x, 1.399, z, 0.029, 0.45, 0.029);
  const glass = new T.Mesh(
    new T.BoxGeometry(1.82, 0.405, 0.672),
    new T.MeshBasicMaterial({ color: 0xcefcff, opacity: 0.093, transparent: true, depthWrite: false }),
  );
  glass.position.set(-1.87, 1.39, -2.62);
  room.add(glass);
  const flavors = [
    ["Melon pan", "A crisp lattice of sugar over a soft, warm bun."],
    ["Strawberry cake", "Two layers of sponge and a spoonful of whipped cream."],
    ["Matcha roll", "A spiral of Uji tea and vanilla cream."],
  ];
  flavors.forEach(([title, body], i) => {
    const x = -2.46 + 0.59 * i,
      id = `cake${i}`,
      tray = mobile(x, 1.183, -2.45);
    pastry(k, tray, i);
    pastry(k, part(room, x, 1.183, -2.783), i);
    let refill = 0;
    kit.action({
      id,
      label: () => (refill ? "Restocking…" : `Take ${title.toLowerCase()}`),
      kind: "drink",
      x,
      y: 1.32,
      z: -2.46,
      w: 0.564,
      h: 0.51,
      d: 0.471,
      run() {
        if (refill) return "Another batch is on the way.";
        take(id, title, body);
        kit.sound("crunch");
        refill = 7;
      },
    });
    timers.push(({ dt }) => {
      refill = Math.max(0, refill - dt);
      tray.visible = refill < 0.46;
      tray.scale.setScalar(1 - Math.min(1, refill / 0.46) ** 2);
    });
  });
}
export function counter(k) {
  machine(k);
  k.kit.action({
    id: "barista",
    label: "Make your own coffee",
    kind: "coffee",
    x: 0.152,
    y: 1.4,
    z: -2.53,
    w: 0.582,
    h: 0.72,
    d: 0.49,
  });
  brew(k, 0.748, "hojicha", "Hojicha latte", 0xe2a567, "Roasted green tea with steamed milk and a drop of honey.");
  bakery(k);
  service(k);
}
function speaker(k, x) {
  const g = part(k.room, x, 0.92, -2.72);
  k.box(g, honey, 0, 0.325, 0, 0.403, 0.65, 0.391, 0.018);
  k.box(g, ink, 0, 0.325, 0.199, 0.37, 0.615, 0.02);
  for (const [y, r] of [
    [0.22, 0.161],
    [0.494, 0.093],
  ]) {
    k.round(g, 0x49545a, 0, y, 0.221, r, 0.034).rotation.x = Math.PI / 2;
    k.hoop(g, ink, 0, y, 0.239, r * 0.8, 0.018);
    k.oval(g, 0x1f2227, 0, y, 0.236, r * 0.4, r * 0.4, 0.035);
  }
}
function amplifier(k) {
  const { room, box, round, mobile } = k;
  box(room, jade, 6.4, 1, -2.668, 1.15, 0.15, 0.74, 0.026);
  box(room, walnut, 6.4, 0.942, -2.668, 1.16, 0.034, 0.749, 0.014);
  box(room, brass, 6.4, 0.967, -2.297, 1.1, 0.005, 0.004);
  for (const x of [5.93, 6.87]) {
    round(room, ink, x, 1.014, -2.288, 0.039, 0.034).rotation.x = Math.PI / 2;
    round(room, brass, x, 1.014, -2.267, 0.036, 0.014).rotation.x = Math.PI / 2;
    box(room, ink, x, 1.033, -2.258, 0.004, 0.023, 0.004);
  }
  const meters = [6.297, 6.503].map((x) => {
    box(room, ink, x, 1.015, -2.297, 0.195, 0.085, 0.014, 0.006);
    box(room, k.glow, x, 1.015, -2.288, 0.178, 0.068, 0.008);
    for (let i = -4; i <= 4; i++)
      box(room, i > 2 ? red : ink, x + 0.015 * i, 1.039 - 0.001 * i * i, -2.282, 0.003, 0.009, 0.003).rotation.z =
        -i * 0.2;
    const hand = mobile(x, 0.987, -2.279);
    box(hand, red, 0, 0.024, 0, 0.005, 0.049, 0.003);
    return hand;
  });
  const label = round(room, paper, 6.31, 1.104, -2.622, 0.109, 0.005, 0.109, 32);
  label.material = new T.MeshLambertMaterial();
  const led = round(room, k.glow, 6.64, 1.014, -2.295, 0.01, 0.009);
  led.rotation.x = Math.PI / 2;
  // The live light must not be merged with the rest of the amplifier.
  led.material = led.material.clone();
  return (status, reduced) => {
    label.material.color.set(labels[status.id]);
    led.visible = status.playing;
    meters.forEach((hand, i) => {
      hand.rotation.z = 0.92 - (reduced ? 0 : 1.84 * status.levels[i]);
    });
  };
}
export function records(k) {
  const { kit, room, box, random, mobile, round, timers, occlusion } = k;
  kit.block(6.4, -2.76, 2.4, 0.94, 0, 1.15);
  occlusion(room, 6.4, 0, -2.76, 3.7, 1.85);
  box(room, walnut, 6.4, 0.442, -2.76, 2.4, 0.88, 0.884, 0.04);
  box(room, honey, 6.4, 0.884, -2.76, 2.43, 0.072, 0.94, 0.021);
  box(room, ink, 6.4, 0.466, -2.308, 2.29, 0.697, 0.039);
  for (let i = -19; i <= 19; i++) {
    const h = 0.45 + random() * 0.194;
    box(
      room,
      [red, ink, paper, jade, honey][Math.floor(random() * 5)],
      6.4 + i * 0.058,
      0.13 + h * 0.5,
      -2.28,
      0.051,
      h,
      0.049,
    ).rotation.z = 0.08;
  }
  speaker(k, 5.485);
  speaker(k, 7.315);
  box(room, walnut, 6.42, 1.06, -3.043, 0.58, 0.32, 0.077);
  box(room, ink, 6.42, 1.61, -3.008, 0.894, 0.894, 0.05);
  const amp = amplifier(k);
  const disc = mobile(6.31, 1.087, -2.622);
  round(disc, 0x131625, 0, 0, 0, 0.323, 0.03, 0.323, 42);
  round(disc, brass, 0, 0.021, 0, 0.012, 0.021);
  round(disc, paper, 0, 0.021, 0.073, 0.021, 0.005);
  for (let i = 0; i < 5; i++) k.hoop(disc, 0x313039, 0, 0.014, 0, 0.153 + 0.035 * i, 0.0026).rotation.x = Math.PI / 2;
  const arm = mobile(6.817, 1.145, -2.84);
  round(arm, brass, 0, -0.028, 0, 0.049, 0.09);
  box(arm, paper, 0, 0, 0.242, 0.029, 0.029, 0.48);
  box(arm, brass, 0, -0.012, 0.476, 0.054, 0.047, 0.075);
  round(arm, ink, 0, -0.039, 0.476, 0.003, 0.008);
  const display = easel(room);
  let playing;
  kit.action({
    id: "record",
    kind: "vinyl",
    label: () => (playing ? `Turntable · ${playing.title}` : "Browse records & focus"),
    x: 6.4,
    y: 1.33,
    z: -2.668,
    w: 1.38,
    h: 1.37,
    d: 0.86,
  });
  timers.push(({ dt, reduced }) => {
    const status = kit.transport();
    display(status.id);
    playing = status.playing && trackFor(status.id);
    amp(status, reduced);
    k.beat = playing ? status.beat : null;
    if (!reduced) disc.rotation.y = (-status.elapsed * Math.PI) / 0.9;
    arm.rotation.y +=
      ((playing ? -0.61 - status.progress * 0.26 : 0) - arm.rotation.y) * (reduced ? 1 : Math.min(1, dt * 4));
  });
}
const cans = [
  ["Yuzu", brass],
  ["Melon", 0x68c395],
  ["Strawberry", red],
  ["Grape", 0x9276a8],
  ["Peach", 0xf0a08b],
  ["Blue Hawaii", 0x4a9fd4],
];
function can(k, g, color) {
  k.round(g, color, 0, 0, 0, 0.071, 0.222, 0.071, 12);
  for (const side of [-1, 1]) k.round(g, paper, 0, side * 0.112, 0, 0.07, 0.012, 0.07, 12);
  k.oval(g, paper, 0, 0, 0.069, 0.04, 0.044, 0.006, 12);
  k.oval(g, leaf, 0.009, 0.045, 0.072, 0.022, 0.009, 0.005).rotation.z = 0.59;
  k.oval(g, color, 0, 0, 0.074, 0.025, 0.028, 0.004);
  for (const side of [-1, 1]) k.round(g, paper, 0, side * 0.083, 0, 0.072, 0.003, 0.072, 12);
}
function flavor(k, i) {
  const { kit, room, box, mobile, timers, take } = k,
    [name, color] = cans[i],
    x = -6.875 + i * 0.23;
  for (let j = 0; j < 3; j++) can(k, part(room, x, 1.076 + j * 0.287, -2.234), color);
  box(room, ink, x, 0.831, -2.345, 0.182, 0.11, 0.028, 0.012);
  box(room, color, x, 0.831, -2.324, 0.146, 0.073, 0.029, 0.014);
  const delivery = mobile(-6.3, 0.32, -2.303);
  can(k, delivery, color);
  let dispensing = 0;
  kit.action({
    id: `vend${i}`,
    kind: "drink",
    label: `Vend ${name.toLowerCase()} soda`,
    x,
    y: 1.24,
    z: -2.29,
    w: 0.225,
    h: 1.047,
    d: 0.344,
    run() {
      if (dispensing) return;
      dispensing = 1;
      kit.sound("vend");
      take(`soda${i}`, `${name} soda`, "Ice cold. Little beads of water on the can.");
    },
  });
  timers.push(({ dt }) => {
    dispensing = Math.max(0, dispensing - dt);
    delivery.visible = dispensing > 0;
    delivery.position.y = 0.293 + 0.182 * dispensing ** 4;
    delivery.position.z = -2.057 - 0.251 * dispensing;
    delivery.rotation.z = Math.PI * 0.5 + dispensing * 0.8;
    delivery.scale.setScalar(Math.min(1, dispensing * 6));
  });
}
export function soda(k) {
  const { kit, room, box, occlusion } = k;
  kit.block(-6.3, -2.86, 1.65, 1.06, 0, 2.2);
  occlusion(room, -6.3, 0, -2.86, 2.65, 2.1);
  box(room, red, -6.3, 1.11, -2.87, 1.65, 2.22, 1.049, 0.09);
  box(room, ink, -6.3, 1.325, -2.349, 1.44, 1.045, 0.037, 0.018);
  box(room, k.glow, -6.3, 1.368, -2.33, 1.392, 0.885, 0.013);
  for (const y of [0.939, 1.224, 1.512]) box(room, paper, -6.3, y, -2.258, 1.378, 0.036, 0.202);
  for (const x of [-7.036, -5.564]) box(room, red, x, 1.367, -2.242, 0.091, 0.953, 0.219, 0.016);
  box(room, red, -6.3, 1.822, -2.242, 1.55, 0.086, 0.219, 0.016);
  box(room, ink, -6.3, 0.344, -2.342, 0.98, 0.344, 0.08, 0.039);
  box(room, 0x425057, -6.3, 0.426, -2.295, 0.86, 0.102, 0.021);
  for (let i = 0; i < cans.length; i++) flavor(k, i);
}
