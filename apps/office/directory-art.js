import { appearance, wardrobe } from "./avatar.js";
import { crest } from "./avatar-cloth.js";

// Painted miniatures, not screenshots. Use the very same sitter and dyes as
// the portrait opposite their journal without starting another 3D scene.
const ink = "#302538",
  pine = "#184840",
  ivory = "#fff5d6",
  brass = "#bc7d37",
  gold = "#ffda81";
function plate(width, height, w, h) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = width * 2;
  canvas.height = height * 2;
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  const c = canvas.getContext("2d");
  c.scale(canvas.width / w, canvas.height / h);
  c.lineCap = c.lineJoin = "round";
  function at(x, y, a, sx, sy, fn) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.scale(sx, sy);
    fn();
    c.restore();
  }
  function mirror(fn) {
    fn(1);
    at(w, 0, 0, -1, 1, () => fn(-1));
  }
  function line(d, color, t = 1) {
    c.strokeStyle = color;
    c.lineWidth = t;
    c.stroke(new Path2D(d));
  }
  function fill(d, color) {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  }
  function oval(x, y, rx, ry, color, angle = 0) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, angle, 0, 2 * Math.PI);
    c.fillStyle = color;
    c.fill();
  }
  function shade(x, y, u, v, ...colors) {
    const g = c.createLinearGradient(x, y, u, v);
    colors.forEach((s, i) => g.addColorStop(i / (colors.length - 1), s));
    return g;
  }
  const foil = shade(0, 0, w, h, "#925225", "#fff0ac", "#c78836", "#ffe399", "#9b5325");
  return { canvas, c, at, mirror, line, fill, oval, shade, foil, detail: width > 65 };
}
function mount({ oval, c, detail, foil, at, shade, mirror, fill, line }, s) {
  oval(80, 80, 80, 80, "#6e3c26");
  oval(80, 80, 78.6, 78.6, foil);
  oval(80, 80, 75.8, 75.8, pine);
  if (detail) for (let i = 0; i < 72; i++) at(80, 80, (i * Math.PI) / 36, 1, 1, () => oval(0, 73.5, 0.85, 1.25, ivory));
  oval(80, 80, detail ? 71.8 : 73.3, detail ? 71.8 : 73.3, foil);
  oval(
    80,
    80,
    detail ? 70.5 : 72,
    detail ? 70.5 : 72,
    shade(90, 10, 71, 135, ["#71b49d", "#749aa6", "#9a899e", "#de8976"][s.brooch], ivory, gold),
  );
  c.clip();
  if (detail)
    mirror(() => {
      line("M39 130Q8 95 29 53", "#80613680", 1.2);
      for (let i = 0; i < 6; i++)
        at(76, 80, 0.42 - i * 0.18, 1, 1, () => {
          oval(-57, -4, 2.7, 6, ivory, 0.55);
          oval(-49, -2, 2.3, 5, "#d6ad5f", -0.74);
        });
      fill("M30 42Q34 39 34 34Q34 39 38 42Q34 44 34 50Q33 44 30 42", ivory);
    });
}
function shoulders(p, s) {
  const { mirror, line, fill, oval, detail, at, c } = p;
  fill("M22 161Q24 126 57 122L70 114H90L103 122Q136 126 138 161", s.coat);
  fill("M66 112H94L98 124L80 145L62 124Z", s.skin);
  fill("M66 112H94L95 125Q80 134 65 126Z", "#85352361");
  if (s.outfit > 1) {
    fill("M59 119L80 131L101 119L80 157Z", ivory);
    fill("M72 129L88 129L84 135L86 149L80 156L74 149L76 135Z", s.accent);
    mirror(() => {
      fill("M61 118L48 128L54 131L49 135L80 157Z", "#ffffff39");
      line("M61 119L80 157", s.accent, 2);
    });
  } else if (s.outfit === 0) {
    mirror(() => {
      fill("M80 144Q38 126 47 113Q50 106 61 109Q58 128 80 137Z", s.accent);
      line("M51 117Q54 126 72 136V155", ivory, 2);
    });
  } else {
    line("M58 123Q80 151 102 123M41 145H119", s.accent, 5);
    line("M40 140H120", ivory, 1.2);
  }
  if (detail) {
    mirror(() => line("M37 132Q40 127 50 126M41 134L50 130M46 135L51 134", "#fff3c666", 1.3));
    at(80 + 26 * s.part, 134, 0, -s.part * 0.088, 0.088, () => crest(c, s));
  } else oval(80 + 26 * s.part, 134, 5, 5, gold);
}
const back = [
  "M36 88Q21 55 40 42Q30 37 33 24Q48 32 78 21C116 8 140 46 123 89Z",
  "M31 111Q18 21 80 21Q142 21 129 111Q104 122 80 113Q53 121 31 111",
  "M39 86Q25 28 80 24Q135 28 121 86Z",
  "M34 120Q15 113 27 91Q15 71 32 56Q28 35 53 33Q70 14 90 24Q125 20 125 46Q142 52 134 76Q148 92 131 103Q135 122 109 126L76 108Q54 130 34 120",
  "M40 86Q26 24 75 24Q99 16 117 33Q141 38 137 86Q136 110 148 118Q118 124 116 89Z",
  "M38 88Q23 62 37 45L32 39L43 37Q42 25 70 24L63 17L83 22Q101 18 110 31Q132 36 126 59L133 60L122 85Z",
];
const fringe = [
  "M36 78L33 53Q60 50 91 27L124 52L122 80L109 60L101 51Q84 68 55 58L62 54L47 56Z",
  "M35 109Q29 34 68 27H91Q131 32 126 109L112 119Q124 85 111 62L95 61L91 48L89 62L67 61L65 53L61 62H49Q38 86 48 119Z",
  "M40 77Q31 35 80 27Q132 36 119 78Q112 53 89 43Q79 58 51 60Z",
  "M33 108Q19 75 46 47Q80 8 116 42Q143 76 120 114Q113 99 119 81Q107 76 109 60Q94 61 82 48Q70 65 56 59Q56 73 43 79Q52 97 33 108",
  "M38 79Q27 49 58 32Q109 11 120 53V80Q112 57 99 51Q67 45 47 64Z",
  "M37 80Q28 38 61 32Q112 14 124 60L122 82L110 57L98 61L96 54L89 60L74 52L53 62L55 55L46 59Z",
];
function locks(p, s) {
  const { fill, oval, line, detail, mirror } = p;
  if (s.cut === 2) {
    oval(87, 26, 23, 14, s.hair);
    if (detail) line("M73 21Q82 14 92 16M79 21Q89 17 100 20", "#ffe5b16e", 1.7);
    line("M64 30L111 23", gold, 2.2);
    oval(111, 23, 3.6, 3.6, s.accent);
  }
  fill(fringe[s.cut], s.hair);
  fill("M39 50Q59 19 97 31Q64 31 39 50", "#ffdfab36");
  line("M49 47Q60 37 76 35M51 50L65 43", "#ffe9b453", 2.4);
  if (detail) {
    if (s.cut === 3)
      mirror(() => line("M34 57Q26 67 33 78Q24 90 34 103M37 61Q32 67 38 79Q32 86 36 92", "#ffd69639", 2));
    if (s.cut === 4) line("M119 42Q132 51 130 77Q127 95 137 111M122 54Q126 61 126 81", "#f8c98649", 2);
    if (s.cut === 1) mirror(() => line("M39 57Q32 78 40 104M42 69L41 84", "#ffebbc37", 1.7));
    line("M50 52Q78 48 91 32M63 52Q82 46 93 33M95 33Q111 36 118 53M100 39L108 45", "#261b315a", 1.2);
    line("M52 42L62 37M67 35L71 34", "#fff3cd75", 1.8);
  }
  if (s.accessory === 3) {
    const x = 80 + 39 * s.part;
    p.at(x, 53, 0, -s.part, 1, () => {
      line("M-10 -4L10 4", s.accent, 3.3);
      line("M-10 4L10 -4", gold, 3.3);
      oval(9, 4, 2.5, 2.5, gold);
      oval(9, -4, 2.5, 2.5, gold);
      oval(0, 0, 5.2, 5.2, gold);
      oval(0, 0, 3.4, 3.4, ivory);
    });
  }
  if (s.accessory === 4) {
    fill("M111 49A10 10 0 1 1 119 62A8 8 0 1 0 111 49", gold);
    oval(122, 47, 4.9, 4.9, s.accent);
    oval(118, 53, 4.2, 4.2, ivory);
  }
  if (s.accessory === 1) {
    line("M29 85C24 1 136 1 131 85", ink, 5);
    mirror(() => {
      oval(29, 82, 11, 19, ink);
      oval(26, 82, 7, 15, s.accent);
      oval(24, 82, 2, 6, gold);
    });
  }
}
function eyes({ oval, mirror, line, at, fill, detail }, s) {
  const f = s.features;
  mirror(() => {
    at(80 - f.eyeSpan * 0.27, 81, f.eyeTilt, f.eyeWidth, 0.75 + s.eyeHeight * 0.28, () => {
      oval(0, 1, 10, 9, ivory);
      oval(1, 0, 7 * f.iris, 9, s.eye);
      oval(1, -1, 5.2, 7, ink);
      oval(-1, -4, 2.5, 2.5, "#fff");
      if (detail) oval(3.5, 4, 1.3, 1.3, ivory);
      fill("M-12 -6L-9 -6Q1 -16 10 -3Q3 -10 -10 -4Z", ink);
      line(
        ["M-8 -14Q-4 -18 7 -15", "M-9 -14L-4 -17L6 -16", "M-8 -15Q0 -18 7 -13", "M-8 -13Q-4 -17 6 -17"][f.brow],
        s.brow,
        2.9,
      );
    });
    oval(52, 94, 8.3, 4.7, "#e455544f");
    if (detail) line("M48 95L50 92M52 95L54 92M56 95L58 92", "#ac473766", 1.2);
  });
  if (f.curl > 0.74) oval(111, 100, 1.5, 1.5, "#6c3435b0");
  if (s.accessory === 2) {
    mirror(() => {
      const rim = ["#6d3f36", "#302743", "#a6672c"][f.frame];
      const d = [
        "M43 81A17 14 0 1 0 43 80.9",
        "M43 81Q43 69 52 69H68Q77 69 77 81Q77 93 68 93H52Q43 93 43 81",
        "M43 81A17 16 0 1 0 43 80.9",
      ][f.frame];
      fill(d, "#ffedce20");
      line(d + "M34 77L43 81M77 81Q79 79 83 81", rim, f.frame === 1 ? 3.3 : 2.5);
      oval(43, 79, 1.6, 1.6, gold);
      line("M48 77Q51 72 56 72", "#fff9debe", 2.2);
    });
  }
}
function sitter(p, s) {
  const { oval, line, fill, at, mirror, shade } = p;
  if (s.cut === 4) {
    fill("M80 25Q54 9 58 18Q56 28 80 29Q105 27 102 18Q105 8 80 25", s.accent);
    oval(80, 21, 5, 5, gold);
  }
  fill(back[s.cut], s.hair);
  if (p.detail) fill(back[s.cut], shade(70, 18, 77, 102, "#ffc5872b", "#35153108", "#210d2977"));
  shoulders(p, s);
  mirror(() => {
    oval(40, 86, 8, 11, s.skin);
    oval(39, 86, 4, 6, "#8b382b59");
    oval(39, 96, 3.4, 3.4, gold);
  });
  const face = "M39 77Q39 35 80 35Q121 35 121 77C121 107 96 124 80 124C64 124 39 107 39 77";
  fill(face, s.skin);
  fill(face, shade(80, 45, 80, 123, "#74302975", "#ffeed415", "#ffeecf18", "#943c384a"));
  eyes(p, s);
  line("M78 94Q80 97 83 94", "#8f453789", 2.4);
  at(80, s.smile * 0.275, 0, s.features.lips, 1, () => {
    line("M-8 -1Q-2 5 8 -1", "#853b39", 2.7);
    line("M-3 4L1 4", "#ffecd288", 1.7);
  });
  locks(p, s);
}
export function miniature(person, size = 44) {
  const s = wardrobe(appearance(person.id, person.style));
  const p = plate(size, size, 160, 160);
  mount(p, s);
  p.at(80, 81, (s.lean - 0.5) * 0.15, -s.part, 1, () => {
    p.c.translate(-80, -81);
    sitter(p, s);
  });
  return p.canvas;
}
export function ornament(width = 260, height = 43) {
  const { canvas, mirror, line, oval, fill, at, foil } = plate(width, height, 300, 50);
  mirror(() => {
    line("M3 26H40M7 29H23M25 27Q43 25 65 16Q81 11 96 24Q108 34 128 30", brass, 1.4);
    line("M20 26Q47 25 67 15T102 21Q119 37 129 25C137 14 123 12 123 20Q123 24 128 21", pine, 1.4);
    fill(
      "M29 25Q31 9 47 15Q42 23 29 25M44 22Q50 6 64 8Q61 15 44 22M52 22Q65 16 74 25Q61 27 52 22M92 16Q102 5 115 13Q109 20 92 16",
      pine,
    );
    fill("M37 25Q44 23 59 31Q49 35 37 25M69 13Q74 4 87 8Q79 15 69 13M96 26Q110 30 112 40Q100 38 96 26", brass);
    line("M59 29Q76 39 85 29Q96 20 87 17Q80 16 81 23", pine, 1.4);
    for (const [x, y] of [
      [4, 26],
      [77, 31],
      [87, 22],
      [115, 23],
      [27, 19],
    ])
      oval(x, y, 2.1, 2.1, "#9b3e28");
    fill("M122 29Q139 26 143 36Q135 41 122 29", pine);
  });
  for (let i = 0; i < 8; i++)
    at(150, 24, (i * Math.PI) / 4, 1, 1, () => {
      fill("M0 0Q-10 -10 0 -22Q10 -10 0 0", "#963b28");
      line("M0 -4V-15", foil, 1.5);
    });
  oval(150, 24, 7, 7, foil);
  oval(150, 24, 4.5, 4.5, pine);
  oval(149, 23, 1.5, 1.5, ivory);
  return canvas;
}
