// Hand-printed layers: the valley stays on one plate while the kettle is in use.
export function brush(c) {
  function paint(path, ink, width) {
    if (width) {
      c.strokeStyle = ink;
      c.lineWidth = width;
      c.stroke(path);
    } else {
      c.fillStyle = ink;
      c.fill(path);
    }
  }
  function line(d, ink, w) {
    paint(new Path2D(d), ink, w);
  }
  function oval(x, y, rx, ry, ink, w) {
    const p = new Path2D();
    p.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    paint(p, ink, w);
  }
  function bar(x, y, w, h, ink) {
    c.fillStyle = ink;
    c.fillRect(x, y, w, h);
  }
  function gradient(x, y, a, b, ...stops) {
    const g = c.createLinearGradient(x, y, a, b);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    return g;
  }
  c.lineJoin = c.lineCap = "round";
  return { c, line, oval, bar, gradient };
}
export function maple({ c, line }, x, y, r, tilt, ink) {
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  c.rotate(tilt);
  line(
    "M0 .37L-.63 .36L-.42 .15L-.99 -.28L-.42 -.2L-.58 -.84L-.13 -.37L0 -1.2L.15 -.4L.6 -.81L.45 -.18L1 -.29L.42 .17L.73 .39L.05 .35L0 .82L-.05 .82Z",
    ink,
  );
  c.restore();
}
function range({ c, gradient }, y, amp, ink, rnd) {
  const path = new Path2D();
  path.moveTo(-1600, 500);
  let rock = 0;
  for (let x = -1600; x <= 2500; x += 4) {
    rock = rock * 0.92 + (rnd() - 0.5) * 9;
    path.lineTo(
      x,
      y + amp * (Math.sin(0.012 * x + y) + 0.34 * Math.cos(0.029 * x - y) + 0.19 * Math.cos(0.051 * x - y)) + rock,
    );
  }
  path.lineTo(2500, 500);
  c.fillStyle = gradient(0, y - amp, 0, y + amp * 2, ink, "#ede5cb");
  c.fill(path);
}
function cedar({ line, bar }, x, y, h, ink) {
  bar(x - 1, y - h, 2, h, ink);
  for (let i = 1; i <= 5; i++) {
    const a = h * (i + 1) * 0.027,
      b = y - h + i * 0.13 * h;
    line(`M${x - a} ${b}l${a} ${-h * 0.23}l${a} ${h * 0.23}q${-a} ${-h * 0.04} ${-2 * a} 0`, ink);
  }
}
function hamlet({ line, bar }, x, y, s) {
  bar(x, y - 18 * s, 33 * s, 18 * s, "#ffebc0");
  bar(x + 20 * s, y - 18 * s, 13 * s, 18 * s, "#b6926d");
  bar(x + s * 3, y - s * 12, 6 * s, 11 * s, "#785240");
  bar(x + s * 12, y - s * 11, 4 * s, 5 * s, "#785240");
  line(`M${x - 6 * s} ${y - 15 * s}l${s * 9} ${-s * 12}h${28 * s}l${10 * s} ${s * 12}Z`, "#3b5351");
}
function scenery(b, rnd) {
  const { oval, line, bar, gradient } = b;
  bar(-1600, -1500, 4100, 2000, gradient(0, -120, 0, 298, "#7caebb", "#c3dcca", "#ffe6b6"));
  oval(593, 132, 57, 57, "#fff7cf");
  for (let i = 0; i < 46; i++) oval(330 + rnd() * 960 - 480, 90 + rnd() * 133, rnd() * 157, 1 + rnd() * 4, "#fff7d744");
  range(b, 207, 61, "#749fa5", rnd);
  range(b, 258, 53, "#537f85", rnd);
  range(b, 307, 42, "#2a626a", rnd);
  for (let i = 0; i < 32; i++) oval(rnd() * 1200 - 150, 230 + rnd() * 114, 140 * rnd(), 2 + rnd() * 5, "#fcf1d66b");
  for (let i = 0; i < 3; i++) {
    const x = 442 + 29 * i,
      y = 108 + 19 * Math.sin(i * 2.4);
    line(`M${x} ${y}q8 -2 12 6q1 -9 11 -10q-8 5 -9 14q-7 -8 -14 -10`, "#2e5056");
  }
  for (let i = 0; i < 145; i++) {
    const x = rnd() * 1200 - 140;
    cedar(b, x, 393 - Math.abs(x - 499) * 0.255, 29 + 51 * rnd(), "#285b57b3");
  }
  for (let i = 0; i < 8; i++) hamlet(b, 526 + i * 37, 380 - 10 * i - 2 * rnd(), 0.68 + rnd() * 0.62);
  line("M-760 134Q180 251 490 381Q1130 203 2100 155L2100 490H-760Z", "#376851");
  for (let i = 0; i < 8; i++) {
    const n = i * 18;
    line(`M-760 ${n + 134}Q180 ${n + 251} 490 ${n + 381}Q1130 ${n + 203} 2100 ${n + 155}`, "#96b56b", 10);
    line(`M-760 ${n + 132}Q180 ${n + 249} 490 ${n + 379}Q1130 ${n + 201} 2100 ${n + 153}`, "#dad373", 2);
  }
  line(
    "M650 339Q670 346 615 361C573 377 739 374 657 389Q588 398 660 422H707Q615 401 683 390C761 364 590 374 634 360Q683 347 650 339",
    "#e7c685",
  );
  for (let i = 0; i < 64; i++) {
    const x = rnd() * 190 - 53;
    cedar(b, x, 465, 127 + rnd() * 164 - x * 0.55, "#184344");
  }
  for (let i = 0; i < 52; i++) {
    const x = 805 + rnd() * 270;
    cedar(b, x, 468, 100 + rnd() * 133 + (x - 815) * 0.67, "#143d39");
  }
}
function canopy(b, rnd) {
  const { line } = b;

  line(
    "M-50 -19Q125 155 269 119L405 95M157 104L190 152L258 170M957 -22Q763 53 755 124M783 58L690 75L667 67",
    "#4c3934",
    9,
  );
  for (let i = 0; i < 450; i++) {
    const x = rnd() * 500 - 80,
      y = -65 + rnd() * (233 - x * 0.22);
    maple(b, x, y, 8 + rnd() * 16, rnd() * 5, ["#853326", "#b73e24", "#d95026", "#d7732c"][i % 4]);
  }
  for (let i = 0; i < 340; i++) {
    const x = rnd() * 420 + 583,
      y = rnd() * (x - 570) * 0.9 - 49;
    maple(b, x, y, 8 + rnd() * 18, rnd() * 5, ["#8c2722", "#c8401e", "#f0862d", "#a53820"][i % 4]);
  }
  for (let i = 0; i < 35; i++)
    maple(b, 661 + rnd() * 84, 49 + rnd() * 33, 12 + rnd() * 14, rnd() * 4, i % 2 ? "#b7371d" : "#ec7725");
  for (let i = 0; i < 14; i++) maple(b, 119 + rnd() * 186, 151 + rnd() * 55, 14, rnd() * 5, "#e3732e");
}
function table(b, rnd) {
  const { bar, gradient, line, oval } = b;
  bar(-1600, -1700, 4100, 1650, "#2b1c21");
  bar(-1600, -98, 4100, 39, "#51302e");
  bar(-1600, -62, 4100, 4, "#b16c39");
  for (const x of [-1600, 907]) bar(x, -1700, 1602, 2300, "#3a2525");
  for (const x of [-92, 859]) {
    bar(x, -1700, 116, 2300, "#211c20");
    bar(x + 10, -1700, 90, 2300, "#49302b");
    bar(x + 16, -1700, 3, 2300, "#b57440");
  }
  for (const x of [-90, 980]) {
    const dir = x < 0 ? -1 : 1;
    bar(x, -50, dir * 224, 460, gradient(0, -50, 0, 411, "#9e7051", "#ffdea0", "#db9253"));
    for (let i = 0; i < 9; i++) bar(x, -50 + 53 * i, dir * 224, 5, "#58312a");
    for (let i = 0; i < 6; i++) bar(x + dir * 43 * i, -50, dir * 7, 470, "#58312a");
  }
  bar(-1600, 411, 4100, 46, "#281f24");
  bar(-1600, 413, 4100, 6, "#bc7943");
  bar(-1600, 445, 4100, 2200, gradient(0, 445, 0, 801, "#b06138", "#753122", "#4f2021", "#311d20"));
  for (let i = 0; i < 570; i++) {
    const y = 446 + rnd() * 366,
      x = rnd() * 1620 - 450;
    line(`M${x} ${y}q106 ${rnd() * 5 - 2} ${rnd() * 522} 0`, i % 2 ? "#2d151a30" : "#ffb47129", rnd() * 2);
  }
  oval(445, 566, 410, 131, "#260f1880");
  oval(441, 552, 405, 129, "#291820");
  oval(441, 540, 405, 126, "#5b241b");
  oval(441, 535, 405, 128, "#8d3920");
  oval(441, 535, 405, 128, "#eeae57", 2);
  oval(441, 535, 388, 115, "#331b24");
  oval(441, 540, 378, 109, gradient(0, 438, 0, 654, "#572021", "#9a3420", "#651f1d"));
  oval(441, 540, 373, 106, "#d6893a92", 2);
  maple(b, 147, 663, 44, 1.9, "#cf4a20");
  maple(b, 82, 620, 23, 2.6, "#ee9f30");
  maple(b, 752, 643, 31, -0.4, "#ea8e2d");
}
export function valley(b, sky) {
  let seed = 57;
  const rnd = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  scenery(b, rnd);
  canopy(b, rnd);
  table(b, rnd);
  for (let i = 0; i < 21000; i++)
    b.bar(rnd() * 1170 - 120, rnd() * 890 - 65, rnd() * 2.7, 1, i % 2 ? "#fff5cc22" : "#35212717");
  if (sky.rain) b.bar(-1600, -1450, 4100, 1900, "#29496750");
  if (sky.sky !== "day") b.bar(-1600, -1450, 4100, 3900, sky.sky === "dusk" ? "#24163572" : "#fc67272b");
}
