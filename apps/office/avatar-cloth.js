import * as T from "./graphics.js";

const tau = Math.PI * 2;
const paper = "#fff1ce",
  gold = "#ffc96e",
  night = "#20283d";

function line(c, path, color, width = 2) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(new Path2D(path));
}
function shape(c, path, color) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
}
function oval(c, color, x, y, w, h = w, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, w, h, angle, 0, tau);
  c.fillStyle = color;
  c.fill();
}
function bloom(c, x, y, r, accent, center) {
  for (let i = 0; i < 5; i++) {
    const a = (i * tau) / 5;
    oval(c, accent, x + r * 0.52 * Math.sin(a), y - r * 0.52 * Math.cos(a), 0.38 * r, 0.54 * r, a);
  }
  oval(c, center, x, y, r * 0.3);
}
function gingham(c, accent) {
  for (let i = 0; i < 1024; i += 64) {
    c.fillStyle = accent + "77";
    c.fillRect(i, 0, 23, 1024);
    c.fillRect(0, i, 1024, 23);
    c.fillStyle = paper + "94";
    c.fillRect(i + 42, 0, 3, 1024);
    c.fillRect(0, i + 42, 1024, 3);
    c.fillStyle = night + "66";
    c.fillRect(i + 27, 0, 4, 1024);
    c.fillRect(0, i + 27, 1024, 4);
  }
}
function breton(c, accent) {
  for (let y = 0; y < 1024; y += 54) {
    c.fillStyle = paper;
    c.fillRect(0, y, 1024, 16);
    c.fillStyle = accent;
    c.fillRect(0, y + 20, 1024, 6);
  }
}
function sashiko(c, accent) {
  // Running stitches, on two families of overlapping arcs.
  c.setLineDash([5, 3]);
  c.lineWidth = 2.6;
  for (let j = 0; j < 23; j++) {
    c.strokeStyle = j % 2 ? paper : accent;
    c.beginPath();
    for (let x = 0; x <= 1024; x += 64) {
      c.moveTo(x - 32, 48 * j);
      c.arc(x, 48 * j, 32, Math.PI, 0);
      c.arc(x, 48 * j, 32, 0, Math.PI);
    }
    c.stroke();
  }
}
function garden(c, accent) {
  for (let y = 0; y < 1120; y += 80) {
    for (let x = y % 160 ? 64 : 0; x <= 1024; x += 128) {
      c.save();
      c.translate(x, y);
      line(c, "M-64 24 C-20 -13 -23 58 28 3 Q60 -29 64 -56", paper + "a9");
      shape(c, "M-19 21 Q-11 -4 14 -1 Q-2 20 -19 21 M35 -3 Q24 -24 45 -41 Q44 -28 35 -3", paper + "c9");
      shape(c, "M20 11 Q39 7 54 19 Q29 24 20 11 M-44 7 Q-47 -13 -34 -19 Q-27 0 -44 7", accent);
      bloom(c, -28, 17, 17, accent, paper);
      bloom(c, 26, 3, 10, paper, gold);
      oval(c, gold, 8, -15, 3);
      c.restore();
    }
  }
}

const spark = "M0 -15 Q3 -2 10 0 Q2 3 0 15 Q-2 3 -10 0 Q-3 -2 0 -15Z";
function pearl(c) {
  for (let i = 0; i < 8; i++) {
    c.rotate(tau / 8);
    shape(c, "M0 -26 Q-18 -36 0 -57 Q18 -36 0 -26", gold);
    oval(c, paper, 0, -45, 3, 8);
  }
  const g = c.createRadialGradient(-10, -11, 3, 0, 0, 30);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.58, paper);
  g.addColorStop(1, "#d7a798");
  oval(c, g, 0, 0, 28);
  oval(c, "#ffffff", -12, -12, 8);
}
function compass(c, accent) {
  oval(c, accent, 0, 0, 46);
  oval(c, night, 0, 0, 39);
  for (let i = 0; i < 8; i++) {
    c.rotate(tau / 8);
    const y = i % 2 ? -63 : -36;
    shape(c, `M-13 -9L0 ${y}V0Z`, i % 2 ? paper : gold);
    shape(c, `M13 -9L0 ${y}V0Z`, i % 2 ? gold : accent);
  }
  oval(c, night, 0, 0, 10);
  oval(c, gold, 0, 0, 7);
}
function bird(c) {
  shape(c, "M-26 10 Q-8 6 -7 -46 L18 -28 L28 -51 Q36 -2 17 3Z", "#548bbf");
  shape(c, "M-49 -5 L-29 -13 Q-20 -39 7 -16 Q21 -2 55 3 L32 10 L59 25 Q40 36 8 28 Q-26 22 -31 -3Z", paper);
  shape(c, "M-31 -10 Q-15 -41 8 -16 Q18 -5 48 2 Q20 15 -3 4 Q-12 -13 -31 -10", "#65b8e7");
  shape(c, "M-10 -8 Q14 -34 54 -38 Q50 -26 34 -17 L47 -16 Q32 2 7 2", "#a1e3ef");
  line(c, "M3 -9 L36 -28 M14 -6 L29 -13", "#4886ad", 4);
  shape(c, "M-50 -6 L-26 -14 L-29 -3", gold);
  oval(c, night, -17, -12, 4);
}
function peony(c) {
  for (let i = 0; i < 9; i++) {
    c.rotate(tau / 9);
    oval(c, "#ed8372", 0, -33, 21, 24);
    oval(c, "#ffb694", 0, -34, 16, 20);
  }
  bloom(c, 0, 0, 37, "#d84e58", gold);
  bloom(c, 0, 0, 24, paper, gold);
}
export function crest(c, style) {
  if (style.brooch === 4) return;
  c.save();
  oval(c, gold, 0, 0, 79);
  oval(c, night, 0, 0, 75);
  c.save();
  for (let i = 0; i < 44; i++) {
    c.rotate(tau / 44);
    oval(c, paper, 0, 69, 2.8, 1.2);
  }
  c.restore();
  [pearl, compass, bird, peony][style.brooch](c, style.accent);
  c.restore();
}
function monogram(c, style) {
  c.save();
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    line(c, "M-10 105 Q111 86 110 -12", night, 7);
    line(c, "M-10 105 Q111 86 110 -12", gold, 4);
    for (let i = 0; i < 6; i++) {
      c.rotate(-0.196);
      oval(c, gold, 23, 101, 14, 5, 0.65);
      oval(c, paper, 32, 88, 10, 4, -1.15);
    }
    c.restore();
    c.save();
    c.translate(side * 128, -36);
    shape(c, spark, paper);
    c.restore();
  }
  crest(c, style);
  c.restore();
}

export function bolt(c, style) {
  c.save();
  c.beginPath();
  c.rect(0, 0, 1024, 1024);
  c.clip();
  c.fillStyle = style.coat;
  c.fillRect(0, 0, 1024, 1024);
  if (style.closeup) {
    // Tone-on-tone jacquard: keep the same dye as the figure on the floor.
    c.globalAlpha = style.fabric === 2 ? 0.13 : 0.28;
  }
  [null, gingham, breton, sashiko, garden][style.fabric]?.(c, style.accent);
  c.restore();
}

// One atlas per player, so the sleeves share the same bolts of cloth as
// the back. Unmapped trim, skin and metal all sample the white corner.
// The torso wraps across the full width (y=530 is the hem, 1000px/m);
// the two sleeve panels share the lower left, the pin uses the lower right.
export function cloth(style) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d");
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, 1024, 1024);
  c.save();
  c.rect(0, 0, 1024, 548);
  c.rect(0, 548, 472, 444);
  c.clip();
  bolt(c, style);
  c.restore();
  if (style.brooch !== 4) {
    for (const x of [0, 1024]) {
      c.save();
      c.translate(x, style.outfit === 1 ? 374 : 300);
      if (style.outfit === 1) c.scale(0.69, 0.69);
      monogram(c, style);
      c.restore();
    }
    c.save();
    c.translate(760, 760);
    c.scale(2.5, 2.5);
    crest(c, style);
    c.restore();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return {
    map,
    upper: (a, y) => [(0.5 - a / tau) * 0.438, (418 + 650 * y) / 1024],
    lower: (a, y) => [(0.5 - a / tau) * 0.438, (418 + 650 * (y - 0.287)) / 1024],
    body: (a, y) => [0.5 - a / tau, (494 + y * 1000) / 1024],
    trim(rows) {
      // Unpatterned bands run from one ring to the next, transitioning
      // halfway between neighbouring rings that use different dyes.
      for (let j = 0; j < rows.length; j++) {
        const [y, , , color] = rows[j];
        if (color === style.coat) continue;
        c.fillStyle = new T.Color(color).getStyle();
        const low = Math.round(530 - (y + (rows[j - 1]?.[0] ?? y)) * 500);
        const high = Math.round(530 - (y + (rows[j + 1]?.[0] ?? y)) * 500);
        c.fillRect(0, high, 1024, low - high);
      }
    },
    pin(m) {
      m.surface(24, 6, (a, t) => {
        const r = Math.cos((t * Math.PI) / 2),
          x = -Math.sin(a) * r,
          y = Math.cos(a) * r;
        return [
          0.119 + 0.018 * x,
          0.389 + 0.018 * y,
          -0.094 - 0.006 * Math.sin((t * Math.PI) / 2) - (style.closeup ? 0.008 : 0),
          "#ffffff",
          (760 - 194 * x) / 1024,
          (264 + 194 * y) / 1024,
        ];
      });
    },
  };
}
