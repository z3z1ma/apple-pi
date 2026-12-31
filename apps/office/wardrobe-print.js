import { bolt, crest } from "./avatar-cloth.js";

// A gilded pier glass. The fitting room, its WebGL sitter and a print
// all use the same 3:4 crop; zooming never changes the artist's framing.
const ivory = "#fff2cb",
  gold = "#d8a75c",
  teal = "#154644",
  dark = "#142e31";
const glass = "M29 763V257 C29 128 138 30 300 30S571 128 571 257V763Q571 773 558 773H42Q29 773 29 763Z";
function table(canvas) {
  canvas.width = 1200;
  canvas.height = 1600;
  const c = canvas.getContext("2d");
  c.scale(2, 2);
  c.lineCap = c.lineJoin = "round";
  let n = 3921;
  const r = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
  function gradient(g, stops) {
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    return g;
  }
  const blend = (x, y, u, v, ...stops) => gradient(c.createLinearGradient(x, y, u, v), stops);
  const glow = (x, y, size, ...stops) => gradient(c.createRadialGradient(x, y, 0, x, y, size), stops);
  function at(x, y, sx, sy, angle, draw) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(sx, sy);
    draw();
    c.restore();
  }
  function twins(draw) {
    at(0, 0, 1, 1, 0, draw);
    at(600, 0, -1, 1, 0, draw);
  }
  function line(d, color, w = 1) {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.stroke(new Path2D(d));
  }
  function fill(d, color) {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  }
  function box(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function oval(x, y, w, h, color, a = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, 7);
    c.fill();
  }
  const foil = blend(0, 0, 380, 800, "#8b4b26", "#ffe9a3", "#c7813c", "#ffe4a0", "#a15427", "#fbb962", "#ffe69b");
  return { c, r, blend, glow, twins, at, line, fill, box, oval, foil };
}

// The horizon is seen through ground glass. Keep the contrast low in
// the middle of the frame, especially behind hair and pale fabrics.
function city({ r, blend, glow, box, oval, fill, line }) {
  box(0, 0, 600, 620, blend(65, 0, 152, 610, "#82b7bb", "#f4d9b1", "#ffedc2", "#e8ad7d", "#9a6e65"));
  box(0, 0, 600, 620, glow(446, 292, 370, "#fff9cc", "#ffdf9e70", "#ffc97900"));
  for (let i = 0; i < 70; i++) {
    const x = r() * 600,
      y = 208 + r() * 190;
    oval(x, y, 20 + r() * 99, 2 + r() * 7, "#fff9d346", -0.03);
  }
  oval(444, 292, 37, 37, "#fffde2");
  fill("M0 400L50 315L90 341L146 281L254 376L398 298L479 360L570 248L600 330V590H0Z", "#dda99177");
  for (let i = 0; i < 27; i++) {
    const x = i * 25 - 14,
      y = 367 + r() * 77,
      w = 21 + 16 * r();
    box(x, y, w, 147, "#bd8f805c");
    fill(`M${x - 1} ${y}l${w * 0.58} ${-r() * 29}L${x + w + 2} ${y}Z`, "#a979715c");
  }
  for (let i = 0; i < 12; i++) {
    const x = i * 52 - 16,
      y = 402 + r() * 62;
    box(x, y, 54, 145, blend(x, y, x + 56, y, "#c08069", "#e4ad82"));
    fill(`M${x - 3} ${y}l12 -16h36l10 16Z`, "#a77168");
    box(x + 4, y - 18, 6, 16, "#a77168");
    for (let j = 0; j < 12; j++)
      box(x + 5 + (j % 4) * 12, y + 9 + Math.floor(j / 4) * 22, 5, 10, r() > 0.4 ? "#93596078" : "#fff0b3ac");
  }
  fill("M113 468V345H108Q112 329 129 321L133 292L137 321Q154 329 158 345H153V432L170 455Z", "#9b6f6a");
  line("M119 348V390M128 348V390M137 348V390M146 348V390", "#ffda92", 4);
  box(0, 0, 600, 590, blend(0, 120, 0, 600, "#ffd98f12", "#ffe8c14d", "#fff0ce65", "#ffd5a73f"));
}
function windowPane({ twins, line, box, fill, blend, glow, r, oval }) {
  const mullion = "#925a445e";
  twins(() => {
    line("M95 555V257C95 160 166 83 300 83 M81 555V257C81 153 159 69 300 69", mullion, 5);
    line("M185 554V229H68 M76 236H192V554 M115 416H186", mullion, 4);
    line("M186 229Q205 133 300 133M71 247Q142 238 170 115 Q217 128 255 158 M300 231L189 117", "#97684b69", 3);
    line("M140 504V244 M119 199Q158 174 164 148 M112 196Q102 182 145 144", "#fff5c980", 2);
  });
  line("M165 229H435M300 76V212", mullion, 4);
  fill("M44 328L253 30H333L42 455Z M551 328L387 548H347L565 253Z", "#fffcdb42");
  box(60, 12, 470, 560, glow(300, 290, 263, "#fff6cc", "#fff1cf9a", "#fff2c400"));
  for (let i = 0; i < 85; i++) {
    const x = 60 + 480 * r(),
      y = 173 + r() * 378;
    oval(x, y, 1 + r() * 2, 1 + r() * 2, "#fffedaaf");
  }
  box(0, 508, 600, 111, blend(0, 505, 0, 620, "#ffdc9f", "#cb8e65", "#a36852", "#e1a565", "#945d41"));
  box(0, 518, 600, 86, blend(0, 518, 0, 604, "#75493f", "#ba7755", "#965740"));
  for (let x = 10; x < 600; x += 97) {
    box(x, 531, 86, 59, "#e0a263");
    box(x + 3, 532, 80, 55, "#92513a");
  }
  box(0, 515, 600, 4, "#844637");
  box(0, 603, 600, 5, "#673732");
}

function floor({ box, blend, line, oval, at, glow, fill }) {
  box(0, 611, 600, 189, blend(0, 612, 0, 796, "#9e5e40", "#d18b55", "#844839", "#452932"));
  for (let x = -7; x <= 7; x++) line(`M${300 + x * 53} 612L${300 + x * 124} 795`, "#69313477", 2);
  for (const y of [630, 660, 705, 761]) {
    box(0, y, 600, 2, "#622f3077");
    box(0, y + 2, 600, 2, "#ffcd745c");
  }
  fill("M124 613H364L599 782H236Z", "#fff17d23");
  oval(300, 716, 253, 55, "#3218208c");
  at(300, 712, 1, 0.222, 0, () => {
    for (const [d, color] of [
      [253, "#522d25"],
      [250, gold],
      [245, teal],
      [234, gold],
      [231, teal],
      [209, "#deb070"],
      [204, "#14625d"],
      [201, "#c89b66"],
      [195, "#b47251"],
    ])
      oval(0, 0, d, d, color);
    for (let i = 0; i < 76; i++)
      at(0, 0, (Math.PI * 2) / 76, 1, (i * Math.PI) / 38, () => fill("M0 213L68 220L0 228L-68 220Z", "#edc384"));
    oval(0, 0, 193, 193, glow(20, -4, 202, "#f6c587", "#e5a468", "#cd8655"));
  });
  at(302, 722, 1, 0.122, 0, () => oval(0, 0, 155, 155, glow(0, 0, 155, "#4c262b7f", "#30162000")));
}

function salon(p) {
  p.c.save();
  p.c.clip(new Path2D(glass));
  city(p);
  windowPane(p);
  floor(p);
  velvet(p);
  p.c.restore();
}
export function mirror(canvas) {
  const p = table(canvas);
  p.box(0, 0, 600, 800, p.blend(0, 0, 210, 678, teal, dark, "#256560", dark));
  salon(p);
  brass(p);
  return canvas;
}
function velvet({ twins, fill, blend, line, oval, foil, at }) {
  twins(() => {
    fill("M26 10H217Q215 117 172 196Q142 293 81 352L143 675Q102 724 6 714V20Z", "#371e2440");
    const fall = "M13 16H204C172 121 193 230 73 348C68 456 129 532 129 666Q78 703 15 678Z";
    fill(fall, blend(0, 210, 114, 275, "#10262c", "#155254", "#2c746b", "#125752", "#133c3a"));
    fill(
      "M47 342Q45 500 30 685Q2 661 14 633L9 80L88 13Q72 267 47 342",
      blend(16, 212, 69, 217, "#143334", "#316f68", "#123734", "#1c4545"),
    );
    fill(
      "M57 349C100 257 80 216 164 57C129 189 143 239 57 349M63 354C67 446 76 604 54 690L83 686Q99 531 63 354",
      "#101d2e82",
    );
    fill(
      "M58 357Q58 544 43 685Q29 696 27 677Q54 513 58 357 M71 370Q76 473 120 665L111 678Q107 566 71 370",
      "#73aa8b59",
    );
    line("M104 55Q108 240 50 332M58 343C98 219 115 215 163 48M65 333C161 195 152 154 171 87", "#6fb39751", 6);
    line("M68 343C174 191 156 145 177 81 M64 358Q103 578 94 685", "#092c308c", 7);
    line("M200 12C165 110 187 228 71 346C64 452 128 528 126 664Q74 699 9 674", foil, 4);
    line("M190 23C155 115 180 224 63 346 M75 427Q116 577 117 660Q77 685 9 666", "#f7ca7e", 1.4);
    for (let i = 0; i < 14; i++) {
      const x = 36 + i * 6.6,
        y = 685 - (x - 46) ** 2 * 0.0026;
      line(`M${x} ${y}l1 6`, gold, 3);
    }
    for (let i = 0; i < 3; i++) line(`M20 ${347 + i * 5}Q60 ${359 + i * 5} 82 ${333 + i * 5}`, foil, 3.7);
    line("M68 344Q72 390 94 403 M78 342Q110 362 117 386", "#ac7135", 4);
    line("M68 344Q72 390 94 403 M78 342Q110 362 117 386", "#feda8a", 1.6);
    for (const [x, y, k] of [
      [95, 402, -0.28],
      [117, 386, -0.14],
    ])
      at(x, y, 0.86, 0.86, k, () => {
        oval(0, 0, 8, 9, foil);
        fill("M0 4Q9 12 13 51Q3 59 -13 53Q-9 12 0 4", blend(-13, 0, 13, 0, "#884420", "#f9be65", "#ffe5a0", "#a85622"));
        line("M-9 15H9M-9 18H9", "#7e4827", 2);
        for (let i = -3; i <= 3; i++) line(`M${i * 1.3} 23L${i * 3.3} 53`, "#85412298");
      });
  });
}

// Gilt camellias chased into the two shoulders and the low rail.
function blossom({ at, fill, line, oval, blend }, x, y, size, angle) {
  at(x, y, size, size, angle, () => {
    oval(0, 0, 24, 24, "#431e1c6c");
    for (let i = 0; i < 11; i++) {
      const k = i < 6 ? 1 : 0.65;
      at(0, 0, k, k, i * 1.092, () => {
        const petal = "M0 0C-6 -1 -19 -11 -11 -20Q-6 -27 1 -24C17 -30 17 -7 0 0Z";
        fill(petal, blend(-10, -3, 5, -27, "#892f29", "#e86643", "#f49155", "#ffd895"));
        line(petal, "#fab75d", 1.1);
        line("M-3 -1Q-13 -14 -5 -21", "#ffd692", 1.6);
      });
    }
    oval(0, 0, 8, 8, "#953725");
    for (let i = 0; i < 8; i++) oval(5 * Math.sin(i * 2.4), 5 * Math.cos(i * 2.4), 1.9, 2.6, ivory, i * 2.4);
    oval(0, 0, 2.8, 2.8, gold);
  });
}
function brass(p) {
  const { twins, foil, line, oval, fill, at, blend } = p;
  line(glass, "#240f1b", 26);
  line(glass, foil, 22);
  line(glass, "#67331c", 17);
  line(glass, blend(0, 8, 470, 617, "#db9955", "#5c291b", "#a25e33", "#512d24", "#723219"), 14);
  line(glass, foil, 9);
  line(glass, "#f4b45e", 4);
  line(glass, "#fff2bd", 1.5);
  twins(() => {
    line("M11 780V14H300 M9 780Q15 789 26 789H300", foil, 2);
    line("M19 178Q65 38 252 15 M35 15Q28 34 17 35 M62 13C127 96 195 11 124 25C85 34 137 67 135 42", foil, 3);
    line("M22 35C132 74 51 149 32 104C20 68 79 75 51 106 M22 143Q63 228 115 87", "#deaf63", 2);
    fill("M22 172Q-5 111 42 137Q34 162 22 172M43 23Q95 57 105 17Q62 10 43 23", "#427c63");
    line("M22 172L30 145M52 22L96 22", foil, 1.8);
    for (let i = 0; i < 7; i++) oval(23 + 13 * i, 170 - i * 28 + i * i * 1.3, 2, 2, ivory);
    for (let i = 0; i < 10; i++)
      at(18, 273 + i * 48, 1, 1, 0, () => {
        fill("M0 -12L4 0L0 12L-4 0Z", foil);
        oval(0, 23, 1.6, 1.6, gold);
      });
    blossom(p, 67, 63, 0.97, -0.3);
    blossom(p, 97, 47, 0.54, 0.9);
  });
  line("M235 27Q257 15 300 26Q342 13 365 26M240 21Q278 56 300 19Q323 56 360 21", foil, 2);
  blossom(p, 300, 24, 0.87, 0.26);
}

function mount(p) {
  const { c, box, line, blend, oval, fill, twins, at, r } = p;
  box(0, 0, 600, 800, blend(30, 20, 502, 812, "#e7c381", "#fff1c9", "#f2dfb5", "#ffefcc", "#e0b672"));
  for (let i = 0; i < 3300; i++) {
    const x = r() * 600,
      y = r() * 800;
    box(x, y, r() * 2 + 0.4, 0.8, i % 2 ? "#61482919" : "#fff6d778");
  }
  line("M12 12H588V788H12ZM17 17H583V783H17Z", "#a87538", 1.4);
  line("M24 24H576V776H24Z", "#a8753870");
  twins(() => {
    for (const y of [0, 800])
      at(0, y, 1, y ? -1 : 1, 0, () => {
        fill("M16 57Q34 36 57 16H16Z", teal);
        line("M17 51L51 17M22 40Q37 33 40 22Q25 27 22 40", gold, 1.3);
        oval(24, 24, 2, 2, ivory);
        line("M24 71Q33 42 71 24 M29 46Q31 34 46 29", "#97622d", 1.4);
      });
    line("M76 39H196M102 43H180M52 758H250M68 762H226", "#96622e", 1.3);
    fill("M181 39L191 35L201 39L191 43Z M235 758L245 754L255 758L245 762Z", teal);
    for (let i = 0; i < 52; i++) {
      const w = i % 4 === 0 ? 13 : 6;
      box(28, 91 + i * 10, w, 0.85, "#b88040");
    }
  });
  c.textAlign = "center";
  c.font = "bold 13px Georgia,serif";
  c.letterSpacing = "2.5px";
  c.fillStyle = teal;
  c.fillText("TAILOR’S MIRROR", 300, 44, 182);
  c.letterSpacing = "0px";
  line("M258 756Q273 745 300 756T342 756M263 762Q276 753 300 760T337 759", "#996536", 1.4);
  blossom(p, 300, 758, 0.58, 0.8);
}
function photograph(p, backdrop, avatar) {
  const { c, at, box } = p;
  at(300, 356, 0.724, 0.724, -0.013, () => {
    c.translate(-300, -400);
    c.shadowColor = "#57372680";
    c.shadowOffsetY = 10;
    c.shadowOffsetX = 3;
    c.shadowBlur = 19;
    box(-11, -11, 622, 822, "#fffae8");
    c.shadowColor = "transparent";
    c.drawImage(backdrop, 0, 0, 600, 800);
    c.beginPath();
    c.roundRect(41, 42, 518, 719, [new DOMPoint(259, 216), new DOMPoint(259, 216), 7, 7]);
    c.clip();
    c.drawImage(avatar, 0, 0, 600, 800);
  });
}

// Pinking shears, running stitches and a pin through the actual bolt used
// on the model. The three plain cuttings are trim, trousers and shoes.
function swatches({ at, c, line, fill, box, oval, blend, glow }, look) {
  const notch = "l3 3 3 -3".repeat(11);
  const cut = `M0 0${notch}v54${"l-3 -3 -3 3".repeat(11)}Z`;
  const dyes = [look.shoes, look.pants, look.accent, look.coat];
  dyes.forEach((dye, i) =>
    at(503 - i, 570 - i * 23, 1, 1, 0.08 - i * 0.031, () => {
      c.shadowColor = "#4c2d1e99";
      c.shadowOffsetY = 5;
      c.shadowBlur = 6;
      fill(cut, dye);
      c.shadowColor = "transparent";
      c.clip(new Path2D(cut));
      if (i === 3) at(0, 0, 0.195, 0.195, 0, () => bolt(c, look));
      box(0, 0, 68, 54, blend(0, 0, 70, 30, "#1d120d4c", "#fff6d520", "#ffdc9b12", "#29222647"));
      for (let x = -48; x < 66; x += 2) line(`M${x} 0l54 54`, "#fff9d824", 0.6);
      c.setLineDash([3, 3]);
      line("M5 4V45H61V4", "#fff1c7b3", 1);
    }),
  );
  line("M538 490L530 534", "#44343579", 3);
  line("M537 488L529 533", "#fff8cb", 1.5);

  if (look.brooch === 4) {
    oval(537, 492, 7, 6, "#6b312751");
    oval(536, 488, 6, 6, glow(534, 486, 7, "#ffffff", "#ffdb91", "#883e29"));
  } else {
    oval(537, 492, 20, 19, "#432d2080");
    at(536, 488, 0.25, 0.25, -0.08, () => crest(c, look));
  }
}
function type(c, title, caption) {
  c.fillStyle = teal;
  c.font = "italic 35px Georgia, serif";
  c.fillText(title.trim(), 300, caption.trim() ? 698 : 709, 492);
  c.fillStyle = "#5f3925";
  c.font = "17px Georgia,serif";
  c.fillText(caption.trim(), 300, title.trim() ? 729 : 703, 502);
}
export function memento(canvas, backdrop, avatar, title, caption, look) {
  const p = table(canvas);
  mount(p);
  photograph(p, backdrop, avatar);
  swatches(p, look);
  type(p.c, title, caption);
  return canvas;
}
