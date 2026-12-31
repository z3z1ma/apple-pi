const ink = "#1a4941";
const blue = "#1355ab";
const red = "#c44324";
function pen(c, path, color = ink, weight = 1.5) {
  c.strokeStyle = color;
  c.lineWidth = weight;
  c.stroke(new Path2D(path));
}
function wash(c, path, color, edge) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
  if (edge) pen(c, path, edge, 1.1);
}
function shade(c, path, color, lift) {
  c.save();
  c.shadowBlur = lift * 2;
  c.shadowOffsetX = lift * 0.6;
  c.shadowOffsetY = lift;
  c.shadowColor = "#273f3366";
  wash(c, path, color, "#415c503f");
  c.restore();
}

function fir(c, x, y, scale) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  wash(c, "M0-25L-5-16L-3-17 -8-9 -4-10 -10-3 7-5 3-11 6-10 2-17 4-16Z", "#398368");
  pen(c, "M0 0l-1-24M-5-16l5-10 5 9M-8-9l6-9M-9-4l7-8m4-1 5 8M-5-7l4 2 5-4");
  c.restore();
}
function landscape(c) {
  // Ink and watercolour on the bottom sheet, before either route is drawn.
  const paper = "M48 62L349 11Q364 105 385 195L78 249Q65 159 48 62Z";
  shade(c, paper, "#fffbee", 9);
  c.save();
  c.clip(new Path2D(paper));
  c.save();
  c.rotate(-0.17);
  for (let x = 42; x < 350; x += 13) pen(c, `M${x} 50v220`, "#69998155", 0.65);
  for (let y = 73; y < 320; y += 13) pen(c, `M25 ${y}h340`, "#69998155", 0.65);
  c.restore();
  wash(c, "M178 231Q230 215 244 173Q254 137 285 135C303 133 312 99 333 114S362 105 391 100V225Z", "#62bdd6", "#328da4");
  pen(c, "M264 176l22-4m-5 14 39-7m-20-13 11-2m-35-9 15-3m41-17 15-2m1 40 14-3m-29 17 16-3", "#f4fff9", 2);
  wash(c, "M124 136L159 90 174 100 206 60 226 85 236 75 268 112Q225 117 204 138Z", "#f5b543");
  wash(c, "M167 109L206 60 215 96 203 91 198 101 188 92Z", "#fffbef");
  wash(c, "M206 60L215 96 202 93 211 108 197 131 245 111Z", "#c07640");
  pen(
    c,
    "M121 138l37-48 15 12m-17 21 50-64 36 48M226 85l10-10 33 38M181 92l8-2 9 10 5-10 12 6-9-35M209 105l13-9m-12 14 16-11m-18 19 21-15m-27 23 21-15",
    ink,
    1.9,
  );
  for (const tree of [
    [91, 189, 1.5],
    [118, 207, 0.95],
    [132, 200, 1.25],
    [109, 162, 1.14],
    [119, 160, 0.82],
    [100, 155, 0.74],
    [270, 108, 1],
    [285, 106, 1.32],
    [299, 99, 0.8],
    [210, 185, 1],
    [222, 188, 0.72],
  ])
    fir(c, ...tree);
  wash(c, "M140 181l-4-21 11-17 26-3 10 14 3 21Z", "#fff6ce", ink);
  wash(c, "M132 162l14-20 27-4 13 17-27 5-12-15-11 16Z", red, ink);
  pen(c, "M159 159l3 19m-16-2-1-9 5-1 1 10m17-11 8-1m-5-3 1 7", ink, 2.8);
  pen(c, "M134 183l55-9M102 219l27-5m18-6 7-1M91 193l14-3", ink, 1.3);
  c.restore();
}

function paths(c) {
  shade(c, "M81 47Q217 42 356 33L366 217Q231 218 91 230Z", "#ffebd728", 8);
  const trail = "M164 176C196 177 184 155 165 144S125 131 154 114Q171 104 192 107T207 79";
  pen(c, trail, "#fffadd", 5);
  c.setLineDash([6, 5]);
  pen(c, trail, red, 3.5);
  c.setLineDash([]);
  pen(c, "M206 78l-4-25", red, 2);
  wash(c, "M202 53l26 4-24 9Z", red);
  const film = "M120 27Q221 40 399 57Q386 123 369 211Q333 251 315 248L98 221Q109 145 120 27Z";
  shade(c, film, "#f4ffff50", 11);
  pen(c, film, "#ffffffcc", 1.7);
  pen(c, "M118 39l-10 91M123 29l85 9M395 63l-12 67", "#25545288", 0.85);
  const coast = "M164 176C175 210 255 208 240 173S209 157 222 134C233 116 260 131 264 146S279 173 305 157";
  pen(c, coast, "#fffbee", 6);
  pen(c, coast, blue, 3.4);
  pen(c, "M297 154l12 1-5 11M313 149l-11-16m-1 15 14-14", blue, 3.5);
  wash(c, "M161 171q8-3 8 4t-8 6q-5-5 0-10", blue, "#fff");
  shade(c, "M316 248Q337 240 336 207Q353 217 369 211Q346 237 316 248Z", "#fffef6", 6);
  pen(c, "M337 217l1 10m2-9 1 6m2-6 1 3", "#877c59aa", 0.7);
}

function fasten(c) {
  // The tape holds one edge of the vellum in register with the map.
  c.save();
  c.translate(275, 45);
  c.rotate(0.1);
  const tape = "M-36-9L36-10 35-7 37-6 34-3 36-2 35 0 37 2 35 4 36 7 35 9-37 10-35 7-37 4-36 2-38 1-35-3-38-5-36-6Z";
  wash(c, tape, "#ffd361ad", "#b77c2e54");
  c.clip(new Path2D(tape));
  for (let x = -40; x < 45; x += 7) pen(c, `M${x}-11l-12 24`, "#fff8d2aa", 2.5);
  c.restore();
  const wire = "M91 214l-23 4C54 220 55 202 65 201L99 195Q113 194 106 207L78 213Q69 214 71 207L92 203";
  c.save();
  c.shadowColor = "#6046258f";
  c.shadowBlur = 3;
  c.shadowOffsetY = 4;
  pen(c, wire, "#866233", 3.3);
  c.restore();
  pen(c, wire, "#ffd66a", 1.9);
  pen(c, "M64 202l29-6m-11 15 16-3", "#fffae6", 0.8);
}
function pencil(c) {
  c.save();
  c.translate(319, 143);
  c.rotate(-0.57);
  shade(c, "M0 0L26-8H151Q160-8 160 0T151 8H26Z", "#ffdb9b", 9);
  wash(c, "M22-8H146V8H22Q30 5 23 2Q29-1 22-8", blue);
  wash(c, "M25-5H143V-1H25Z", "#568fce");
  wash(c, "M26 4H145V8H22Z", "#183f69");
  wash(c, "M0 0L11-3 9 3Z", blue, blue);
  wash(c, "M145-8H154Q163-7 160 5Q159 8 154 8H145Z", "#ec7862", ink);
  wash(c, "M132-8H146V8H132Z", "#ffcf60", "#9d5a28");
  pen(c, "M135-8V8M142-8V8", "#a87235", 1);
  pen(c, "M52-4h64m18 0h11", "#fff8ce", 1.25);
  c.restore();
}

function lettering(c) {
  c.save();
  c.translate(14, 27);
  c.rotate(-0.12);
  pen(c, "M4 43Q64 36 126 44", "#ffd863bd", 7);
  // Hand-lettered brush script, not a font dependency.
  pen(
    c,
    "M3 4C6 44 11 49 22 12Q23 63 40 5M33 35Q39 3 48 2C57 0 38 24 38 24Q53 10 47 28Q45 38 55 27M67 22C54 14 49 49 64 28L68 20Q62 45 76 28M84 8Q65 51 89 28M72 18L90 16M102 21Q93 45 107 28M105 11l1-2M107 41C116 35 135 4 123 6Q112 10 113 45M105 23L125 20M134 13C136-1 163 0 149 16Q138 23 140 27M138 36l.5-1",
    ink,
    3.6,
  );
  pen(c, "M6 17q1 14 5 17M24 18l2 14M42 12l-6 21M82 12l-5 18M116 16l-1 24M147 16l-5 5", ink, 2.2);
  c.restore();
}
export function sketch(c) {
  c.scale(2, 2);
  c.lineCap = "round";
  c.lineJoin = "round";
  landscape(c);
  paths(c);
  fasten(c);
  pencil(c);
  lettering(c);
}
