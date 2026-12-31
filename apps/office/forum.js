import * as T from "./graphics.js";
import { landscape, panel, weave } from "./forum-art.js";
import { craft, part, planter, cup, ink, dark, wood, oak, brass, jade, linen, red } from "./forum-craft.js";
import { roundtablePad } from "./roundtable-fixture.js";
import { register } from "./forum-register.js";
import { lobby } from "./forum-lobby.js";

const sides = [-1, 1];
function armchair(k, x, z, yaw, id, cloth = jade) {
  const { box, rod, slab, drum, shape } = k,
    g = part(k.root, x, 0, z, yaw);
  k.shadow(g, 0, Math.abs(x) < 3 ? 0.012 : 0, 0, 1.12, 1.16);
  k.block(x, z, 0.6, 0.61, yaw, 0.94);
  k.seat(id, x, 0.47, z, yaw);
  for (const s of sides) {
    for (const t of sides) {
      rod(g, dark, [0.256 * s, 0.016, 0.25 * t], [0.21 * s, 0.428, 0.19 * t], 0.029);
      drum(g, brass, 0.256 * s, 0.036, 0.25 * t, 0.032, 0.047);
    }
    box(g, wood, 0.274 * s, 0.544, 0, 0.04, 0.246, 0.051, 0.011);
    box(g, oak, 0.274 * s, 0.666, 0.006, 0.062, 0.037, 0.405, 0.016);
  }
  slab(g, dark, 0, 0.37, 0, 0.55, 0.046, 0.544, 0.14);
  box(g, cloth, 0, 0.427, 0, 0.549, 0.092, 0.536, 0.044);
  // A bentwood shell wraps around the cushion; the reveal at the base
  // lets the seat read even when approached from the back.
  const arc = new T.Shape();
  arc.absarc(0, 0, 0.325, 0.44, Math.PI - 0.44, false);
  arc.absarc(0, 0, 0.293, Math.PI - 0.44, 0.44, true);
  const back = new T.ExtrudeGeometry(arc, { depth: 0.36, bevelEnabled: false, curveSegments: 8 });
  back.rotateX(Math.PI / 2);
  shape(g, wood, 0, 0.917, -0.054, back);
  const cushion = new T.Shape();
  cushion.absarc(0, 0, 0.297, 0.566, Math.PI - 0.566, false);
  cushion.absarc(0, 0, 0.229, Math.PI - 0.566, 0.566, true);
  const fabric = new T.ExtrudeGeometry(cushion, {
    depth: 0.284,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.011,
    bevelThickness: 0.012,
    curveSegments: 8,
  });
  fabric.rotateX(Math.PI / 2);
  shape(g, cloth, 0, 0.874, -0.054, fabric);
  for (const s of sides) rod(g, wood, [0.185 * s, 0.36, 0.198], [0.185 * s, 0.64, 0.19], 0.025);
  for (const s of sides) drum(g, brass, 0.146 * s, 0.714, 0.237, 0.013, 0.026).rotation.x = Math.PI / 2;
}
function pad(k, g) {
  const { box, drum } = k;
  k.shadow(g, 0, 0, 0, 0.496, 0.595);
  box(g, jade, 0, 0.014, 0, 0.264, 0.028, 0.349, 0.008);
  box(g, linen, 0, 0.025, 0, 0.257, 0.017, 0.339);
  box(g, jade, 0, 0.037, 0, 0.264, 0.006, 0.349);
  box(g, brass, 0.084, 0.041, 0, 0.009, 0.002, 0.349);
  box(g, linen, -0.023, 0.041, -0.064, 0.122, 0.002, 0.046);
  drum(g, ink, 0.157, 0.012, 0, 0.008, 0.181).rotation.x = Math.PI / 2;
  drum(g, brass, 0.157, 0.012, -0.038, 0.009, 0.016).rotation.x = Math.PI / 2;
}
function conference(k) {
  const { root, slab, drum, box } = k;
  const g = part(root, 0, 0, -3.6);
  panel(g, 0, 0.012, 0, 8.44, 4.75, weave, k.random, 1024, 512).rotation.x = -Math.PI / 2;
  k.shadow(g, 0, 0.012, 0, 7.72, 3.12);
  slab(g, dark, 0, 0.67, 0, 5.71, 0.074, 1.61, 0.61);
  slab(g, brass, 0, 0.703, 0, 5.76, 0.008, 1.66, 0.64);
  slab(g, oak, 0, 0.733, 0, 5.8, 0.054, 1.7, 0.66);
  k.block(0, -3.6, 5.66, 1.64, 0, 0.76);
  for (let i = 0; i < 104; i++) {
    const x = k.random() * 4 - 2;
    box(
      g,
      i % 2 ? 0xcf965e : 0xdba373,
      x,
      0.7601,
      k.random() * 1.62 - 0.81,
      0.11 + k.random() * 0.82,
      0.0002,
      0.002 + k.random() * 0.004,
    );
  }
  for (const s of sides) {
    const x = 1.7 * s;
    drum(g, ink, x, 0.058, 0, 0.407, 0.084, 0.44, 32);
    drum(g, dark, x, 0.36, 0, 0.364, 0.56, 0.37, 32);
    for (let i = 0; i < 30; i++)
      drum(
        g,
        wood,
        x + Math.sin((i * Math.PI) / 15) * 0.36,
        0.363,
        Math.cos((i * Math.PI) / 15) * 0.36,
        0.036,
        0.543,
        0.036,
        8,
      );
    if (s < 0) register(k);
    else roundtablePad(k);
    cup(k, g, s * 2.47, 0.76, s < 0 ? 0.31 : -0.44, linen);
    for (let i = 0; i < 4; i++)
      armchair(k, (i - 1.5) * 1.25, -3.6 + s * 1.22, (s === 1 ? 0 : Math.PI) + (i - 1.5) * 0.045, `council${s}:${i}`);
  }
}
function canopy(k) {
  const { root, slab, drum, glow } = k,
    g = part(root, 0, 0, -3.6);
  for (const x of [-2.4, 0, 2.4]) for (const s of sides) drum(g, ink, x, 4, s * 0.72, 0.015, 0.886);
  slab(g, dark, 0, 3.71, 0, 7.8, 0.17, 2.85, 1.29);
  slab(g, wood, 0, 3.608, 0, 7.7, 0.04, 2.74, 1.26);
  slab(g, glow, 0, 3.57, 0, 7.62, 0.055, 2.66, 1.22);
  slab(g, ink, 0, 3.53, 0, 7.46, 0.077, 2.5, 1.18);
  for (let i = -23; i <= 23; i++) {
    const x = i * 0.15,
      t = Math.max(Math.abs(x) - 2.4, 0);
    k.box(g, oak, x, 3.457, 0, 0.068, 0.09, 2 * Math.sqrt(1.36 - t * t));
  }
  for (let i = -2; i <= 2; i++) {
    const x = i * 1.14,
      h = 2.62 + Math.abs(i) * 0.157;
    drum(g, ink, x, (h + 3.48) / 2, 0, 0.012, 3.48 - h);
    drum(g, brass, x, h + 0.104, 0, 0.058, 0.165);
    drum(g, jade, x, h, 0, 0.103, 0.138, 0.287, 32);
    drum(g, glow, x, h - 0.08, 0, 0.266, 0.043, 0.26, 32);
  }
}
function divider(k, s) {
  const { root, box, glass, shape } = k,
    g = part(root, s * 3.22, 0, -1.015);
  k.block(3.22 * s, -1.015, 3.46, 0.121, 0, 3.39);
  shape(g, glass, 0, 1.72, 0, new T.PlaneGeometry(3.4, 3.36));
  for (const x of [-1.7, 0, 1.7]) box(g, ink, x, 1.747, 0, 0.054, 3.494, 0.096);
  for (const y of [0.049, 3.423]) box(g, dark, 0, y, 0, 3.4, 0.098, 0.126);
  for (const y of [0.92, 0.96]) box(g, brass, 0, y, 0, 3.4, 0.008, 0.014);
  for (let i = 0; i < 11; i++) box(g, wood, (1.63 - i * 0.104) * s, 1.704, 0, 0.038, 3.368, 0.164);
  for (let i = 0; i < 19; i++)
    box(g, linen, (i * 0.109 - 1.59) * s, 1.085, 0, 0.024, 0.024, 0.012).rotation.z = Math.PI / 4;
  k.box(g, ink, 0, 3.9, 0, 0.04, 0.93, 0.04);
}
function dais(k) {
  const { root, box } = k;
  box(root, dark, 0, 1.74, -6.758, 9.96, 3.27, 0.168);
  k.block(0, -6.757, 10, 0.232, 0, 3.37);
  panel(root, 0, 1.74, -6.67, 9.85, 3.16, landscape, k.random, 2048, 640);
  for (let i = -4; i <= 4; i++) box(root, brass, i * 1.07, 1.74, -6.66, 0.018, 3.176, 0.018);
  box(root, ink, 0, 1.855, -6.548, 3.703, 2.135, 0.172, 0.044);
  k.display({
    id: "meeting",
    kind: "meeting",
    label: "Meeting materials",
    x: 0,
    y: 1.855,
    z: -6.454,
    w: 3.6,
    h: 2.025,
  });
  for (const s of sides) {
    planter(k, root, s * 4.29, 0, -5.91, 1.06);
    k.block(s * 4.29, -5.91, 0.72, 0.72);
    divider(k, s);
  }
  box(root, wood, 0, 3.43, -1.015, 3.09, 0.146, 0.127);
  box(root, k.glow, 0, 3.362, -1.015, 2.95, 0.027, 0.048);
}
function alcove(k, s, kind, label) {
  const { root, box } = k,
    x = s * 6.91,
    g = part(root, x, 0, -6.28);
  k.block(x, -6.28, 3.28, 0.707, 0, 3.16);
  box(g, wood, 0, 1.596, -0.172, 3.27, 3.192, 0.24);
  for (let i = -13; i <= 13; i++) box(g, oak, 0.12 * i, 1.6, -0.021, 0.053, 3.2, 0.078);
  box(g, ink, 0, 1.774, 0.113, 2.96, 1.72, 0.145, 0.045);
  k.display({ id: kind, kind, label, x, y: 1.774, z: -6.085, w: 2.84, h: 1.5975 });
  box(g, dark, 0, 0.378, 0.117, 3.24, 0.637, 0.484, 0.028);
  box(g, oak, 0, 0.713, 0.119, 3.29, 0.049, 0.537, 0.018);
  for (let i = -2; i <= 2; i++) {
    box(g, i % 2 ? wood : 0xb47047, i * 0.635, 0.394, 0.363, 0.625, 0.578, 0.033);
    box(g, brass, i * 0.635, 0.592, 0.404, 0.142, 0.015, 0.039);
  }
  planter(k, g, 1.249, 0.74, 0.115, 0.334);
  for (let i = 0; i < 3; i++)
    box(g, [jade, linen, red][i], -0.97, 0.768 + i * 0.055, 0.135, 0.349, 0.054, 0.295).rotation.y = i * 0.127;
  for (let i = -1; i <= 1; i++) {
    const seatX = x + i * 0.925;
    armchair(k, seatX, -2.593, i * 0.183, `${kind}${i}`, s < 0 ? 0x964939 : 0x435c72);
  }
  k.shadow(g, 0, 0, 2.864, 4.46, 1.79);
  k.slab(g, wood, 0, 0.703, 2.864, 3.12, 0.065, 0.716, 0.31);
  for (const i of sides) k.drum(g, ink, i * 0.886, 0.351, 2.864, 0.136, 0.679, 0.271);
  pad(k, part(g, -0.852, 0.736, 2.864, 0.1));
  cup(k, g, 0.714, 0.736, 2.834, red);
  k.action({ id: `${kind}-book`, kind, label, x: x - 0.852, y: 0.769, z: -3.416, w: 0.414, h: 0.092, d: 0.423 });
  k.block(x, -3.416, 3.04, 0.697, 0, 0.736);
}
export function forum(kit) {
  const k = craft(kit);
  conference(k);
  canopy(k);
  dais(k);
  alcove(k, -1, "decisions", "Review decisions");
  alcove(k, 1, "board", "Project board");
  const tick = lobby(k);
  k.finish();
  return tick;
}
