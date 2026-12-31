// All the counter illustrations share one warm source, a long reflected
// window and a dark horizon. Short, hard stops keep the metal legible small.
export const ink = "#2a2020",
  paper = "#fff1cb",
  jade = "#174946";
export const chrome = [
    "#604741",
    "#e8cda4",
    "#fffbe0",
    "#ffeab9",
    "#927667",
    "#4d3f40",
    "#282834",
    "#bcaa91",
    "#fff8da",
    "#644438",
  ],
  brass = ["#8d4624", "#f3ae59", "#fff6b9", "#daa355", "#935024", "#63341a", "#f6b656"],
  wood = ["#4e2019", "#c56029", "#e68a42", "#a24625", "#672815", "#44171b", "#9a4421"];
export function gradient(c, x, y, u, v, colors) {
  const g = c.createLinearGradient(x, y, u, v);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}
export function paint(c, path, fill, edge, weight = 2) {
  const p = typeof path === "string" ? new Path2D(path) : path;
  if (fill) {
    c.fillStyle = fill;
    c.fill(p);
  }
  if (edge) {
    c.strokeStyle = edge;
    c.lineWidth = weight;
    c.stroke(p);
  }
}
export function oval(c, x, y, r, h, fill, edge, weight) {
  const p = new Path2D();
  p.ellipse(x, y, r, h, 0, 0, Math.PI * 2);
  paint(c, p, fill, edge, weight);
}
export function box(c, x, y, w, h, r, fill, edge, weight) {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  paint(c, p, fill, edge, weight);
}
export function shadow(c, x, y, w, h, opacity = 0.7) {
  c.save();
  c.translate(x, y);
  c.scale(w, h);
  c.globalAlpha *= opacity;
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, "#210e1d");
  g.addColorStop(0.58, "#2910209e");
  g.addColorStop(1, "#1f091000");
  oval(c, 0, 0, 1, 1, g);
  c.restore();
}
export function text(c, s, x, y, font, color) {
  c.textAlign = "center";
  c.font = font;
  c.fillStyle = color;
  c.fillText(s, x, y);
}
export function screw(c, x, y, r = 6) {
  oval(c, x, y, r + 1, r + 1, gradient(c, x, y - r, x, y + r, brass), ink, 1.2);
  paint(c, `M${x - r * 0.6} ${y + r * 0.5}l${1.2 * r} ${-r}`, null, ink, 1.6);
}
export function bean(c, x, y, scale, angle) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.scale(scale, scale);
  oval(c, 1, 3, 17, 10, "#35131388");
  oval(c, 0, 0, 16, 10, gradient(c, -3, -9, 2, 10, ["#ee9c56", "#a24e25", "#501f19", "#34141a"]), "#391713", 1.6);
  paint(c, "M-15 0C-2 4 1 -7 16 0Q6 -2 0 2Q-10 6 -15 0", ink);
  paint(c, "M-9 -5Q-4 -9 4 -7M0 3L6 0", null, "#ffd080ad", 1.7);
  c.restore();
}
export function walnut(c, y) {
  box(c, 0, y, 800, 600 - y, 0, gradient(c, 0, y, 350, 670, ["#a14a28", "#dc8a48", "#ca7032", "#f2ad56", "#aa4c25"]));
  for (let i = 0; i < 184; i++) {
    const h = y + ((i * 23.24) % (600 - y)),
      left = ((i * 113.7) % 950) - 160;
    paint(
      c,
      `M${left} ${h}q${20 + (i % 149)} ${Math.sin(i) * 6} ${37 + (i % 40) * 7} -1`,
      null,
      i % 3 ? "#79381950" : "#ffd79085",
      0.6 + (i % 4) * 0.33,
    );
  }
  for (let v = y + 64; v < 600; v += 126) {
    box(c, 0, v, 800, 2, 0, "#692e219e");
    box(c, 0, v + 2, 800, 1.5, 0, "#ffdf85b0");
  }
}
export function linen(c, x, y, w, h, angle) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  box(c, 3, 8, w, h, 6, "#301c2366");
  box(c, 0, 0, w, h, 4, gradient(c, 0, 0, w, h, ["#fff4c9", "#ebd3a5", "#fff3d3", "#d9af87"]));
  for (let i = 0; i < h; i += 7) box(c, 0, i, w, 1, 0, "#713b2822");
  for (let i = 0; i < w; i += 7) box(c, i, 0, 1, h, 0, "#fffbd752");
  for (const a of [9, 16, w - 25, w - 16]) box(c, a, 0, a === 16 || a === w - 25 ? 9 : 3, h, 0, jade);
  for (const a of [8, h - 17]) box(c, 0, a, w, 6, 0, "#a83d27b3");
  c.restore();
}
export function spoon(c, x, y, s, a) {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.scale(s, s);
  const shape = "M-5 -20L-11 140Q-12 160 0 160Q12 160 11 140L5 -20C44 -28 33 -96 0 -96C-33 -96 -44 -28 -5 -20Z";
  c.save();
  c.translate(7, 6);
  paint(c, shape, "#38202263");
  c.restore();
  paint(c, shape, gradient(c, -13, 0, 14, 0, chrome), "#4a3531", 1.5);
  oval(c, 0, -58, 23, 32, gradient(c, -14, -88, 10, -26, [...chrome].reverse()), paper, 1);
  paint(c, "M-13 -42Q-21 -64 -5 -80M-7 141L-5 93", null, "#fffdea", 3);
  c.restore();
}
