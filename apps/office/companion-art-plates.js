import { crest } from "./avatar-cloth.js";

// Five buildings cut twice from one block: a tiny enamel itinerary badge
// and, at the stop itself, the whole landscape surrounding the elevation.
const ink = "#18373a",
  indigo = "#23304b",
  gilt = "#ffce6f",
  paper = "#fff1c6",
  vermilion = "#c84328",
  jade = "#348882";
function block(w, h, scale) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const c = canvas.getContext("2d");
  c.scale(canvas.width / w, canvas.height / h);
  c.lineJoin = c.lineCap = "round";
  const path = (d, color, thick = 0) => {
    const shape = new Path2D(d);
    if (!thick) {
      c.fillStyle = color;
      c.fill(shape);
    } else {
      c.strokeStyle = color;
      c.lineWidth = thick;
      c.stroke(shape);
    }
  };
  const disc = (x, y, r, color) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
  };
  const at = (x, y, k, angle, f) => {
    c.save();
    c.translate(x, y);
    c.scale(k, k);
    c.rotate(angle);
    f();
    c.restore();
  };
  const wash = (x, y, u, v, ...colors) => {
    const g = c.createLinearGradient(x, y, u, v);
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  };
  return { c, canvas, disc, path, at, wash };
}
function library({ path, disc, at, wash }) {
  path("M-63 0V-25H-42A42 42 0 0 1 42 -25H63V0Z", "#b55536");
  disc(0, -25, 43, ink);
  disc(0, -25, 40, jade);
  disc(0, -25, 37, gilt);
  disc(0, -25, 34, wash(0, -59, 0, -25, ink, jade, "#d55739", gilt));
  for (let i = -6; i <= 6; i++) at(0, -25, 1, i * 0.229, () => path("M0 0L-2.5 -25L0 -32L2.5 -25Z", paper));
  disc(0, -25, 10, gilt);
  path("M-39 0V-25H39V0", ink);
  path("M-64 -24H64M-64 -20H64", paper, 2.5);
  for (let x = -30; x <= 30; x += 10) path(`M${x} -16v14`, gilt, 6);
  path("M-17 0V-20H17V0", ink);
  path("M-60 -2V-16M-51 -2V-16M-42 -2V-16M42 -2V-16M51 -2V-16M60 -2V-16", ink, 5);
  path("M-11 0V-15H11V0", paper);
  path("M0 0V-15M-21 -19H21", vermilion, 3);
}
function atelier({ path, at }) {
  path("M39 -22L42 -74H51L54 -22", vermilion);
  path("M42 -65H51M42 -59H51", paper, 3);
  path("M40 -74H53", ink, 3);
  path("M-63 0V-33H63V0", "#cb5831");
  for (const x of [-42, 0, 42])
    at(x, 0, 1, 0, () => {
      path("M-21 -31L-15 -56L21 -31", ink);
      path("M-17 -31L-14 -51L16 -31", gilt);
      path("M-10 -48V-31M-3 -43V-31M4 -38V-31", ink, 2);
      path("M-23 -31L-16 -57L21 -31", ink, 4);
      path("M-17 -57L21 -31", paper, 1.8);
      path("M-17 -26H17V-4H-17Z", ink);
      path("M-13 -21H13V-7H-13Z", gilt);
      path("M-5 -22V-6M5 -22V-6M-14 -15H14", ink, 2.5);
    });
  path("M-19 0V-26H19V0", ink);
  path("M-13 -2V-20H13V-2M-23 -26H23", paper, 4);
  path("M-6 0V-16H6V0", jade);
}
function ops({ path, disc, wash }) {
  disc(0, -35, 35, paper);
  disc(0, -35, 32, wash(-32, -56, 33, -32, "#72cdca", jade, "#25486a", indigo));
  path("M-26 -37Q-26 -68 2 -68Q-11 -63 -11 -37Z", indigo);
  path("M-26 -37Q-26 -68 2 -68Q-11 -63 -11 -37M7 -68Q25 -57 25 -37", gilt, 2);
  path("M-64 0V-25H-37V-35H37V-25H64V0", indigo);
  path("M-37 -35H37M-65 -24H65", gilt, 3);
  path("M-62 -20H62V-3H-62Z", paper);
  for (let i = -5; i <= 5; i++) path(`M${i * 11} -7v-10`, ink, 6);
  path("M-17 0V-20H17V0", indigo);
  path("M-8 -1V-13H8V-1M-20 -20H20", gilt, 3);
  path("M-48 -26L-64 -51M-43 -26L-57 -55", vermilion, 2);
  disc(-60, -53, 5, gilt);
}
function forum({ path, disc }) {
  path("M-50 0V-28H-29V-56H29V-28H50V0", vermilion);
  path("M-41 0V-24H41V0", paper);
  for (let i = -3; i <= 3; i++) path(`M${i * 12} 0V-28`, vermilion, 5);
  for (let i = -2; i <= 2; i++) path(`M${i * 10} -32V-47`, gilt, 6);
  path("M-7 0V-21H7V0", indigo);
  path(
    "M-11 -70Q-18 -55 -48 -58Q-47 -51 -36 -48H36Q47 -51 48 -58Q18 -55 11 -70Z M-25 -43Q-36 -32 -70 -40Q-63 -28 -52 -27H52Q63 -28 70 -40Q36 -32 25 -43Z",
    indigo,
  );
  path("M-48 -58Q-47 -51 -36 -48H36Q47 -51 48 -58M-70 -40Q-63 -28 -52 -27H52Q63 -28 70 -40", gilt, 2);
  path("M-15 -70H15M-53 -24H53", vermilion, 4);
  disc(0, -74, 3, gilt);
  for (const x of [-49, 49]) {
    disc(x, -18, 6, vermilion);
    disc(x, -18, 4, gilt);
  }
}
function gallery({ path, disc, wash }) {
  // The koi block lifted from the gallery's hanging scrolls.
  path("M-60 0V-50Q0 -19 60 -50V0", wash(-58, -36, 53, 0, jade, ink, jade));
  for (let i = -5; i <= 5; i++) path(`M${i * 10} -1v-${26 + i * i * 0.5}`, gilt, 2);
  path("M-67 -53Q0 -16 67 -53", ink, 12);
  path("M-67 -53Q0 -16 67 -53", paper, 7);
  path("M-60 -43Q0 -13 60 -43", gilt, 2);
  path("M-13 0V-28H13V0", ink);
  path("M-9 -1V-21H9V-1", paper, 3);
  path("M-34 -52Q6 -96 33 -66Q35 -55 17 -56Q-6 -66 -34 -52L-39 -65L-25 -58L-29 -44Z", paper);
  path("M-31 -54Q-10 -76 2 -70Q8 -78 14 -71Q23 -73 30 -65Q17 -56 3 -63Q-12 -65 -31 -54", vermilion);
  disc(23, -64, 2, ink);
}
const views = {
  library: [library, "#417e8e", "#ffc990", "#cf4f25"],
  atelier: [atelier, "#36799e", "#fff1a9", "#fff9ce"],
  ops: [ops, "#191d45", "#546a99", "#fff6c6"],
  forum: [forum, "#a33945", "#ffac67", "#ffdfa6"],
  gallery: [gallery, "#2196a0", "#b6ebcd", "#ffb85e"],
};
function landscape(p, place) {
  const { disc, path, wash, at } = p;
  const [hall, sky, haze, sun] = views[place];
  path("M-530 -110H210V40H-530Z", wash(0, -110, 0, -8, sky, haze));
  disc(-43, -70, 18, sun);
  if (place === "ops") {
    disc(-35, -76, 16, "#292e57");
    for (let i = 0; i < 62; i++)
      at(((i * 149) % 370) - 195, -12 - ((i * 69) % 93), i % 4 ? 0.45 : 1, 0, () =>
        path("M0 -4L1 -1L4 0L1 1L0 4L-1 1L-4 0L-1 -1Z", paper),
      );
  } else {
    for (let i = 0; i < 31; i++)
      at(((i * 151) % 470) - 293, -27 - ((i * 79) % 77), 0.5 + (i % 7) * 0.14, 0, () =>
        path("M-26 0Q-6 -4 12 -2L45 -1Z", "#fff9d282"),
      );
    path("M66 -74q6 -3 10 1q2 -6 11 -7M80 -66q4 -3 9 -1q3 -5 9 -5M-110 -61q7 -5 14 2q5 -7 12 -5", ink, 1.8);
  }
  path(
    "M-310 2L-241 -42L-227 -40L-165 -79L-136 -52L-114 -69L-65 -28L-20 -55L24 -27L51 -37L65 -33L122 -78L188 -23V15H-310Z",
    "#54415e5e",
  );
  path("M-180 -70L-165 -79L-136 -52L-170 -70L-167 -66Z M99 -60L122 -78L148 -56L124 -67L127 -61L116 -68Z", "#fff3d480");
  path("M-290 0Q-230 -74 -150 -27L-126 -40L-63 -12L-25 -24L64 -9L123 -51L150 -37L197 -76V14H-290Z", "#1145538c");
  hall(p);
  path("M-195 10V-24Q-116 -23 -66 -4L-56 -8L-42 0H42L62 -5L83 -1L175 -49V10Z", ink);
  path("M-250 6H212V40H-250Z", wash(0, 6, 0, 31, jade, ink));
  for (let i = 0; i < 24; i++)
    path(`M${((i * 67) % 250) - 120} ${8 + ((i * 13) % 24)}h${5 + (i % 5) * 7}`, i % 3 ? "#fcdf9e8c" : "#ffecd9", 1.4);
}
function compass({ disc, at, path, wash }) {
  disc(0, 0, 72, wash(0, -70, 0, 75, paper, gilt, "#c28a4d"));
  disc(0, 0, 57, ink);
  disc(0, 0, 54, paper);
  for (let i = 0; i < 8; i++)
    at(0, 0, i % 2 ? 0.65 : 1, (i * Math.PI) / 4, () => {
      path("M0 -59L14 0H-14Z", ink);
      path("M0 -59L14 0H0Z", jade);
    });
  at(0, 0, 1, 0.44, () => {
    path("M0 -65L12 1L0 65L-12 1Z", indigo);
    path("M0 -65L12 1H-12Z", vermilion);
    path("M0 -65L12 1L0 65Z", "#fff1bd65");
  });
  disc(0, 0, 10, gilt);
  disc(0, 0, 6, ink);
}
export function stamp(place, size = 40) {
  const p = block(160, 160, size / 80);
  const { canvas, c, disc, at, path, wash } = p;
  canvas.style.width = canvas.style.height = size + "px";
  c.translate(80, 80);
  const brass = wash(-60, -70, 51, 63, "#b47531", "#fff9c2", "#c58932", "#ffec9c", "#98501f");
  disc(0, 0, 80, "#72402a");
  disc(0, 0, 78, brass);
  disc(0, 0, 74, ink);
  if (size >= 40) for (let i = 0; i < 48; i++) at(0, 0, 1, (i * Math.PI) / 24, () => path("M0 69V71", gilt, 2));
  disc(0, 0, 67, brass);
  disc(0, 0, 64, paper);
  c.clip();
  if (!place) compass(p);
  else at(0, 34, 1, 0, () => landscape(p, place));
  return canvas;
}
function standard(p, style) {
  const { path, disc, at, c } = p;
  path("M-86 3V-80", ink, 3);
  disc(-86, -81, 4, ink);
  disc(-86, -81, 3, gilt);
  path("M-85 -77Q-100 -83 -136 -67L-120 -60L-127 -45Q-97 -54 -85 -50Z", gilt);
  path("M-87 -75Q-102 -81 -131 -67L-117 -60L-123 -48Q-97 -56 -87 -52Z", style.coat);
  at(-102, -65, 0.13, 0, () => crest(c, style));
  path("M-86 -48Q-92 -51 -114 -43L-108 -39L-112 -35Q-99 -42 -86 -40Z", vermilion);
}
export function panorama(place, style) {
  const p = block(720, 130, 2);
  const { canvas, c, path, disc, at, wash } = p;
  c.translate(515, 101);
  landscape(p, place);
  standard(p, style);
  for (let i = 0; i < 26; i++)
    at(i % 2 ? 78 + i * 5 : -105 - i * 7, 8, 0.58 + (i % 7) * 0.14 + i * 0.042, 0, () => {
      path("M-12 -12L-5 -25L-10 -24L-3 -36L-7 -35L0 -55L7 -33L3 -35L10 -20L5 -23L14 -10L2 -12V1H-2V-13Z", ink);
      path("M0 -54L-7 -35L-3 -36L-10 -24L-5 -25L-12 -12L-3 -18Z", "#548c68");
    });
  path("M-520 32V-28L-260 -27L-94 4L-31 23L-6 30L88 14L118 0L210 -29V32Z", ink);
  for (let i = 0; i < 109; i++) {
    const x = 71 + ((i * 31) % 135);
    disc(x, 38 - ((x - 60) * 0.31 + ((i * 17) % 25)), 1 + (i % 3), ["#ffb454", "#e55730", "#ffde99", "#8cac6e"][i % 4]);
  }
  path("M-516 -103H-96V31H-516Z", wash(-337, 0, -122, 0, "#11332f", "#163d36ef", "#112d30ab", "#1b2a2900"));
  return canvas;
}
