// The finder uses inexpensive CSS approximations. Only the print gets the
// three density curves, light scattered through the emulsion and seeded grain.
export const stocks = [
  {
    id: "day",
    name: "Marigold",
    iso: 100,
    swatch: "#fbb439",
    description: "Honey light · soft blues · fine grain",
    preview: "sepia(.18) saturate(1.12)",
    black: [14, 15, 24],
    white: [255, 246, 225],
    mid: [12, 5, -2],
    contrast: 0.1,
    saturation: 1.04,
    grain: 8,
    glow: [0.18, 0.12, 0.06],
    falloff: 0.14,
  },
  {
    id: "chrome",
    name: "Lagoon",
    iso: 64,
    swatch: "#24b5ac",
    description: "Deep cyan · vivid color · crisp detail",
    preview: "contrast(1.12) saturate(1.26) hue-rotate(6deg)",
    black: [4, 11, 19],
    white: [251, 252, 249],
    mid: [-9, 5, 6],
    contrast: 0.21,
    saturation: 1.24,
    grain: 5,
    glow: [0.04, 0.09, 0.12],
    falloff: 0.15,
  },
  {
    id: "night",
    name: "Ember",
    iso: 800,
    swatch: "#fe6348",
    description: "Petrol shadows · red halos · coarse grain",
    preview: "contrast(1.13) saturate(.88) sepia(.11)",
    black: [8, 17, 31],
    white: [255, 239, 207],
    mid: [5, 3, 7],
    contrast: 0.29,
    saturation: 0.91,
    grain: 19,
    glow: [0.78, 0.19, 0.05],
    falloff: 0.29,
  },
  {
    id: "mono",
    name: "Silver",
    iso: 400,
    swatch: "#cad2cf",
    description: "Black & white · hard blacks · silver grain",
    preview: "grayscale(1) contrast(1.18)",
    black: [4, 4, 4],
    white: [251, 251, 251],
    mid: [0, 0, 0],
    contrast: 0.31,
    saturation: 0,
    grain: 16,
    glow: [0.16, 0.16, 0.16],
    falloff: 0.23,
  },
];

const emulsion = (stock) => stocks.find((s) => s.id === stock || s === stock) ?? stocks[0];
export function previewFilter(stock, ev = 0) {
  // Leave room for the lifted blacks and the print's rolled-off highlights.
  const contrast = 0.84 - 0.025 * Math.abs(ev);
  const gain = 2 ** (ev * (ev < 0 ? 0.44 : 0.32));
  return `contrast(${contrast}) brightness(${gain}) ${emulsion(stock).preview}`;
}

// In the toe, a stop multiplies intensity by two (in gamma-encoded
// channels, about sqrt(2)). Ease into the shoulder rather than clipping.
function curves(s, ev) {
  const gain = 2 ** (ev / 2);
  return s.black.map((floor, i) =>
    Float32Array.from({ length: 256 }, (_, n) => {
      const x = n / 255;
      const t = gain > 1 ? (x * gain) / (1 + (gain - 1) * x * x) : x * gain;
      const bend = t * (1 - t);
      return floor + (s.white[i] - floor) * (t + s.contrast * bend * (2 * t - 1)) + 4 * s.mid[i] * bend;
    }),
  );
}

// Reduce and reconstruct a low-frequency light field. Only positive
// differences bleed across a highlight edge; printed linework stays sharp.
function diffusion(source, ctx) {
  const { width, height } = source;
  const scale = Math.min(1, 112 / Math.max(width, height));
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(width * scale));
  small.height = Math.max(1, Math.round(height * scale));
  const lens = small.getContext("2d");
  lens.imageSmoothingQuality = "high";
  lens.drawImage(source, 0, 0, small.width, small.height);
  ctx.drawImage(small, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

export function develop(source, { stock, ev = 0, seed = 1 } = {}) {
  const s = emulsion(stock);
  const [red, green, blue] = curves(s, ev);
  const { width, height } = source;
  const print = document.createElement("canvas");
  print.width = width;
  print.height = height;
  const ctx = print.getContext("2d", { willReadFrequently: true });
  const light = diffusion(source, ctx);
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(source, 0, 0);
  const frame = ctx.getImageData(0, 0, width, height);
  const p = frame.data;
  const dye = (channel, v) => Math.max(0, Math.min(255, Math.round(v + s.saturation * (channel - v))));
  let state = seed | 0;
  for (let y = 0, i = 0; y < height; y++) {
    const dy = ((y + 0.5) / height - 0.5) ** 2;
    for (let x = 0; x < width; x++, i += 4) {
      const v = 0.26 * p[i] + 0.63 * p[i + 1] + 0.11 * p[i + 2];
      const blur = 0.26 * light[i] + 0.63 * light[i + 1] + 0.11 * light[i + 2];
      const halo = Math.max(0, blur - v) * Math.min(1, blur / 190);
      const r2 = 2 * (dy + ((x + 0.5) / width - 0.5) ** 2);
      const lens = 1 - s.falloff * r2 * r2;
      // Two uniform samples give triangular noise with less grit in whites.
      state = (Math.imul(state, 1664525) + 1013904223) | 0;
      const noise = (((state >>> 16) + (state & 65535)) / 65535 - 1) * s.grain * (1 - 0.55 * (v / 128 - 1) ** 2);
      p[i] = lens * red[dye(p[i], v)] + halo * s.glow[0] + noise;
      p[i + 1] = lens * green[dye(p[i + 1], v)] + halo * s.glow[1] + noise;
      p[i + 2] = lens * blue[dye(p[i + 2], v)] + halo * s.glow[2] + noise;
    }
  }
  ctx.putImageData(frame, 0, 0);
  return print;
}

// Wraparound box art, cut for a 312 × 168 plate. Keep the silhouettes large:
// the camera shows these at a little over two fifths of the die size.
const ivory = "#fff2cc";
function cut(c, ink, outline) {
  c.fillStyle = ink;
  c.fill(new Path2D(outline));
}
function block(c, ink, x, y, w, h) {
  c.fillStyle = ink;
  c.fillRect(x, y, w, h);
}
function disc(c, ink, x, y, r) {
  c.fillStyle = ink;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function marigold(c) {
  const ink = "#532637",
    leaf = "#184839";
  block(c, "#fcb73e", 0, 0, 312, 100);
  disc(c, ivory, 207, 47, 33);
  cut(c, "#e85523", "M0 34 Q43 14 97 51 T210 59 Q246 33 312 50 V100 H0");
  cut(c, leaf, "M0 79 Q102 95 182 63 T312 70 V100 H0");
  for (let x = 0; x < 312; x += 13) {
    const y = 77 + 9 * Math.sin(x / 52);
    cut(c, "#7b9439", `M${x} ${y + 13} q-10 -7 -8 -18 q10 6 8 18 q2 -12 15 -12 q-4 10 -15 12`);
  }
  for (const [x, y, r] of [
    [132, 60, 34],
    [269, 59, 29],
    [43, 42, 51],
    [87, 91, 38],
    [223, 99, 30],
  ]) {
    c.save();
    c.translate(x, y);
    c.scale(r / 40, r / 40);
    disc(c, ink, 0, 0, 37);
    for (let i = 0; i < 16; i++) {
      c.rotate(Math.PI / 8);
      cut(c, i % 2 ? "#ffb413" : "#ffe568", "M-2 0 Q-14 -32 -2 -42 Q13 -41 2 0");
      cut(c, "#e7541e", "M0 -8 Q-5 -16 -2 -31 L2 -10");
    }
    disc(c, ink, 0, 0, 13);
    for (let i = 1; i < 13; i++) disc(c, "#ffae20", Math.cos(i * 2.4) * i * 0.82, Math.sin(i * 2.4) * i * 0.82, 1.4);
    c.restore();
  }
}

function lagoon(c) {
  const ocean = "#123958";
  block(c, "#7bdad0", 0, 0, 312, 100);
  disc(c, "#fa5634", 205, 38, 29);
  cut(c, ivory, "M-1 42 Q19 20 46 32 Q73 3 99 27 Q134 22 142 38 L264 42 M225 25 L312 18 V25");
  cut(c, "#147284", "M0 43 L59 33 93 42 148 46 191 53 235 48 280 34 312 31 V100 H0");
  block(c, "#13b8b3", 0, 54, 312, 46);
  for (let i = 0; i < 50; i++)
    block(c, i % 3 ? "#91e2ca" : ocean, (i * 61) % 312, 56 + ((i * 23) % 38), 3 + (i % 18), 1.5);
  cut(c, ivory, "M116 71 L155 4 154 65 Z M160 22 L186 65 159 64 Z");
  cut(c, "#f9b52f", "M119 65 L155 13 155 30 125 65");
  cut(c, ocean, "M103 74 L196 66 184 78 122 84 Z M156 3 H158 V69 H156 M156 3 L138 8 H156");
  cut(c, ivory, "M0 59 Q35 82 89 85 Q190 93 264 58 Q294 42 312 42 V100 H0");
  cut(c, ocean, "M0 62 Q74 99 166 90 C253 82 259 48 312 50 V100 H0 M247 77 Q295 47 312 54 L312 98");
  cut(c, "#15a5ad", "M176 98 Q242 91 281 66 Q270 80 242 89 Q285 77 312 61 V71 Q284 86 262 91 L312 78 V99");
}

function ember(c) {
  const ink = "#191c35",
    neon = "#ff6237";
  block(c, "#30294b", 0, 0, 312, 100);
  disc(c, neon, 208, 52, 44);
  for (let y = 48; y < 92; y += 7) block(c, "#a93043", 158, y, 104, 1 + (y - 48) / 14);
  for (let i = 0; i < 22; i++) disc(c, ivory, (i * 37) % 312, (i * 29) % 46, 0.5 + (i % 3) * 0.5);
  for (let x = 0; x < 313; x += 19) {
    const y = 41 + ((x * 31) % 37);
    block(c, "#5e304e", x, y, 19, 60);
    block(c, ink, x + 4, y + 5, 15, 55);
    for (let i = 0; i < 5; i++) block(c, i % 3 ? neon : ivory, x + 5 + 6 * (i % 2), y + 9 + i * 6, 4, 3);
  }
  // Red night express crossing the viaduct.
  c.save();
  c.translate(0, 46);
  c.rotate(0.075);
  block(c, ink, -3, 31, 320, 17);
  for (let x = -28; x < 206; x += 78) {
    block(c, ink, x, -7, 79, 38);
    block(c, neon, x, -3, 75, 31);
    block(c, "#962138", x, 19, 75, 8);
    for (let w = 6; w < 74; w += 14) block(c, ivory, x + w, 2, 10, 12);
  }
  cut(c, neon, "M206 -3 H229 L242 15 V28 H206");
  cut(c, ink, "M210 1 H227 L234 12 H210");
  disc(c, ivory, 238, 19, 4);
  cut(c, "#ffda8666", "M238 19 L317 4 V32");
  c.restore();
  block(c, ink, 58, 3, 8, 97);
  block(c, ink, 40, 11, 42, 5);
  cut(c, ink, "M0 26 L62 8 Q205 48 312 1 V5 Q205 51 62 11 L0 30 M62 15 Q212 59 312 19 V21 Q208 62 62 17");
}

function silver(c) {
  const ink = "#242531";
  block(c, "#95aaa9", 0, 0, 312, 100);
  disc(c, "#fff6db", 82, 43, 35);
  cut(c, "#60777e", "M0 59 L31 43 49 51 87 39 110 51 210 57 248 26 277 48 312 30 V99 H0");
  cut(c, ink, "M0 87 L70 66 99 44 117 40 150 14 168 9 181 18 198 23 237 58 312 85 V100 H0");
  cut(
    c,
    "#faf5db",
    "M40 88 L99 44 117 40 150 14 168 9 181 18 198 23 224 48 198 34 193 25 177 23 198 55 166 18 151 45 155 25 125 65 134 40 99 69 107 49",
  );
  cut(
    c,
    "#75858c",
    "M124 86 L166 31 152 63 177 52 171 59 217 86 173 70 190 87 M0 64 L63 83 120 90 184 81 240 59 284 53 312 57 V100 H0",
  );
  cut(c, ink, "M0 74 Q55 95 126 95 H190 Q259 93 312 72 V96 H0");
  for (let i = 0; i < 35; i++) {
    const x = i * 9;
    const y = 83 - ((i * 17) % 24) - 28 * Math.cos(x / 49);
    cut(c, ink, `M${x} ${y} l7 18 -4 -1 8 14 -7 -2 10 20 h-28 l10 -20 -7 2 8 -14 -4 1`);
  }
  cut(
    c,
    ink,
    "M28 23 Q43 19 53 28 Q61 19 82 22 Q64 24 54 33 Q47 25 28 23 M65 40 Q73 37 80 41 Q86 35 99 35 Q86 38 81 45",
  );
}

export function filmLabel(c, stock) {
  const s = emulsion(stock);
  const ink = "#24232d";
  c.save();
  block(c, ivory, 0, 0, 312, 168);
  c.save();
  c.beginPath();
  c.rect(0, 0, 312, 96);
  c.clip();
  const art = { day: marigold, chrome: lagoon, night: ember, mono: silver };
  art[s.id](c);
  c.restore();
  block(c, ink, 0, 96, 312, 4);
  block(c, ink, 226, 96, 86, 72);
  c.fillStyle = ink;
  c.textAlign = "center";
  c.textBaseline = "alphabetic";
  c.font = "bold italic 51px Georgia, serif";
  c.fillText(s.name, 111, 149, 207);
  c.fillStyle = s.swatch;
  c.font = "bold 17px Arial, sans-serif";
  c.fillText("I S O", 269, 119);
  c.font = "bold 40px Arial, sans-serif";
  c.fillText(String(s.iso), 269, 157, 70);
  c.restore();
}
