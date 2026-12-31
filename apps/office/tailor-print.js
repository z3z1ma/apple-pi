import * as T from "./graphics.js";
import { beam, mesh, paint, panel, place } from "./architecture-kit.js";

const cream = "#fff1d4",
  gold = "#ffd483";
function disk(c, x, y, r, ink) {
  c.fillStyle = ink;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
// Four repeatable cuts. Continue the half-drop rows beyond the selvage so
// the pattern doesn't break where the roll meets itself again.
function waves(c) {
  for (let i = 0; i < 11; i++) {
    for (let x = (i % 2) * 64; x <= 256; x += 128) {
      const y = i * 32;
      disk(c, x, y, 64, "#213761");
      disk(c, x, y, 58, cream);
      disk(c, x, y, 51, "#243d69");
      disk(c, x, y, 42, "#81b6cb");
      disk(c, x, y, 36, "#243d69");
      disk(c, x, y, 27, gold);
      disk(c, x, y, 21, "#243d69");
    }
  }
}
function flower(c, x, y, r, ink) {
  c.save();
  c.translate(x, y);
  c.scale(r / 42, r / 42);
  c.rotate(r);
  c.fillStyle = ink;
  const petal = new Path2D("M0 0Q-30 -37 -6 -43L0 -36L6 -43Q30 -37 0 0Z");
  for (let i = 0; i < 5; i++) {
    c.fill(petal);
    c.rotate((Math.PI * 2) / 5);
  }
  disk(c, 0, 0, 11, "#a43636");
  disk(c, 0, 0, 6, gold);
  c.restore();
}
function blossom(c) {
  c.fillStyle = "#c94132";
  c.fillRect(0, 0, 256, 256);
  c.fillStyle = "#942433";
  c.fill(
    new Path2D(
      "M0 175Q92 133 145 0L154 0Q110 133 0 189Z M145 256Q183 197 256 175L256 189Q195 209 154 256Z M45 148Q89 99 67 38Q101 108 45 148Z",
    ),
  );
  flower(c, 47, 53, 30, "#ffab88");
  flower(c, 133, 86, 46, cream);
  flower(c, 218, 42, 18, gold);
  flower(c, 56, 178, 41, cream);
  flower(c, 130, 219, 23, gold);
  flower(c, 201, 168, 39, "#ffad88");
}
function lozenges(c) {
  c.fillStyle = "#116061";
  c.fillRect(0, 0, 256, 256);
  const tile = new Path2D("M0 -61L57 0L0 61L-57 0Z M0 -48L45 0L0 48L-45 0Z M0 -31L15 0L0 31L-15 0Z");
  for (let y = 0; y <= 256; y += 64) {
    for (let x = y % 128; x <= 256; x += 128) {
      c.save();
      c.translate(x, y);
      c.fillStyle = y % 128 ? "#74b8a3" : gold;
      c.fill(tile, "evenodd");
      c.restore();
    }
  }
}
function checks(c) {
  c.fillStyle = cream;
  c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2; i++) {
    for (let x = 0; x < 256; x += 64) {
      c.fillStyle = "#ed9415a6";
      c.fillRect(x, 0, 32, 256);
      c.fillStyle = "#803e2ea6";
      c.fillRect(x + 44, 0, 5, 256);
    }
    c.transform(0, 1, 1, 0, 0, 0);
  }
}
export function cloth(index) {
  return paint(256, 256, (c) => {
    [waves, blossom, lozenges, checks][index](c);
    for (let i = 0; i < 256; i += 4) {
      c.fillStyle = "#230f261c";
      c.fillRect(i, 0, 1, 256);
      c.fillStyle = "#fff9e120";
      c.fillRect(0, i, 256, 1);
    }
  });
}

const brass = 0xeeb04d,
  steel = 0xcfe0e4;
function spool(g, dye, thread) {
  mesh(g, new T.CylinderGeometry(0.053, 0.053, 0.144, 14), dye, 0, 0.088, 0);
  for (let i = 0; i < 6; i++) {
    const winding = mesh(g, new T.CylinderGeometry(0.054, 0.054, 0.007, 14, 1, true), thread, 0, 0.03 + i * 0.023, 0);
    winding.rotation.x = i % 2 ? 0.095 : -0.08;
  }
  for (const y of [0.01, 0.166]) mesh(g, new T.CylinderGeometry(0.066, 0.066, 0.02, 14), 0xffd69b, 0, y, 0);
  mesh(g, new T.CircleGeometry(0.018, 12), 0x552e33, 0, 0.177, 0).rotation.x = -Math.PI / 2;
}
function cushion(g) {
  mesh(g, new T.CylinderGeometry(0.094, 0.085, 0.027, 16), brass, 0, 0.0135, 0);
  mesh(g, new T.SphereGeometry(0.111, 16, 9), 0xd93a35, 0, 0.077, 0).scale.y = 0.63;
  for (let i = 0; i < 6; i++) {
    const pin = place(g, 0, 0.077, 0, (i * Math.PI) / 3);
    mesh(pin, new T.SphereGeometry(0.021, 7, 5), 0x416654, 0.027, 0.069, 0).scale.set(1.7, 0.38, 0.58);
    const x = 0.066 + 0.016 * (i % 3),
      y = 0.13 + 0.014 * (i % 3);
    beam(pin, steel, [0, 0, 0], [x, y, 0], 0.005);
    mesh(pin, new T.SphereGeometry(0.014, 8, 5), [brass, 0xfff5d5, 0x52afb4][i % 3], x, y, 0);
  }
}
function shears(g) {
  for (const s of [-1, 1]) {
    const y = 0.016 + s * 0.004,
      tip = [0.243, 0.005 + s * 0.003, 0.047 * s],
      heel = [-0.012, y, 0];
    panel(g, steel, heel, [0.013, y - 0.003, 0.022 * s], tip, [0.237, tip[1] - 0.001, 0.048 * s]);
    panel(g, 0x8593aa, heel, [0.009, y - 0.004, -0.012 * s], tip, [0.237, tip[1] - 0.001, 0.044 * s]);
    beam(g, brass, [0, y, 0], [-0.086, 0.01, -s * 0.045], 0.019, 0.016);
    const loop = mesh(g, new T.TorusGeometry(0.041, 0.009, 8, 16), brass, -0.123, 0.009, -s * 0.054);
    loop.rotation.x = Math.PI / 2;
    loop.scale.x = s < 0 ? 1.33 : 1;
  }
  mesh(g, new T.CylinderGeometry(0.019, 0.019, 0.012, 12), brass, 0, 0.025, 0);
}
export function sewing(g) {
  spool(place(g, -0.376, 0, -0.079), 0x354773, 0x62749d);
  spool(place(g, -0.205, 0, -0.11), 0xd35638, 0xf99461);
  spool(place(g, -0.279, 0, 0.077), 0x2a807b, 0x6cb9a5);
  cushion(place(g, 0.328, 0, -0.044));
  shears(place(g, 0.018, 0, 0.073, -0.24));
}
const indigo = "#223254",
  ivory = "#ffe2ae";

function snips(c, x, s) {
  c.save();
  c.translate(x, 128);
  c.scale(s, 1);
  c.rotate(-0.15);
  for (const flip of [1, -1]) {
    c.save();
    c.scale(1, flip);
    c.strokeStyle = gold;
    c.lineWidth = 13;
    c.beginPath();
    c.arc(-72, 39, 25, 0, 2 * Math.PI);
    c.stroke();
    c.fillStyle = ivory;
    c.fill(new Path2D("M-57 21L-44 36L116 -46Q75 -59 -8 -3Z"));
    c.restore();
  }
  disk(c, -8, 0, 17, indigo);
  disk(c, -8, 0, 10, gold);
  c.restore();
}
export function sign() {
  return paint(1536, 256, (c) => {
    c.fillStyle = indigo;
    c.fillRect(0, 0, 1536, 256);
    c.strokeStyle = gold;
    c.lineWidth = 4;
    c.setLineDash([15, 10]);
    c.strokeRect(14, 18, 1508, 220);
    c.setLineDash([]);
    c.textAlign = "center";
    c.font = "bold 221px Georgia,serif";
    c.fillStyle = ivory;
    c.fillText("Wardrobe", 768, 205, 925);
    snips(c, 147, 1);
    snips(c, 1389, -1);
  });
}
// The last upstroke of the W is a threaded needle.
export function crest() {
  return paint(512, 512, (c) => {
    c.fillStyle = indigo;
    c.fillRect(0, 0, 512, 512);
    disk(c, 256, 256, 242, gold);
    disk(c, 256, 256, 233, indigo);
    c.strokeStyle = gold;
    c.lineWidth = 5;
    c.setLineDash([14, 9]);
    c.beginPath();
    c.arc(256, 256, 218, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = ivory;
    c.fill(
      new Path2D(
        "M86 161H199V175Q159 175 173 207L213 311L250 211Q239 175 208 175V161H321V175Q282 175 295 207L338 324L317 375H300L260 241L211 375H191L122 199Q112 175 86 175Z",
      ),
    );
    c.fillStyle = gold;
    c.fill(
      new Path2D(
        "M315 375Q328 301 377 154C389 116 424 129 406 168Q345 327 315 375Z M393 147C383 149 375 182 381 184C390 187 402 147 393 147Z",
      ),
      "evenodd",
    );
    c.setLineDash([]);
    c.lineWidth = 10;
    c.lineCap = "round";
    c.stroke(new Path2D("M174 122C268 154 323 51 237 89C167 120 342 80 386 163"));
    c.fill(new Path2D("M256 348Q263 385 290 389Q262 394 256 431Q250 395 222 389Q248 385 256 348Z"));
  });
}
