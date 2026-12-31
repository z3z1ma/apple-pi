import { crest } from "./avatar-cloth.js";

// A conservatory overlooking the lake. Each visitor gets one botanical
// specimen, also pressed into the stationery. Its shape is keyed to their
// identity, its pigments to the enamel pin worn by the actual sitter.
const pine = "#183d39",
  ivory = "#fff4ce",
  ochre = "#c98b43";
const pigments = [
  ["#b25257", "#ffae9d", "#fff7da", "#70b5bd", "#b4e1d5", "#fff0bf"],
  ["#bc5025", "#ffab29", "#fff58e", "#3380b4", "#85c8de", "#fef1c9"],
  ["#39427b", "#668ecb", "#c9fcf6", "#243d6a", "#5277a8", "#d1c2ce"],
  ["#972451", "#ed5d67", "#ffdd9c", "#92627a", "#ee9f85", "#ffcf91"],
];
function easel(canvas, person, colors, width, height, scale) {
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.setAttribute("aria-hidden", "true");
  const c = canvas.getContext("2d");
  c.scale(scale, scale);
  c.lineCap = c.lineJoin = "round";
  let s = 17;
  for (const ch of person.id) s = Math.imul(s ^ ch.codePointAt(0), 16777619);
  const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  function at(x, y, k, a, draw) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.scale(k, k);
    draw();
    c.restore();
  }
  function reflect(draw) {
    c.save();
    for (let side = 0; side < 2; side++) {
      draw(side);
      c.translate(width, 0);
      c.scale(-1, 1);
    }
    c.restore();
  }
  function paint(g, stops) {
    stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color));
    return g;
  }
  const wash = (x, y, u, v, ...stops) => paint(c.createLinearGradient(x, y, u, v), stops);
  const glow = (x, y, radius, ...stops) => paint(c.createRadialGradient(x, y, 0, x, y, radius), stops);
  function fill(d, color) {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  }
  function line(d, color, w = 1) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke(new Path2D(d));
  }
  function box(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function oval(x, y, w, h, color, tilt = 0) {
    c.beginPath();
    c.ellipse(x, y, w, h, tilt, 0, 7);
    c.fillStyle = color;
    c.fill();
  }
  const foil = wash(0, 0, width * 0.75, height, "#925123", "#ffe696", "#ba782e", "#ffe8a7", "#9a4b1c", "#ffc15f");
  const petals = [5, 12, 6, 9][colors.brooch] + Math.floor(r() * 3);
  return {
    c,
    r,
    at,
    reflect,
    wash,
    glow,
    fill,
    line,
    box,
    oval,
    foil,
    petals,
    kind: colors.brooch,
    pigment: pigments[colors.brooch],
  };
}
function aloft({ r, kind, at, oval, box, line, fill, wash, glow }) {
  if (kind === 2) {
    box(280, 28, 200, 230, glow(394, 157, 106, "#fffdfca5", "#fce9c300"));
    fill("M399 127A32 32 0 1 0 417 175A34 34 0 0 1 399 127", "#fff6cf");
    for (let i = 0; i < 89; i++) {
      const x = r() * 480,
        y = r() * 188,
        w = 0.3 + Math.pow(r(), 3) * 1.6;
      oval(x, y, w, w, ivory);
    }
  } else {
    const x = 375 + r() * 24;
    box(0, 0, 480, 400, glow(x, 159, 209, "#fffbcd", "#ffde9882", "#ffdb9400"));
    oval(x, 159, 29, 29, "#fffde3");
  }
  if (kind === 3)
    at(86, 168, 0.74, -0.13, () => {
      line("M-7 37L-4 45M7 37L4 45", pine, 2);
      box(-6, 44, 12, 10, "#86553c");
      fill(
        "M-9 38C-12 18 -33 15 -33 -3C-33 -48 33 -48 33 -3C33 15 12 18 9 38Z",
        wash(-33, 0, 33, 0, "#9a343f", "#e16945", "#f19966"),
      );
      fill(
        "M-5 35C-9 14 -21 13 -19 -6Q-19 -29 -4 -36Q-13 -23 -6 1L-2 35Z M5 35C9 14 21 13 19 -6Q19 -29 4 -36Q13 -23 6 1L2 35Z",
        ivory,
      );
    });
  else line("M65 172q7 -4 15 2q2 -7 13 -10 M89 183q7 -3 11 2q2 -5 10 -7 M51 161q5 -4 11 -1q1 -6 8 -7", "#34475d", 1.8);
}
function lake(p) {
  const { r, oval, box, fill, line, wash, pigment, kind } = p;

  box(0, 0, 480, 600, wash(90, 0, 160, 390, pigment[3], pigment[4], pigment[5], "#fbb186"));
  for (let i = 0; i < 52; i++) oval(r() * 480, 80 + r() * 164, 15 + r() * 74, 2 + r() * 6, "#fffeed3b", -0.05);
  aloft(p);
  fill(
    "M0 242L54 199L81 227L113 206L175 249L202 234L252 255L302 191L349 231L394 196L406 209L458 185L480 213V320H0Z",
    "#bb9da084",
  );
  fill("M0 235L32 244L62 238L117 267L138 262L240 290L302 270L344 269L417 217L454 228L480 208V328H0Z", "#94a6a1");
  fill("M0 241L15 253Q37 240 93 266L159 285L211 304L299 302L362 276Q447 262 480 231V355H0Z", "#6d9a90");
  box(0, 301, 480, 200, wash(0, 302, 0, 432, "#fff6d4", "#9bcabc", "#578e91", "#266669"));
  for (let i = 0; i < 80; i++) {
    const y = r() * 108;
    oval(r() * 480, 302 + y, 3 + r() * 23, 0.3 + r(), i % 4 ? "#fff6c696" : "#37757d66");
  }
  fill("M0 282Q76 296 132 320L54 326L0 322Z M340 317L420 287L480 277V319L399 324Z", "#44877c");
  for (let i = 0; i < 20; i++) {
    const pos = r() * 88;
    oval(7 + pos, 277 + pos * 0.35, 4 + r() * 7, 10 + r() * 12, "#4d8172");
    oval(475 - pos, 276 + pos * 0.38, 5 + r() * 6, 11 + r() * 13, "#579583");
  }
  fill("M36 304V282L52 265L67 282V304Z M67 310V292L78 282L91 292V310Z M404 305V282L416 267L430 282V305Z", ivory);
  fill(
    "M31 283L51 262H68L84 283H67L51 269L38 283Z M62 293L78 278H92L103 293H91L78 284L71 293Z M399 282L416 263H430L445 282H430L416 270L405 282Z",
    "#bf6548",
  );
  line("M51 302V290M77 308V301M416 303V288", "#674a40", 5);
  if (kind === 1) {
    line("M380 283V346", pine, 1.6);
    fill("M377 288L377 342H354Q361 311 377 288Z M383 300L402 339H383Z", ivory);
    fill("M380 283L369 287L380 291Z M350 345H409L400 352H357Z", "#ae4832");
    oval(381, 355, 34, 1.6, "#fff8c2");
  }
  if (kind === 2) {
    box(0, 182, 480, 220, wash(0, 181, 0, 398, "#443f7300", "#41457c7b", "#243066d0"));
    for (let i = 0; i < 22; i++) oval(392 + r() * 19, 302 + r() * 80, 3 + r() * 18, 0.8, "#ffe7b784");
    line("M51 302V290M77 308V301M416 303V288", "#ffd978", 5);
  }
  box(0, 0, 480, 440, wash(0, 120, 0, 437, "#ffeeb400", "#ffefb62b", "#fff9c900"));
  box(0, 400, 480, 200, wash(0, 400, 0, 560, "#295652", pine, "#192c32"));
}

// Narrow leads, flecks of amber and coloured panes around the fanlight.
function glass({ reflect, line, wash, fill, foil, box, glow, oval }, style) {
  const lead = "#254c49";
  const arc = "M21 410V198C21 61 117 15 240 15";
  const web = "M0 283Q37 214 52 126C95 125 149 44 170 12L133 0M6 208C9 104 82 45 129 43L126 0M1 86Q75 92 97 -8";
  reflect(() => {
    fill("M0 0H240V15C117 15 21 61 21 198V410H0Z", wash(10, 0, 60, 92, "#194d44", style.coat, "#195650"));
    fill("M0 0H98Q75 92 0 86Z", wash(0, 0, 48, 62, "#10423d", "#3c9080", "#92dbb3"));
    fill(
      "M0 86Q75 92 97 -8L126 0L129 43C82 45 9 104 6 208L0 184Z",
      wash(6, 76, 24, 164, "#c48445", "#ffdd86", "#944728"),
    );
    fill(
      "M6 208C9 104 82 45 129 43Q104 109 52 126Q22 196 6 208Z",
      wash(52, 60, 69, 165, "#458f83", "#99d3a8", "#fff3a7"),
    );
    line("M0 340V194C0 53 127 2 240 1", pine, 20);
    line("M0 340V194C0 53 127 2 240 1", foil, 9);
    line("M0 340V194C0 53 127 2 240 1", "#ffe495", 2);
    line(arc, lead, 10);
    line(arc, foil, 3);
    line(web, lead, 4);
    line(web, "#facb7a", 1.1);
    line("M34 400V211Q37 85 153 46M12 103Q36 114 72 102Q53 74 74 31", "#b486467a", 2);
    line("M6 175L110 4M24 70Q33 101 86 12", lead, 2);
    oval(52, 126, 10, 10, lead);
    oval(52, 126, 7.6, 7.6, glow(50, 123, 10, ivory, style.accent, "#af4a27"));
  });
  fill("M28 274L182 25H207L37 310Z M36 320L220 29H232L38 337Z M287 398L451 145V219L334 400Z", "#fffbd32b");
  box(0, 0, 480, 402, glow(227, 207, 212, "#fff5d5cf", "#fff6ce62", "#fff3b900"));
  box(0, 385, 480, 24, wash(0, 385, 0, 409, "#f3c87c", ochre, "#5d3022", "#a46b3a"));
}

function leaf({ fill, line, wash, at }, x, y, k, a) {
  at(x, y, k, a, () => {
    fill("M0 0Q-39 -40 7 -87Q38 -30 0 0", wash(0, 0, 0, -87, "#143e3d", "#27806b", "#a9c969"));
    fill("M0 0Q3 -37 7 -87Q38 -30 0 0", "#00392e4f");
    line("M0 0Q1 -50 7 -80M2 -26L-11 -47M2 -38L14 -57M3 -49L-5 -61M2 -15L11 -27", "#ffe58072", 1.6);
  });
}
const corollas = [
  "M0 2Q-25 -29 -9 -36Q-4 -39 0 -34C21 -44 18 -10 0 2",
  "M0 2Q-17 -18 0 -43Q16 -19 0 2",
  "M0 2Q-21 -23 -9 -33Q-5 -33 0 -39Q7 -36 12 -30Q15 -26 0 2",
  "M0 3Q-19 -7 -17 -25Q-17 -35 -7 -34Q-2 -41 6 -37Q24 -37 0 3",
];
function bloom({ at, line, fill, oval, glow, wash, petals, pigment, kind }, x, y, k, a) {
  const [low, mid, high] = pigment;
  at(x, y, k, a, () => {
    for (let i = 0; i < petals; i++)
      at(0, 0, i % 2 ? 0.89 : 1, (i * 2 * Math.PI) / petals, () => {
        const petal = corollas[kind];
        fill(petal, wash(3, 0, -6, -36, low, mid, high));
        line(petal, "#fff5bd6e", 1.3);
        line("M-1 -7Q-2 -24 -6 -25M2 -7Q6 -14 6 -26", low + "65", 1.7);
      });
    oval(0, 0, 10, 10, glow(-3, -4, 12, "#ffe25c", "#ff942b", "#7d3326"));
    for (let i = 0; i < 9; i++) oval(7 * Math.sin(i * 0.698), 7 * Math.cos(i * 0.698), 1.6, 2.1, ivory, i * 0.698);
  });
}
function sprig(p, x, y, k, a) {
  const { at, line, r } = p;
  at(x, y, k, a, () => {
    line("M0 0Q-15 -66 1 -110Q8 -168 -23 -202", pine, 5);
    line("M0 0Q-15 -66 1 -110Q8 -168 -23 -202", "#eebe7777", 2);
    for (let i = 0; i < 9; i++) {
      const sign = i % 2 ? 1 : -1;
      leaf(
        p,
        -3 - 4 * Math.cos(i * 0.53),
        -22 - i * 15,
        0.72 + r() * 0.4 - i * 0.032,
        sign * (1.24 + r() * 0.44 - i * 0.085),
      );
    }
    bloom(p, -24, -197, 0.71 + r() * 0.25, r());
    bloom(p, 16, -142, 0.51 + r() * 0.2, r());
    bloom(p, -27, -117, 0.33 + r() * 0.23, r());
  });
}
export function backdrop(canvas, person, colors) {
  const p = easel(canvas, person, colors, 480, 600, 2.5);
  const { r, reflect, c, box, glow, wash } = p;
  c.save();
  if (colors.part === -1) {
    c.translate(480, 0);
    c.scale(-1, 1);
  }
  lake(p);
  glass(p, colors);
  reflect((side) => {
    sprig(p, -18, 482 + side * 54, 1.16, 0.22 + r() * 0.15);
    sprig(p, -16, 598, 1.09, 0.51 + r() * 0.16);
    sprig(p, -12, -11, 0.79 - side * 0.25, 1.86 + side * 0.73);
  });
  if (colors.brooch !== 2) box(0, 0, 480, 455, glow(385, 124, 187, "#fffdd663", "#fff6ab35", "#ffd88600"));
  c.restore();
  box(0, 0, 480, 600, wash(0, 0, 480, 0, "#031f266a", "#25332300", "#fff7cd00", "#542d2600", "#0e28284d"));
  return canvas;
}

// Brass countermark with the same little enamel device as the coat. Use a
// single grapheme, not a code unit, even on non-Latin and compound names.
const initials = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function bookplate(canvas, person, colors) {
  const p = easel(canvas, person, colors, 160, 160, 2);
  const { c, oval, at, wash, foil, line, fill, reflect, glow } = p;
  oval(80, 80, 78, 78, "#53351f");
  oval(80, 79, 77, 77, foil);
  oval(80, 79, 73, 73, pine);
  oval(80, 79, 70, 70, colors.coat);
  oval(80, 79, 69, 69, glow(63, 38, 111, "#fffbc447", "#19372e91", "#0d202cea"));
  for (let i = 0; i < 48; i++)
    at(80, 79, 1, (i * Math.PI) / 24, () => {
      if (i % 4) oval(0, 65, 1, 2.5, ivory);
      else fill("M0 59L3 65L0 68L-3 65Z", foil);
    });
  oval(80, 79, 59, 59, foil);
  oval(80, 79, 57, 57, wash(0, 15, 0, 133, "#2a5852", pine, "#142d35"));
  reflect(() => {
    line("M78 128Q35 126 31 79", foil, 1.7);
    for (let i = 0; i < 5; i++)
      at(80, 79, 1, 0.24 + 0.275 * i, () => {
        oval(1, 50, 4.9, 1.9, foil, -0.4);
        oval(0, 45, 4, 1.7, ivory, 0.73);
      });
  });
  const [first] = initials.segment(person.name.trim() || "✧");
  c.font = "italic bold 78px Georgia,serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#0a1d20";
  c.fillText(first.segment, 79, 81, 77);
  c.fillStyle = wash(71, 30, 79, 110, "#ffcd80", "#fff9ce", "#ffda86");
  c.fillText(first.segment, 78, 78, 77);
  at(80, 132, 0.29, 0, () => crest(c, colors));
  return canvas;
}

// Laid stock for either page, including the writing surface. All the high
// contrast work stays in a narrow margin, outside the reading measure.
export function paper(canvas, person, colors) {
  const p = easel(canvas, person, colors, 480, 520, 2);
  const { c, box, wash, r, line, reflect, oval, fill } = p;
  // Fade the plant as a whole: translucent strokes would build up dark
  // patches behind the type where leaves and petals overlap.
  sprig(p, 470, 551, 1.32, -0.28);
  c.globalCompositeOperation = "destination-in";
  box(0, 0, 480, 520, "#ffffff0e");
  c.globalCompositeOperation = "destination-over";
  box(0, 0, 480, 520, wash(0, 0, 430, 540, "#f8e6be", "#fff0d2", "#fff6df", "#fdf0d0", "#f8e6be"));
  c.globalCompositeOperation = "source-over";
  for (let x = 0; x < 480; x += 30) box(x, 0, 1, 520, "#aa633106");
  for (let y = 0; y < 520; y += 3) box(0, y, 480, 0.65, "#af885408");
  for (let i = 0; i < 3550; i++) box(r() * 480, r() * 520, r() * 2.8 + 0.4, 0.65, i % 3 ? "#80513106" : "#fffadc9e");
  line("M7 7H473V513H7Z", "#9e653d69");
  line("M10 10H470V510H10Z", "#a772462e");
  reflect(() => {
    for (const y of [0, 520]) {
      c.save();
      c.translate(0, y);
      c.scale(1, y ? -1 : 1);
      fill("M7 7V28Q11 11 28 7Z", "#b97839a1");
      line("M7 45Q8 8 45 7M10 35Q10 10 35 10", "#9f602879", 1);
      oval(15, 15, 2.4, 2.4, ochre);
      c.restore();
    }
  });
  return canvas;
}
