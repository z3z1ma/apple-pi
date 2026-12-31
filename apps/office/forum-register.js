import { panel } from "./forum-art.js";
import { part, dark, wood, brass, linen, red } from "./forum-craft.js";

const indigo = 0x243451;
function cover(c) {
  c.fillStyle = "#253956";
  c.fillRect(0, 0, 480, 560);
  const gold = "#ffd18d";
  c.strokeStyle = gold;
  c.lineWidth = 4;
  c.strokeRect(12, 12, 456, 536);
  c.lineWidth = 1;
  c.strokeRect(21, 21, 438, 518);
  c.fillStyle = gold;
  c.beginPath();
  c.arc(164, 143, 65, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = "#253956";
  c.lineWidth = 6;
  const mountains = new Path2D(
    "M56 253 170 150 217 196 302 113 427 248 M95 265 171 202 227 246 303 169 384 264 M220 286 298 221 352 279 M300 75 Q330 63 347 83 Q360 48 408 43",
  );
  c.fill(mountains);
  c.stroke(mountains);
  c.fillStyle = "#fff3d7";
  c.textAlign = "center";
  c.font = "bold 69px Georgia,serif";
  c.fillText("Decisions", 240, 383);
  c.fillStyle = gold;
  c.font = "bold 30px system-ui";
  c.fillText("F  O  R  U  M", 240, 466);
}

// Leave the centre of the table clear for the six shared papers. The
// lectern and its hit box both rise above the table's collection target.
export function register(k) {
  const x = -2.27,
    z = -3.82,
    yaw = -0.28;
  const g = part(k.root, x, 0.76, z, yaw);
  k.shadow(g, 0, 0, 0, 0.78, 0.83);
  k.slab(g, dark, 0, 0.022, 0, 0.626, 0.044, 0.487, 0.06);
  k.slab(g, brass, 0, 0.046, 0, 0.607, 0.008, 0.465, 0.053);
  k.slab(g, wood, 0, 0.063, 0, 0.615, 0.03, 0.477, 0.057);
  for (const side of [-1, 1]) k.rod(g, brass, [0.19 * side, 0.074, -0.176], [0.19 * side, 0.45, -0.076], 0.014);
  const book = part(g, 0, 0.371, 0);
  book.rotation.x = -0.44;
  k.box(book, dark, 0, 0, -0.039, 0.604, 0.65, 0.031, 0.008);
  k.box(book, wood, 0, -0.315, 0.029, 0.642, 0.045, 0.16, 0.009);
  k.box(book, indigo, 0, 0, -0.017, 0.538, 0.603, 0.015, 0.006);
  k.box(book, linen, 0, 0, 0.027, 0.526, 0.586, 0.076);
  k.box(book, indigo, 0, 0, 0.071, 0.539, 0.606, 0.018, 0.006);
  k.box(book, indigo, -0.258, 0, 0.029, 0.035, 0.605, 0.103, 0.012);
  for (let i = -2; i <= 2; i++) k.box(book, brass, -0.256, 0.128 * i, 0.029, 0.046, 0.012, 0.108, 0.004);
  k.box(book, red, 0.175, -0.305, 0.036, 0.046, 0.105, 0.008);
  panel(book, 0.022, 0, 0.081, 0.487, 0.574, cover, null, 480, 560);
  k.action({
    id: "register",
    kind: "deliberation",
    label: "Decision table",
    x,
    y: 1.15,
    z,
    yaw,
    w: 0.64,
    h: 0.638,
    d: 0.448,
  });
}
