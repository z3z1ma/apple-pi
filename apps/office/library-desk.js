import * as T from "./graphics.js";
import { workshop, canvas, oak, honey, walnut, jade, brass, ink, paper } from "./library-craft.js";
import { volume } from "./library-book.js";

// Grain runs the length of each plank. Keep the tabletop under the same sun
// and rain as the chairs, with a narrow bead of brass let into its edge.
export function top(f) {
  const { ctx: c, texture } = canvas(2048, 680);
  for (let i = 0; i < 8; i++) {
    c.fillStyle = ["#dd995e", "#e3a466", "#eeb374", "#e6a96d"][i % 4];
    c.fillRect(0, i * 85, 2048, 85);
    c.fillStyle = "#85411a66";
    c.fillRect(0, i * 85, 2048, 1);
    for (let j = 1; j < 23; j++) {
      c.beginPath();
      const wave = Math.sin((j / 23) * Math.PI);
      for (let x = 0; x <= 2048; x += 12) {
        const phase = x / 145 + i * 23;
        const y = j * 3.7 + wave * (Math.sin(phase * 0.62) * 7 + Math.sin(phase * 2.1 + j * 0.2) * 2);
        c.lineTo(x, y + 85 * i);
      }
      c.strokeStyle = j % 3 ? "#80422521" : "#ffe8b639";
      c.lineWidth = 0.8 + (j % 4) * 0.38;
      c.stroke();
    }
  }
  for (const offset of [15, 21]) {
    c.strokeStyle = offset === 15 ? "#86462a" : "#ffdd99";
    c.lineWidth = 3;
    c.strokeRect(offset, offset, 2048 - offset * 2, 680 - offset * 2);
  }
  f.soft(walnut, 0, 0.697, 0, 4.915, 0.085, 1.63);
  f.box(brass, 0, 0.716, 0, 4.903, 0.009, 1.625);
  f.box(oak, 0, 0.747, 0, 4.92, 0.062, 1.63);
  const surface = new T.Mesh(new T.PlaneGeometry(4.92, 1.63), new T.MeshLambertMaterial({ map: texture }));
  surface.receiveShadow = true;
  f.place(surface, 0, 0.78, 0, -Math.PI / 2);
}
function footing(f) {
  f.shade(0, 0.001, 0, 0.415, 0.4);
  for (const [y, width, height, color] of [
    [0.009, 0.189, 0.018, ink],
    [0.021, 0.185, 0.01, brass],
    [0.03, 0.158, 0.011, walnut],
    [0.039, 0.134, 0.012, brass],
    [0.05, 0.096, 0.014, ink],
    [0.063, 0.054, 0.013, brass],
    [0.157, 0.022, 0.182, brass],
    [0.188, 0.031, 0.081, walnut],
    [0.227, 0.037, 0.009, brass],
    [0.25, 0.05, 0.027, brass],
  ])
    f.drum(color, 0, y, 0, width, height, width);
  f.soft(brass, 0, 0.259, 0, 0.343, 0.014, 0.02);
  for (const x of [-0.164, 0.164]) {
    f.drum(brass, x, 0.317, 0, 0.016, 0.124, 0.016);
    f.oval(brass, x, 0.26, 0, 0.026, 0.024, 0.026);
    f.drum(ink, x, 0.377, 0, 0.039, 0.029, 0.039, 0, 0, Math.PI / 2);
    f.oval(brass, x * 1.09, 0.377, 0, 0.018, 0.025, 0.025);
  }
}
function glass(f) {
  const { ctx: c, material } = canvas(256, 64);
  const g = c.createLinearGradient(0, 0, 256, 0);
  for (const [x, color] of [
    [0, "#8af3ac"],
    [0.07, "#24b78b"],
    [0.29, "#006854"],
    [0.34, "#7ac7a4"],
    [0.37, "#27957c"],
    [0.53, "#07584d"],
    [0.81, "#138572"],
    [1, "#53e7a7"],
  ])
    g.addColorStop(x, color);
  c.fillStyle = g;
  c.fillRect(0, 0, 256, 64);
  // The banker's shade catches three tall windows, broken by their mullions.
  c.fillStyle = "#e2ffe345";
  for (const y of [8, 17, 26]) {
    c.beginPath();
    c.roundRect(68, y, 17, 7, 1.5);
    c.fill();
  }
  f.place(
    new T.Mesh(new T.CylinderGeometry(0.081, 0.081, 0.301, 28, 1, false, 0, Math.PI), material),
    0,
    0.377,
    0,
    0,
    0,
    Math.PI / 2,
  );
  const lamp = new T.Mesh(new T.BoxGeometry(0.298, 0.012, 0.156), new T.MeshBasicMaterial());
  f.place(lamp, 0, 0.374, 0);
  for (const side of [-1, 1]) {
    f.box(brass, 0, 0.377, 0.081 * side, 0.302, 0.005, 0.005);
    f.box(jade, 0, 0.384, 0.078 * side, 0.302, 0.01, 0.006);
  }
  return (lit) => {
    material.color.set(lit ? 0xffffff : 0x607974);
    lamp.material.color.set(lit ? 0xffefae : 0x40574b);
  };
}
function pull(f) {
  const group = f.place(new T.Group(), 0.127, 0.368, 0.058);
  const { frame, finish } = workshop({ group });
  const chain = frame();
  chain.drum(walnut, 0, -0.095, 0, 0.003, 0.19, 0.003);
  for (let i = 0; i < 18; i++) chain.oval(brass, 0, -i * 0.01, 0, 0.007, 0.007, 0.007);
  chain.oval(brass, 0, -0.184, 0, 0.015, 0.02, 0.015);
  chain.oval(walnut, 0, -0.203, 0, 0.019, 0.033, 0.019);
  chain.oval(brass, 0, -0.218, 0, 0.015, 0.008, 0.015);
  finish();
  let t = 1;
  return {
    start() {
      t = 0;
    },
    tick({ dt, reduced }) {
      if (t === 1) return;
      t = reduced ? 1 : Math.min(t + dt * 1.45, 1);
      group.rotation.z = 0.22 * Math.sin(17 * t) * (1 - t) ** 2;
      group.scale.y = 1 + 0.11 * Math.sin(Math.PI * Math.min(1, t * 5));
    },
  };
}
function glow(f) {
  const { ctx: c, material } = canvas(128, 128);
  const g = c.createRadialGradient(64, 64, 1, 64, 64, 64);
  g.addColorStop(0, "#ffd97c85");
  g.addColorStop(0.43, "#ffc55c40");
  g.addColorStop(1, "#ffbf6200");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  material.transparent = true;
  material.depthWrite = false;
  return f.place(new T.Mesh(new T.PlaneGeometry(0.93, 0.76), material), 0.045, 0.002, 0.06, -Math.PI / 2);
}
export function banker(kit, f, id, book) {
  footing(f);
  const spill = glow(f),
    shade = glass(f),
    chain = pull(f);
  let aim = 0.35;
  function set(lit) {
    shade(lit);
    book?.light(lit, aim);
    spill.visible = lit;
  }
  function toggle() {
    kit.sound("light");
    chain.start();
    set(!spill.visible);
    return spill.visible;
  }
  set(true);
  f.action(
    id,
    () => (spill.visible ? "Pull chain · light off" : "Pull chain · light on"),
    "light",
    0,
    0.229,
    0,
    0.366,
    0.474,
    0.201,
    { run: toggle },
  );
  return {
    lamp: {
      get lit() {
        return spill.visible;
      },
      toggle,
      get aim() {
        return aim;
      },
      set aim(value) {
        const next = Number.isFinite(value) ? T.MathUtils.clamp(value, 0, 1) : 0.35;
        if (aim === next) return;
        aim = next;
        const p = f.pos(0.045 + (aim - 0.35) * 0.48, 0.002, 0.06);
        spill.position.set(p.x, p.y, p.z);
        book?.light(spill.visible, aim);
      },
    },
    tick: (state) => chain.tick(state),
  };
}
function blotter(f) {
  const { ctx: c, texture } = canvas(1280, 704);
  c.fillStyle = "#224e4e";
  c.fillRect(0, 0, 1280, 704);
  for (let i = 0; i < 36000; i++) {
    c.fillStyle = i % 2 ? "#13373745" : "#c2cfab23";
    c.fillRect(f.random() * 1280, f.random() * 704, 1.9, 1.3);
  }
  c.strokeStyle = "#ddae67";
  for (const inset of [10, 24, 29]) {
    c.setLineDash(inset === 10 ? [6, 5] : []);
    c.lineWidth = inset === 24 ? 2.5 : 1.4;
    c.beginPath();
    c.roundRect(inset, inset, 1280 - inset * 2, 704 - inset * 2, 21);
    c.stroke();
  }
  // Contact at the binding and the lip of the pencil; sub-centimetre details
  // vanish from the sun's room-sized shadow map.
  c.fillStyle = "#0b1c1b";
  c.shadowColor = "#0b1918";
  c.shadowBlur = 22;
  c.shadowOffsetX = 7;
  c.shadowOffsetY = 12;
  c.fillRect(368, 193, 544, 348);
  c.save();
  c.translate(960, 474);
  c.rotate(-0.113);
  c.shadowBlur = 6;
  c.shadowOffsetX = 4;
  c.shadowOffsetY = 4;
  c.fillRect(-5, -124, 10, 235);
  c.restore();
  f.box(ink, 0, 0.005, -0.015, 1.28, 0.009, 0.704);
  const mat = new T.Mesh(new T.PlaneGeometry(1.28, 0.704), new T.MeshLambertMaterial({ map: texture }));
  mat.receiveShadow = true;
  f.place(mat, 0, 0.01, -0.015, -Math.PI / 2);
}
function pencil(f) {
  f.shade(0.004, 0.001, 0.002, 0.038, 0.326);
  f.drum(0xffbb35, 0, 0.008, 0, 0.016, 0.194, 0.016, Math.PI / 2);
  f.box(0x9d5022, 0.005, 0.013, 0, 0.003, 0.003, 0.18);
  f.box(0xffdf6a, -0.004, 0.015, 0, 0.003, 0.002, 0.18);
  f.drum(0xd3c9a9, 0, 0.008, -0.102, 0.017, 0.017, 0.017, Math.PI / 2);
  for (const z of [-0.106, -0.099]) f.drum(walnut, 0, 0.008, z, 0.018, 0.002, 0.018, Math.PI / 2);
  f.drum(0xf07868, 0, 0.008, -0.117, 0.016, 0.015, 0.016, Math.PI / 2);
  f.place(
    new T.Mesh(new T.ConeGeometry(0.008, 0.027, 6), new T.MeshLambertMaterial({ color: honey })),
    0,
    0.008,
    0.11,
    Math.PI / 2,
  );
  f.oval(ink, 0, 0.008, 0.122, 0.004, 0.004, 0.011);
}
function spectacles(f) {
  f.box(brass, 0, 0.028, 0, 0.034, 0.004, 0.004);
  for (const a of [-1, 1]) {
    const rim = new T.Mesh(new T.TorusGeometry(0.026, 0.0025, 6, 24), new T.MeshLambertMaterial({ color: ink }));
    f.place(rim, 0.04 * a, 0.028, 0, Math.PI / 2);
    f.box(brass, 0, 0.024, 0.012 * a, 0.135, 0.003, 0.003, 0, 0.22 * a);
  }
}
function casework(f) {
  f.shade(0, 0.001, 0.022, 0.389, 0.415);
  f.box(walnut, 0, 0.008, 0, 0.245, 0.014, 0.244);
  f.box(walnut, 0, 0.063, -0.112, 0.23, 0.11, 0.015);
  for (const side of [-1, 1]) f.box(oak, 0.109 * side, 0.066, 0, 0.017, 0.108, 0.23);
  f.box(brass, 0, 0.117, 0, 0.236, 0.005, 0.231);
  f.soft(walnut, 0, 0.128, 0, 0.253, 0.019, 0.248);
  f.box(oak, 0, 0.139, 0, 0.224, 0.004, 0.216);
  f.box(walnut, 0, 0.142, 0, 0.212, 0.003, 0.205);
  f.box(brass, 0, 0.145, 0, 0.036, 0.002, 0.036, 0, Math.PI / 4);
  f.box(walnut, 0, 0.147, 0, 0.026, 0.002, 0.026, 0, Math.PI / 4);
}
function tray(f) {
  f.box(walnut, 0, 0.022, 0, 0.198, 0.012, 0.221);
  f.box(jade, 0, 0.03, 0, 0.183, 0.006, 0.214);
  for (const x of [-0.095, 0.095]) f.box(honey, x, 0.048, 0, 0.009, 0.055, 0.208);
  f.box(0x8f4b2e, 0, 0.065, 0.113, 0.201, 0.098, 0.017);
  f.box(oak, 0, 0.065, 0.123, 0.185, 0.081, 0.006);
  f.box(walnut, 0, 0.065, 0.127, 0.128, 0.062, 0.004);
  f.box(brass, 0, 0.065, 0.131, 0.116, 0.056, 0.006);
  f.box(paper, 0, 0.075, 0.135, 0.095, 0.022, 0.002);
  f.box(ink, 0, 0.075, 0.137, 0.048, 0.002, 0.001);
  for (const side of [-1, 1]) {
    f.drum(ink, 0.014 * side, 0.075, 0.138, 0.016, 0.002, 0.016, Math.PI / 2);
    f.drum(paper, 0.014 * side, 0.075, 0.139, 0.011, 0.002, 0.011, Math.PI / 2);
  }
  for (const x of [-0.034, 0.034]) f.box(brass, x, 0.049, 0.146, 0.009, 0.009, 0.026);
  f.soft(brass, 0, 0.049, 0.159, 0.081, 0.012, 0.014);
  for (let i = 0; i < 6; i++)
    f.box(i % 2 ? paper : honey, 0, 0.034 + i * 0.003, 0.015, 0.152, 0.003, 0.119, 0, i * 0.027);
  spectacles(f.child(0, 0.029, 0.02, -0.146));
}
function drawer(kit, f) {
  casework(f);
  const slide = new T.Group();
  f.place(new T.Group(), 0, 0, 0).add(slide);
  const { frame, finish } = workshop({ group: slide });
  tray(frame());
  finish();
  let open = false;
  const hit = f.action(
    "spectacles",
    () => (open ? "Close the drawer" : "Open the drawer"),
    "drawer",
    0,
    0.075,
    0.02,
    0.257,
    0.152,
    0.29,
    {
      run() {
        open = !open;
        kit.sound("drawer");
        if (open) return "Folding spectacles on a stack of library slips.";
      },
    },
  );
  return ({ dt, reduced }) => {
    const target = open ? 0.172 : 0;
    if (slide.position.z === target) return;
    const z = reduced ? target : T.MathUtils.damp(slide.position.z, target, 17, dt);
    slide.position.z = Math.abs(z - target) < 0.0003 ? target : z;
    // Keep the whole drawer pickable as it extends beyond the cabinet.
    hit.center.x = hit.x + (Math.sin(hit.yaw) * slide.position.z) / 2;
    hit.center.z = hit.z + (Math.cos(hit.yaw) * slide.position.z) / 2;
    hit.d = 0.29 + slide.position.z;
  };
}
export function readingDesk(kit, desk, print) {
  blotter(desk);
  const f = desk.child(0, 0.01, 0);
  const book = volume(f, print);
  const light = banker(kit, f.child(-0.427, 0, -0.18, 0.2), "study-light", book);
  const slide = drawer(kit, f.child(0.452, 0, -0.176, -0.065));
  pencil(f.child(0.32, 0, 0.107, 0.113));
  f.action("reading", "Open the research table", "study", 0, 0.03, 0, 0.7, 0.087, 0.472, {
    point: { index: -2, width: 1.2, height: 0.69 },
    lamp: light.lamp,
    page: book.page,
  });
  return (state) => {
    slide(state);
    light.tick(state);
    book.update();
  };
}
