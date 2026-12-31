import * as T from "./graphics.js";
import { paint, materials, place, mesh, box, pane, beam } from "./architecture-kit.js";

const iron = 0x243b3c,
  copper = 0x317b78,
  patina = 0x66a69a,
  brick = 0xb95738,
  ashlar = 0xecc18a,
  ivory = 0xffe4b5,
  gold = 0xf6bb60,
  cherry = 0x723b27,
  cedar = 0xb96939;
const sides = [-1, 1],
  pi = Math.PI;

// Wrap ruled strips around the vault axis. The same section describes
// the roof, soffit, projecting ribs and gilt borders. Only skin exposed
// surfaces: solid extrusions would bury most of the geometry in the roof.
function strip(g, color, a, b, from = 0, to = pi) {
  const count = Math.round((24 * (to - from)) / pi);
  const surface = new T.PlaneGeometry(1, 1, count, 1);
  const { position } = surface.attributes;
  for (let i = 0; i <= count; i++) {
    const angle = from + ((to - from) * i) / count;
    position.setXYZ(i, ...polar(a[0], angle, a[1]));
    position.setXYZ(i + count + 1, ...polar(b[0], angle, b[1]));
  }
  surface.computeVertexNormals();
  mesh(g, surface, color, 0, 0, 0);
}
function arch(g, color, r, width, z, depth) {
  const front = z + depth / 2,
    back = z - depth / 2;
  strip(g, color, [r, front], [r - width, front]);
  strip(g, color, [r - width, front], [r - width, back]);
  strip(g, color, [r - width, back], [r, back]);
}
function gild(g, r, w, z) {
  strip(g, gold, [r, z], [r - w, z]);
}
function polar(r, a, z) {
  return [r * Math.cos(a), r * Math.sin(a), z];
}
function radial(g, color, lower, upper, a, z, size) {
  beam(g, color, polar(lower, a, z), polar(upper, a, z), size);
}

// Gold leaf and opal glass, leaded like the leaves of an open book. The
// fanlight is backlit from both sides; there is no second, mirrored label.
function dawn(c) {
  c.translate(768, 768);
  const shade = c.createRadialGradient(0, 0, 80, 0, 0, 768);
  for (const [stop, tone] of [
    [0, "#fffac0"],
    [0.32, "#ffc16d"],
    [0.55, "#f08050"],
    [0.8, "#437d80"],
    [1, "#163e52"],
  ])
    shade.addColorStop(stop, tone);
  c.fillStyle = shade;
  c.fillRect(-768, -768, 1536, 768);
  c.lineJoin = "round";
  c.lineWidth = 6;
  c.strokeStyle = "#51322a";
  for (let i = 0; i < 28; i++) {
    c.save();
    c.rotate((-(i + 0.5) * pi) / 28);
    c.beginPath();
    c.moveTo(202, -11);
    c.lineTo(581, -28);
    c.lineTo(673, 0);
    c.lineTo(581, 28);
    c.lineTo(202, 11);
    c.closePath();
    c.fillStyle = i % 2 ? "#ffcc5ac0" : "#fff3bccc";
    c.fill();
    c.stroke();
    c.beginPath();
    c.arc(702, 0, 14, 0, 2 * pi);
    c.fillStyle = "#f8ce71";
    c.fill();
    c.stroke();
    c.restore();
  }
  c.beginPath();
  c.arc(0, 0, 228, pi, 2 * pi);
  c.fillStyle = "#fff5bb";
  c.fill();
  c.stroke();
  c.beginPath();
  c.arc(0, 0, 205, pi, 2 * pi);
  c.strokeStyle = "#e8a03d";
  c.stroke();
  for (const side of sides) {
    c.save();
    c.scale(side, 1);
    c.strokeStyle = "#423633";
    for (let i = 0; i < 5; i++) {
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(145, -110 + i * 23, 424, -90 + i * 19, 563 + i * 42, -360 + i * 57);
      c.lineTo(774, 0);
      c.closePath();
      c.fillStyle = ["#fff5be", "#f4b055", "#80c1ad", "#358589", "#214b62"][i];
      c.fill();
      c.stroke();
    }
    c.restore();
  }
  for (let i = 0; i < 48000; i++) {
    c.fillStyle = i % 2 ? "#fffce232" : "#53293419";
    c.fillRect(Math.random() * 1536 - 768, -Math.random() * 768, 2, 2);
  }
}
function fan(g, r, art) {
  const disk = new T.CircleGeometry(r - 0.31, 48, 0, pi);
  if (art) {
    const uv = disk.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 2 * uv.getY(i) - 1);
  }
  mesh(g, disk, art ?? materials().glass, 0, 0, 0);
  arch(g, brick, r, 0.32, 0, 0.43);
  arch(g, ivory, r + 0.016, 0.088, 0.23, 0.11);
  arch(g, iron, r - 0.27, 0.13, 0.02, 0.48);
  gild(g, r - 0.32, 0.036, 0.27);
  const n = art ? 14 : 8;
  for (let i = 1; i < n; i++) {
    const angle = (pi * i) / n;
    radial(g, ashlar, r - 0.27, r - 0.04, angle, 0.232, i === n / 2 ? 0.16 : 0.037);
    radial(g, iron, (r - 0.31) * (art ? 0.3 : 0.4), r - 0.34, angle, 0.012, 0.046);
  }
  arch(g, iron, (r - 0.31) * (art ? 0.3 : 0.4) + 0.045, 0.062, 0.024, 0.09);
  if (!art) gild(g, (r - 0.31) * 0.79, 0.034, 0.075);
  box(g, iron, 0, -0.016, 0, r * 2, 0.21, 0.43);
  box(g, ashlar, 0, -0.14, 0, r * 2, 0.119, 0.5);
  box(g, gold, 0, 0.089, 0.216, r * 2, 0.053, 0.045);
}
function rib(g, r, z) {
  arch(g, cherry, r - 0.1, 0.19, z, 0.23);
  strip(g, cedar, [r - 0.3, z + 0.147], [r - 0.3, z - 0.147]);
  strip(g, gold, [r - 0.308, z + 0.05], [r - 0.308, z - 0.05]);
}
function barrel(g, r, main) {
  const cut = main ? (pi * 3) / 8 : pi / 2;
  for (const side of sides) {
    const a = side === 1 ? 0 : pi - cut;
    strip(g, copper, [r, -7.44], [r, 7.44], a, a + cut);
    strip(g, main ? 0xc47c48 : 0xe5ad72, [r - 0.139, 7.43], [r - 0.139, -7.43], a, a + cut);
    for (let i = 0; i <= 6; i++) {
      const angle = a + (i * cut) / 6;
      box(g, patina, ...polar(r, angle, 0), 0.071, 0.046, 14.88).rotation.z = angle;
      box(g, cherry, ...polar(r - 0.15, angle, 0), 0.049, 0.068, 14.24).rotation.z = angle;
    }
  }
  if (main) skylight(g, r, cut);
  for (let j = -3; j <= 3; j++) {
    const z = j * 2.32;
    strip(g, patina, [r + 0.017, z - 0.037], [r + 0.017, z + 0.037]);
    if (Math.abs(j) < 3) rib(g, r, z);
  }
  for (const side of sides) {
    arch(g, iron, r + 0.065, 0.135, side * 7.42, 0.156);
    strip(g, iron, [r + 0.065, side * 7.342], [r + 0.065, side * 7.498]);
    gild(g, r + 0.012, 0.034, side * 7.506);
  }
}
function pier(g, x, h) {
  box(g, brick, x, h / 2, 0, 0.515, h, 0.42);
  box(g, cherry, x, 0.285, 0, 0.59, 0.57, 0.5);
  for (const [y, w, d] of [
    [0.57, 0.596, 0.14],
    [0.68, 0.54, 0.062],
    [h - 0.4, 0.567, 0.095],
    [h - 0.27, 0.63, 0.17],
  ])
    box(g, ashlar, x, y, 0, w, d, w * 0.85);
  for (const s of sides) box(g, ashlar, x + s * 0.19, h / 2 + 0.16, 0.21, 0.046, h - 1.18, 0.04);
}
function sash(g, x, w, h, n) {
  pane(g, x, h / 2, 0, w, h);
  for (let i = 0; i <= n; i++) box(g, iron, x + w * (i / n - 0.5), h / 2, 0, 0.069, h, 0.127);
  box(g, brick, x, 0.295, 0, w, 0.59, 0.187);
  box(g, ashlar, x, 0.596, 0, w, 0.091, 0.207);
  box(g, iron, x, 2.816, 0, w, 0.115, 0.145);
  box(g, iron, x, h - 0.45, 0, w, 0.067, 0.12);
  box(g, cherry, x, h - 0.075, 0, w, 0.15, 0.22);
  for (let i = 0; i < n; i++) box(g, gold, x + w * ((i + 0.5) / n - 0.5), h - 0.292, 0.022, 0.032, 0.4, 0.052);
}
function sideWall(g) {
  for (const side of sides) {
    sash(g, side * 4.3, 5.4, 4.3, 6);
    box(g, iron, side * 1.7, 2.15, 0, 0.2, 4.3, 0.16);
    pier(g, side * 4.3, 4.3);
  }
  pane(g, 0, 3.61, 0, 3.2, 1.3);
  for (let i = -2; i <= 2; i++) box(g, iron, i * 0.54, 3.61, 0, 0.075, 1.25, 0.13);
  box(g, iron, 0, 4.29, 0, 14.51, 0.24, 0.44);
  box(g, gold, 0, 4.398, 0, 14.54, 0.043, 0.47);
}
function frontWall(g) {
  pane(g, 0, 4.24, 0, 8.24, 2.62);
  for (let i = -3; i <= 3; i++) box(g, iron, i, 4.24, 0, 0.103, 2.61, 0.185);
  for (const y of [3.47, 4.97]) box(g, iron, 0, y, 0, 8.25, 0.084, 0.163);
  for (const s of sides) {
    sash(g, s * 6.5, 4.62, 4.3, 5);
    pier(g, s * 8.86, 4.3);
    sash(g, s * 3.07, 2.14, 2.96, 2);
    pier(g, s * 4.35, 4.3);
    box(g, brick, s * 4.017, 4.95, 0, 0.654, 1.3, 0.42);
    box(g, ashlar, s * 4.017, 5.32, 0, 0.691, 0.18, 0.48);
    box(g, iron, s * 2.11, 1.5, 0, 0.209, 3, 0.181);
  }
}
function clerestory(g) {
  pane(g, 0, 4.96, 0, 14, 1.36);
  for (let i = -6; i <= 6; i++) box(g, iron, i * 1.16, 4.942, 0, 0.143, 1.39, 0.246);
  for (const y of [4.31, 5.55]) box(g, cherry, 0, y, 0, 14.86, 0.26, 0.47);
  box(g, materials().glow, 0, 4.187, 0, 13.91, 0.041, 0.121);
}
function luminaire(g, x, y, z, r, h) {
  mesh(g, new T.CylinderGeometry(r, r * 0.85, h, 8, 1, true), materials().glow, x, y, z);
  for (const s of sides) {
    mesh(g, new T.CylinderGeometry(r * 1.09, r * 1.09, 0.069, 8, 1, true), iron, x, y + (s * h) / 2, z);
    mesh(g, new T.CylinderGeometry(r, r, 0.024, 8), gold, x, y + s * (h * 0.5 + 0.051), z);
  }
  for (let i = 0; i < 6; i++)
    box(g, cherry, x + r * Math.sin((i * pi) / 3), y, z + r * Math.cos((i * pi) / 3), 0.023, h, 0.024);
}
function corona(g, z) {
  const frame = place(g, 0, 4.82, z);
  box(frame, iron, 0, 2.28, 0, 0.038, 4.59, 0.038);
  luminaire(frame, 0, 0, 0, 0.303, 1.02);
  for (const y of [-0.18, 0.18]) {
    mesh(frame, new T.TorusGeometry(1.14, 0.046, 4, 24), gold, 0, y, 0).rotation.x = pi / 2;
  }
  for (let i = 0; i < 8; i++) {
    const spoke = place(frame, 0, 0, 0, (i * pi) / 4);
    beam(spoke, iron, [0, 1.73, 0], [0, 0.2, 1.14], 0.024);
    luminaire(spoke, 0, 0, 1.14, 0.141, 0.563);
  }
}
function marquee(g) {
  const name = paint(1536, 256, (c) => {
    c.fillStyle = "#193436";
    c.fillRect(0, 0, 1536, 256);
    c.font = "150px Georgia,serif";
    c.textAlign = "center";
    c.letterSpacing = "39px";
    c.fillStyle = "#ffe8af";
    c.fillText("LIBRARY", 788, 179);
    for (const x of [126, 1410]) {
      c.save();
      c.translate(x, 128);
      c.rotate(pi / 4);
      c.fillRect(-15, -15, 30, 30);
      c.restore();
    }
  });
  const lettering = new T.MeshBasicMaterial({ map: name });
  box(g, iron, 0, 3.53, 7.91, 5.8, 0.142, 1.84);
  box(g, gold, 0, 3.59, 7.91, 5.821, 0.056, 1.86);
  for (let i = -6; i <= 6; i++) box(g, cherry, i * 0.424, 3.394, 7.902, 0.107, 0.14, 1.726);
  box(g, gold, 0, 3.291, 8.89, 4.521, 0.794, 0.151);
  mesh(g, new T.PlaneGeometry(4.44, 0.74), lettering, 0, 3.291, 8.97);
  for (const s of sides) {
    box(g, materials().glow, s * 1.921, 3.44, 7.898, 0.094, 0.055, 1.7);
    beam(g, iron, [s * 2.55, 4.94, 7], [s * 2.55, 3.541, 8.815], 0.055);
    box(g, iron, s * 4.35, 3.218, 7.267, 0.195, 0.86, 0.15);
    luminaire(g, s * 4.35, 3.22, 7.404, 0.173, 0.76);
    const side = place(g, s * 9, 3.055, 0, (s * pi) / 2);
    box(side, gold, 0, 0, 0.21, 2.42, 0.438, 0.105);
    mesh(side, new T.PlaneGeometry(2.36, 0.392), lettering, 0, 0, 0.268);
  }
}
function approach(g) {
  box(g, iron, 0, -0.024, 8, 8, 0.065, 2);
  for (const z of [7.14, 8.86]) box(g, gold, 0, 0.012, z, 7.79, 0.012, 0.043);
  for (const s of sides) {
    box(g, gold, s * 3.89, 0.012, 8, 0.04, 0.012, 1.76);
    for (let i = 0; i < 4; i++) box(g, ashlar, s * (2.04 + i * 0.515), 0.012, 8, 0.488, 0.011, 1.54);
    for (let i = 0; i < 4; i++)
      box(g, gold, s * 0.715, 0.012, 7.49 + i * 0.286, 1.471, 0.013, 0.026).rotation.y = s * 0.216;
  }
}
export function readingHall(g, roof) {
  const art = new T.MeshBasicMaterial({ map: paint(1536, 768, dawn), side: T.DoubleSide });
  frontWall(place(g, 0, 0, 7));
  box(g, ashlar, 0, 2.15, -7, 18, 4.3, 0.29);
  for (const s of sides) {
    sideWall(place(g, s * 9, 0, 0, (s * pi) / 2));
    clerestory(place(roof, s * 4, 0, 0, (s * pi) / 2));
    barrel(place(roof, s * 6.5, 4.3, 0), 2.5, false);
    // Suspension rails catch the silk pendants over both reading areas.
    box(roof, cherry, 4.75 * s, 4.51, 3.862, 3.39, 0.128, 0.129);
    box(roof, iron, 3.26 * s, 6.12, 3.862, 0.028, 3.29, 0.028);
    box(roof, iron, 6.27 * s, 5.62, 3.862, 0.028, 2.28, 0.028);
    const end = place(roof, 0, 0, s * 7, s === 1 ? 0 : pi);
    fan(place(end, 0, 5.6, 0), 4, s === 1 ? art : null);
    for (const j of sides) fan(place(end, j * 6.5, 4.3, 0), 2.5, null);
    corona(roof, s * 2.32);
  }
  barrel(place(roof, 0, 5.6, 0), 4, true);
  pane(roof, 0, 4.95, -7, 8, 1.3);
  for (let i = -4; i <= 4; i++) box(roof, iron, i, 4.95, -7, 0.097, 1.3, 0.14);
  box(roof, cherry, 0, 4.245, -6.48, 17.9, 0.259, 1.455);
  box(roof, gold, 0, 4.244, -5.74, 17.85, 0.047, 0.054);
  marquee(g);
  approach(g);
}

function skylight(g, r, cut) {
  // The slot is actually open to the sky. Sunlight falls between the
  // purlins, and through the clear parts of the two smaller lunettes.
  for (let i = 0; i < 6; i++) {
    const angle = cut + ((i + 0.5) * pi) / 24;
    const glass = pane(g, ...polar(r - 0.032, angle, 0), r * 0.132, 14.78);
    glass.rotation.z = angle - pi / 2;
    glass.rotateX(-pi / 2);
    box(g, iron, ...polar(r, angle - pi / 48, 0), 0.114, 0.066, 14.86).rotation.z = angle - pi / 48;
  }
}
