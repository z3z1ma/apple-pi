// An illustrated frontispiece, never sample records or controls. All coordinates
// are points on a 420 × 280 board; shadows are in backing-store pixels.
function paint(c) {
  function shape(d, fill, stroke, width = 1) {
    const p = typeof d === "string" ? new Path2D(d) : d;
    if (fill) {
      c.fillStyle = fill;
      c.fill(p);
    }
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.stroke(p);
    }
    return p;
  }
  function oval(x, y, w, h, fill, stroke, width) {
    const p = new Path2D();
    p.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    return shape(p, fill, stroke, width);
  }
  function fade(coords, ...colors) {
    const g = coords.length === 4 ? c.createLinearGradient(...coords) : c.createRadialGradient(...coords);
    colors.forEach((tone, i) => g.addColorStop(i / (colors.length - 1), tone));
    return g;
  }
  function shade(blur, rise, alpha = "#40180666") {
    c.shadowColor = alpha;
    c.shadowBlur = blur;
    c.shadowOffsetX = rise * 0.45;
    c.shadowOffsetY = rise;
  }
  return { c, shape, oval, fade, shade };
}

function chart({ c, shape, oval, fade, shade }) {
  c.save();
  c.translate(286, 124);
  c.rotate(0.115);
  shade(17, 10);
  shape("M-99 -83H99V83H-99Z", fade([-90, -80, 98, 80], "#fffbe8", "#ffefc6", "#dec78d"), "#926738");
  shade(0, 0, "transparent");
  c.clip(shape("M-91 -75H91V75H-91Z", "#c8dfd1", "#967853", 1.4));
  const shore =
    "M-93 -77H94V-37L85 -41L72 -38L60 -45L56 -37L35 -32L30 -24L12 -21L1 -10L-7 -11L-17 -4L-23 9L-19 16L-27 22L-37 18L-50 21L-57 35L-62 34L-65 54L-76 60L-74 69L-85 78H-94Z";
  for (let i = 4; i > 0; i--) {
    c.save();
    c.translate(i * 2, i * 3);
    shape(shore, null, "#43787766", 0.65);
    c.restore();
  }
  shape(shore, "#f4dea7", "#28504e", 1.25);
  shape("M-91 -62L-59 -27L-60 -14L-47 -6L-48 7L-34 16M-60 -14L-38 -28L-30 -49L4 -62L10 -76", null, "#97703a", 1);
  shape("M-48 -5L-23 -21L-11 -19L-6 -48L16 -57L26 -40L40 -42L57 -74", null, "#97703a", 0.75);
  for (let i = -90; i <= 90; i += 15) {
    shape(`M${i} -75V75M-91 ${i}H91`, null, "#48695761", 0.55);
  }
  shape("M10 25L17 16L25 14L30 19L26 24L16 28ZM30 12L35 8L39 13L34 16Z", "#f8e1ae", "#28504e");
  c.setLineDash([3, 3]);
  shape("M91 61Q35 62 8 46T-28 22", null, "#335164", 1.4);
  c.setLineDash([]);
  oval(-28, 21, 6, 6, "#fff4db", "#b2381e", 2.1);
  oval(-28, 21, 2, 2, "#a63018");
  c.translate(56, 1);
  oval(0, 0, 17, 17, "#fffaed88", "#214c5a", 1);
  for (let i = 0; i < 4; i++) {
    shape("M-4 -4L0 -24L4 -4L10 -10Z", "#fff2c2", "#214c5a", 1);
    shape("M0 0L0 -24L4 -4L10 -10Z", "#214c5a");
    c.rotate(Math.PI / 2);
  }
  oval(0, 0, 3, 3, "#b34323", "#fff5ce");
  c.restore();
}

function coast({ c, shape, oval, fade }) {
  c.save();
  c.clip(shape("M-68 -66H68V61H-68Z", fade([0, -66, 0, 61], "#285d79", "#86bfba", "#ffe7ae", "#9ac8bd"), "#7d7863", 2));
  oval(-32, -17, 20, 20, "#ffde91");
  shape("M-70 -12Q-50 -18 -40 -14Q-33 -19 -25 -13L-4 -10H-70ZM29 -33Q38 -39 45 -37Q56 -45 68 -41V-33Z", "#fff6d6c4");
  shape("M-68 22L-56 16L-51 17L-37 11L-30 17L-22 16L-7 24H-68Z", "#597e7e");
  shape("M-68 22H68V61H-68Z", fade([0, 22, 0, 61], "#589c98", "#114e60", "#122e43"));
  for (let i = 0; i < 24; i++) {
    const x = -47 + 13 * Math.sin(4 * i),
      y = 22 + 1.7 * i;
    shape(`M${x} ${y}h${12 + 10 * Math.cos(7 * i)}`, null, i % 3 ? "#fee8ac" : "#9cd9cc", 0.9);
  }
  shape("M-62 35Q-42 31 -22 38T8 39M-69 48Q-50 44 -40 49T-3 52", null, "#e4f3d7", 1.8);
  shape("M-6 20V9L5 1L13 9V22Z", "#ffefbf");
  shape("M-11 10L4 -1L16 9Z", "#b2381e");
  shape("M8 24L15 -30H29L36 24Z", fade([8, 0, 36, 0], "#ffffdb", "#ffecc1", "#819286"), "#102e43");
  shape("M12 -12L31 -12L33 1H11Z", fade([11, 0, 33, 0], "#ff7e38", "#d94422", "#912a17"));
  shape("M11 -25L9 -30H35L33 -25ZM20 10H25V24H20ZM20 -21H23V-16H20Z", "#122e43");
  shape("M15 -41H29V-31H15Z", "#ffda62", "#122e43", 2);
  shape("M17 -37L-68 -52V-32Z", "#fff2ab88");
  shape("M10 -41L22 -50L34 -41Z", "#122e43");
  shape("M22 -54V-48M22 -41V-31M10 -30V-35H34V-30", null, "#122e43", 1.5);
  shape("M-35 64L-17 49L-11 38L-2 35L0 25L14 18L41 20L43 14L58 15L69 10V64Z", "#102f41");
  shape(
    "M-27 57L-14 49L-8 39L3 39L5 30L20 20L2 25L-1 36L-12 38L-17 48ZM19 43L34 35L40 25L56 20L38 21ZM49 56L61 39L70 36L68 29L60 30Z",
    "#48716b",
  );
  shape("M-50 -34Q-45 -36 -42 -31Q-39 -36 -34 -35M-31 -44Q-28 -46 -25 -42Q-23 -46 -20 -46", null, "#18384d", 1.6);
  c.restore();
}

function photo(p) {
  const { c, shape, fade, shade } = p;
  c.save();
  c.translate(124, 150);
  c.rotate(-0.15);
  shade(12, 9);
  shape("M-80 -88H80V88H-80Z", fade([-56, -88, 71, 88], "#fffdf4", "#fdf5e2", "#e9d4b8"), "#a7895e");
  shade(0, 0, "transparent");
  coast(p);
  shape("M-60 73H-37M-33 73H-22M-18 73H-12M-8 73H-3M1 73H12", null, "#97836e", 1.5);
  shape("M40 69H63V78H40Z", null, "#ad5934", 1.2);
  for (let i = 44; i < 63; i += 3) shape(`M${i} 71v5`, null, "#ad5934");
  c.restore();
}

function string({ c, shape, oval, fade, shade }) {
  c.save();
  const cord = "M114 74Q181 102 295 60";
  shade(4, 4);
  shape(cord, null, "#024333", 4);
  shade(0, 0, "transparent");
  shape(cord, null, "#088171", 2.5);
  c.setLineDash([1.4, 3]);
  shape(cord, null, "#a4f3c987", 2);
  c.setLineDash([]);
  for (const [x, y] of [
    [114, 74],
    [295, 60],
  ]) {
    c.save();
    c.translate(x, y);
    shade(5, 6);
    oval(1, 1, 9, 7, "#4b1909");
    shade(0, 0, "transparent");
    oval(0, -2, 9, 9, fade([-3, -6, 0, 0, -2, 9], "#ffb887", "#fa5a2f", "#cd2914", "#8b1704", "#f74620"), "#851f0b");
    oval(-2.5, -6, 3, 1.4, "#fff3d8");
    c.restore();
  }
  c.restore();
}

function lens({ c, shape, oval, fade, shade }) {
  c.save();
  c.translate(255, 151);
  c.save();
  c.rotate(-0.84);
  const brass = fade([-11, 0, 11, 0], "#552e16", "#f3c57b", "#fffcb4", "#c27d2f", "#6b3c18", "#ffd971", "#5c2b0a");
  shade(11, 8);
  shape("M-6 47H6V74H-6Z", brass, "#513010");
  shape(
    "M-10 67H10Q6 87 12 124Q14 137 0 138Q-14 137 -12 124Q-6 87 -10 67Z",
    fade([-12, 0, 12, 0], "#1a1010", "#824129", "#ba6f41", "#6d3926", "#341911", "#623017", "#25120f"),
    "#38190e",
    1.5,
  );
  shade(0, 0, "transparent");
  shape("M-11 64H11V73H-11ZM-10 78H10V81H-10ZM-12 123H12V129H-12Z", brass, "#472207");
  c.restore();
  c.save();
  c.clip(oval(0, 0, 49, 49));
  // Sample the same chart through the lens, including any paper flecks.
  c.drawImage(c.canvas, 450, 242, 120, 120, -49, -49, 98, 98);
  oval(0, 0, 49, 49, fade([-7, -9, 5, 0, 0, 49], "#ccfff000", "#bcffff33", "#c2f5ea77", "#18779d99", "#052c40bb"));
  shape("M-37 -10Q-29 -35 -6 -37L-9 -29Q-22 -28 -30 -10Z M1 -37L10 -36L8 -30L0 -31Z", "#ffffffb3");
  shape("M20 34Q32 27 36 16", null, "#f4ffff92", 2.4);
  c.restore();
  shade(12, 7);
  oval(0, 0, 51, 51, null, "#372711", 11);
  shade(0, 0, "transparent");
  oval(
    0,
    0,
    51,
    51,
    null,
    fade([-35, -38, 30, 43], "#fff8b5", "#c89141", "#75421a", "#ffee99", "#a45d14", "#552c0b", "#f9db88"),
    8,
  );
  oval(0, 0, 53, 53, null, "#fffac1a1", 1.3);
  oval(0, 0, 48, 48, null, "#47290b", 1.4);
  oval(0, 0, 46.8, 46.8, null, "#e9daaa", 1);
  c.restore();
}

export function threadsGuide() {
  const canvas = document.createElement("canvas");
  canvas.width = 840;
  canvas.height = 560;
  canvas.setAttribute("aria-hidden", "true");
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.lineJoin = "round";
  c.lineCap = "round";
  const p = paint(c);
  chart(p);
  photo(p);
  c.save();
  c.globalCompositeOperation = "source-atop";
  let seed = 137;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 14000; i++) {
    c.fillStyle = i % 2 ? "#fffed835" : "#4526001a";
    c.fillRect(27 + random() * 364, 27 + random() * 229, random() + 0.25, 0.55);
  }
  c.restore();
  string(p);
  lens(p);
  return canvas;
}
