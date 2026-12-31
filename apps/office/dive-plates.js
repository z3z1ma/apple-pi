import { giants } from "./dive-plates-giants.js";
import { fish } from "./dive-plates-fish.js";
import { invertebrates } from "./dive-plates-reef.js";

// Transparent gouache plates. All drawing uses the same 600 × 320 sheet;
// redraw the index at thumbnail resolution rather than decoding large bitmaps.
function tools(c, small) {
  let seed = 761;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function wash(x, y, u, v, ...colors) {
    const ink = c.createLinearGradient(x, y, u, v);
    colors.forEach((color, i) => ink.addColorStop(i / (colors.length - 1), color));
    return ink;
  }
  function line(d, ink, w = 1) {
    c.strokeStyle = ink;
    c.lineWidth = w;
    c.stroke(new Path2D(d));
  }
  function paint(d, ink, outline, w) {
    c.fillStyle = ink;
    c.fill(new Path2D(d));
    if (outline) line(d, outline, w);
  }
  function spot(x, y, rx, ry, ink, angle = 0) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    c.fillStyle = ink;
    c.fill();
  }
  function mask(d, draw) {
    c.save();
    c.clip(new Path2D(d));
    draw();
    c.restore();
  }
  function eye(x, y, r) {
    spot(x, y, r + 2, r + 2, "#182e32");
    spot(x, y, r, r, wash(x, y - r, x, y + r, "#6a4422", "#ffe498", "#ad7236"));
    spot(x - 1, y, 0.72 * r, 0.7 * r, "#0c232e");
    spot(x - r * 0.3, y - r * 0.35, r * 0.21, r * 0.18, "#ffffe9");
  }
  function grain(d) {
    if (small) return;
    mask(d, () => {
      for (let i = 0; i < 4500; i++)
        spot(rand() * 600, rand() * 320, rand() * 1.6, rand() * 0.9, rand() > 0.5 ? "#19313435" : "#fffbd446", -0.55);
    });
  }
  return { c, small, rand, wash, line, paint, spot, mask, eye, grain };
}
const plates = { ...giants, ...fish, ...invertebrates };
export function plate(id, small = false) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const scale = small ? 0.2 : 2;
  canvas.width = 600 * scale;
  canvas.height = 320 * scale;
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.lineCap = c.lineJoin = "round";
  plates[id](tools(c, small));
  return canvas;
}
