// South Shore · field plates. The measurements are the range in this game.
export const species = [
  {
    id: "mackerel",
    name: "Atlantic mackerel",
    latin: "Scomber scombrus",
    min: 22,
    max: 51,
    habitat: "Channel",
    note: "Look for the dark bars like ripples on its back. Little finlets lead to a deeply forked tail.",
  },
  {
    id: "plaice",
    name: "European plaice",
    latin: "Pleuronectes platessa",
    min: 19,
    max: 64,
    habitat: "Sandbar",
    note: "Orange seals on a sandy coat. As it grows, one eye moves across the head to join the other.",
  },
  {
    id: "bass",
    name: "European sea bass",
    latin: "Dicentrarchus labrax",
    min: 28,
    max: 91,
    habitat: "Sandbar · Channel",
    note: "A black mark sits on the gill cover. The first of the two dorsal fins is a comb of sharp spines.",
  },
  {
    id: "wrasse",
    name: "Ballan wrasse",
    latin: "Labrus bergylta",
    min: 17,
    max: 55,
    habitat: "Weed beds",
    note: "Those strong lips hide a formidable set of teeth. Some wear green; others are red with cream spots.",
  },
  {
    id: "garfish",
    name: "Garfish",
    latin: "Belone belone",
    min: 39,
    max: 86,
    habitat: "Channel",
    note: "The long jaws close like a pair of fine forceps. Beneath the silver skin the bones are green.",
  },
  {
    id: "gurnard",
    name: "Tub gurnard",
    latin: "Chelidonichthys lucerna",
    min: 20,
    max: 63,
    habitat: "Sandbar",
    note: "Blue-edged wings fold against its sides. Three free rays under each wing feel along the bottom.",
  },
  {
    id: "mullet",
    name: "Thicklip grey mullet",
    latin: "Chelon labrosus",
    min: 24,
    max: 69,
    habitat: "Weed beds",
    note: "Watch the broad upper lip at work grazing algae. Fine grey stripes follow the rows of scales.",
  },
  {
    id: "eel",
    name: "Conger eel",
    latin: "Conger conger",
    min: 48,
    max: 185,
    habitat: "Weed beds",
    note: "A single fin runs from just behind the head around the tail. By day it shelters among rocks.",
  },
];

const ink = "#183840";
function pen(c, d, line = ink, width = 1.5, fill) {
  const path = new Path2D(d);
  if (fill) {
    c.fillStyle = fill;
    c.fill(path);
  }
  c.lineWidth = width;
  c.strokeStyle = line;
  c.stroke(path);
  return path;
}
function spot(c, x, y, r, color, ry = r) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, r, ry, 0, 0, Math.PI * 2);
  c.fill();
}
function lens(c, x, y, r) {
  spot(c, x, y, r + 2.5, ink);
  spot(c, x, y, r + 1, "#d4994a");
  spot(c, x, y - 1, r - 1, "#ffe5a0");
  spot(c, x + 1, y + 1, r * 0.8, ink);
  spot(c, x - 2, y - 2, r * 0.28, "#fffce4");
}
function fan(c, path, baseX, baseY, color, step = 0.115) {
  c.save();
  c.clip(pen(c, path, ink, 1.75, color));
  c.translate(baseX, baseY);
  for (let a = 0; a < 6.29; a += step) {
    c.rotate(step);
    pen(c, "M0 0 Q85 -4 260 0", "#09273b88", 1.35);
    pen(c, "M0 1 Q85 -2 260 2", "#fff2bb80", 1.5);
  }
  c.restore();
}
function scales(c, step) {
  c.beginPath();
  for (let i = 0; i < 280; i += step * 0.76) {
    for (let j = 70 + ((Math.round(i / (step * 0.76)) % 2) * step) / 2; j < 560; j += step) {
      c.moveTo(j, i - step * 0.45);
      c.quadraticCurveTo(j + step * 0.83, i, j, i + step * 0.45);
    }
  }
  c.strokeStyle = "#0b2d403e";
  c.lineWidth = 1.1;
  c.stroke();
  c.translate(1.5, 0);
  c.strokeStyle = "#fffacd52";
  c.stroke();
  c.translate(-1.5, 0);
}
function hatch(c) {
  c.beginPath();
  for (let i = -80; i < 650; i += 3.6) {
    c.moveTo(i, 0);
    c.lineTo(i + 90, 300);
  }
  const shade = c.createLinearGradient(0, 65, 0, 235);
  shade.addColorStop(0, "#02293670");
  shade.addColorStop(0.58, "#02293600");
  shade.addColorStop(1, "#02293675");
  c.lineWidth = 1;
  c.strokeStyle = shade;
  c.stroke();
}
function body(c, d, top, bottom, colors, step, pattern) {
  const shade = c.createLinearGradient(0, top, 0, bottom);
  colors.forEach((v, i) => shade.addColorStop(i / (colors.length - 1), v));
  const path = new Path2D(d);
  c.save();
  c.clip(path);
  c.fillStyle = shade;
  c.fill(path);
  if (step) scales(c, step);
  if (pattern) pattern(c);
  hatch(c);
  c.strokeStyle = "#fff1b480";
  c.lineWidth = 9;
  c.stroke(path);
  c.restore();
  c.strokeStyle = ink;
  c.lineWidth = 2.75;
  c.stroke(path);
}
function cheek(c, eyeX, eyeY, r, gill, mouth, fin) {
  pen(c, gill, "#fff1bc99", 7);
  pen(c, gill, ink, 2.3);
  pen(c, mouth, ink, 2.5);
  lens(c, eyeX, eyeY, r);
  if (fin) fan(c, ...fin);
}
function mackerel(c) {
  fan(c, "M476 146 Q538 128 577 78 Q575 112 537 151 Q570 184 575 225 Q535 171 476 158Z", 490, 152, "#527576", 0.065);
  fan(c, "M159 112 L204 44 Q216 80 265 103Z", 155, 118, "#678889");
  for (const side of [1, -1]) {
    c.save();
    c.translate(0, 152);
    c.scale(1, side);
    fan(c, "M331 30 L367 61 Q378 49 411 20Z", 335, 32, "#719393");
    for (let i = 0; i < 5; i++) {
      c.translate(19, -3.4);
      pen(c, "M385 23 L400 41 398 20Z", ink, 1.4, "#caae61");
    }
    c.restore();
  }
  body(
    c,
    "M20 157 Q85 107 165 100 C314 78 385 128 493 143 L520 151 491 161 C377 178 267 231 134 201 Q62 188 20 164Z",
    91,
    210,
    ["#103553", "#0e8897", "#61c5ba", "#e4ead7", "#fff4d2", "#829f9d"],
    0,
    (ctx) => {
      for (let i = 0; i < 23; i++) {
        ctx.save();
        ctx.translate(117 + i * 15, 137 + 9 * Math.cos(1 + i * 0.26) + Math.cos(i * 3) * 5);
        ctx.scale(i % 2 ? 1 : -1, 1);
        pen(
          ctx,
          "M-6 -59 C-17 -38 15 -32 2 -19 Q-6 -11 6 0 C-19 -10 -3 -18 -5 -27 Q-18 -41 -12 -59Z",
          "#0e3145",
          1,
          "#113b50",
        );
        ctx.restore();
      }
      pen(ctx, "M115 146 Q251 138 479 151", "#fffdd1aa", 3);
    },
  );
  cheek(c, 87, 145, 13, "M112 115 Q155 174 107 192 M108 134 Q103 159 118 165", "M21 160 L70 165 78 160", [
    "M131 154 Q153 142 215 176 Q154 171 140 164Z",
    130,
    158,
    "#4a7d83",
  ]);
}
function plaice(c) {
  fan(
    c,
    "M388 150 Q435 130 491 91 Q567 92 576 112 Q591 154 575 193 Q534 213 482 209 Q447 178 388 165Z",
    401,
    154,
    "#a97f50",
    0.055,
  );
  for (const side of [-1, 1]) {
    c.save();
    c.translate(0, 151);
    c.scale(1, side);
    fan(c, "M58 -8 Q72 -87 230 -131 Q266 -142 296 -129 Q423 -88 466 -34 L416 -16 217 -3Z", 239, 0, "#ab8246", 0.052);
    c.restore();
  }
  body(
    c,
    "M22 142 C49 125 74 86 125 72 Q238 29 311 70 Q410 116 481 134 L481 170 Q416 181 337 225 Q245 274 121 229 Q55 203 22 159Z",
    52,
    254,
    ["#635744", "#93824b", "#826538", "#b39460"],
    8,
    (ctx) => {
      for (let i = 0; i < 47; i++) {
        const x = 104 + ((i * 137) % 336),
          y = 55 + ((i * 53) % 197) + Math.sin(i * 5) * 6,
          r = 4 + 4 * Math.sin(i * 1.29) ** 2;
        spot(ctx, x, y, r + 1.5, "#70462d");
        spot(ctx, x, y, r, "#f66b2d");
        spot(ctx, x - 1, y - 2, r * 0.51, "#ff9945");
      }
      pen(ctx, "M74 156 Q152 133 218 150 L484 151", "#e6bd7dbb", 3);
    },
  );
  cheek(c, 62, 130, 10, "M94 96 Q124 119 111 165 Q100 192 77 199", "M23 149 Q47 151 61 158", [
    "M112 148 Q151 122 193 143 Q185 183 143 177Z",
    115,
    149,
    "#c3934d",
  ]);
  lens(c, 81, 151, 10);
}
function bass(c) {
  fan(c, "M446 131 Q498 120 572 67 L554 110 535 150 Q570 213 570 236 Q512 179 447 168Z", 455, 150, "#7e8584", 0.07);
  fan(
    c,
    "M151 98 L161 66 170 71 179 41 188 50 202 22 215 42 227 26 235 47 259 38 266 58 280 55 300 95Z",
    145,
    105,
    "#77898b",
  );
  fan(c, "M291 100 L320 43 Q391 53 406 118Z", 285, 103, "#9caa9f");
  fan(c, "M294 208 L317 240 331 225 378 239 411 176Z", 294, 200, "#b8b299");
  fan(c, "M149 196 L190 255 244 250 190 200Z", 153, 197, "#c8bf94");
  body(
    c,
    "M18 152 Q38 150 81 118 C232 39 363 100 446 128 Q469 134 484 126 L484 179 Q417 164 305 210 Q111 260 25 171 L18 172Z",
    79,
    226,
    ["#21394d", "#537d86", "#a1bdbb", "#d2dbd6", "#fff8dd", "#a9a59a"],
    13,
    (ctx) => pen(ctx, "M142 143 Q242 121 480 147", "#304b56", 2),
  );
  cheek(
    c,
    89,
    141,
    14,
    "M115 108 C177 161 138 184 113 208 M104 156 Q111 185 133 179",
    "M18 156 L97 169 Q82 180 66 177",
    ["M157 160 Q181 144 259 193 Q231 210 181 186Z", 157, 161, "#889590"],
  );
  spot(c, 142, 141, 9, ink, 6);
}
function wrasse(c) {
  fan(c, "M410 140 L531 85 Q591 94 575 196 Q560 222 526 218 L415 177Z", 417, 156, "#a7563c", 0.06);
  fan(
    c,
    "M129 96 L145 54 154 62 175 34 187 50 207 29 221 46 Q310 28 382 52 Q459 70 456 127Z",
    241,
    147,
    "#ba693c",
    0.058,
  );
  fan(c, "M290 218 Q348 284 448 218 L435 181Z", 313, 201, "#b66a38", 0.06);
  fan(c, "M144 204 Q175 276 250 254 L214 202Z", 147, 210, "#d29750");
  body(
    c,
    "M23 157 Q48 155 89 108 C162 38 308 54 400 104 Q442 127 487 123 L487 184 C410 184 376 228 288 235 Q121 251 52 181 Q17 180 23 166Z",
    60,
    238,
    ["#553941", "#983a29", "#c15836", "#d47739", "#efb361", "#d69a5c"],
    15,
    (ctx) => {
      for (let i = 0; i < 98; i++) {
        const x = 140 + ((i * 73) % 343),
          y = 70 + ((i * 37) % 158) + Math.sin(i * 7) * 9;
        spot(ctx, x, y, 3.8, "#ffebaa", 3.1);
      }
      pen(ctx, "M137 120 Q278 91 428 154 L490 155", "#62221eaa", 2);
    },
  );
  cheek(c, 93, 130, 12, "M128 94 Q174 162 114 208 M78 159 Q114 184 138 164", "M23 163 Q46 157 68 164", [
    "M148 150 Q224 113 253 169 Q226 199 193 198Z",
    149,
    152,
    "#cb9043",
    0.095,
  ]);
  pen(c, "M23 159 Q36 153 52 159 M24 169 Q35 175 53 169", "#773636", 4);
}
function garfish(c) {
  fan(c, "M492 146 Q519 140 576 90 Q574 118 546 150 Q575 183 578 209 Q533 172 492 159Z", 494, 151, "#29817d", 0.081);
  fan(c, "M374 137 L406 100 Q416 120 474 140Z", 374, 138, "#619987");
  fan(c, "M358 162 L397 195 Q401 186 455 166Z", 358, 163, "#b0b673");
  body(
    c,
    "M31 151 L127 142 Q151 123 222 125 Q413 126 523 145 L519 158 Q347 183 168 173 L126 161 17 158 16 155 110 153Z",
    122,
    176,
    ["#173f52", "#248988", "#63ccc4", "#d0f0dd", "#fcfbcc", "#a8b5ab"],
    6,
    (ctx) => pen(ctx, "M174 150 L518 152", "#fffee8", 4),
  );
  cheek(c, 150, 144, 10, "M166 131 Q191 151 162 170", "M24 155 L118 152 141 158", [
    "M177 145 L236 164 183 157Z",
    177,
    146,
    "#5a988e",
  ]);
  pen(c, "M22 156 L123 158", "#e3a058", 1.5);
}
function gurnard(c) {
  fan(c, "M439 140 Q519 127 570 83 L552 147 574 205 Q510 175 432 161Z", 453, 150, "#d67547", 0.07);
  fan(c, "M127 97 L168 26 179 41 197 28 205 47 Q249 52 259 107Z", 131, 94, "#e8a156");
  fan(c, "M248 102 L277 64 Q345 82 445 138 L335 127Z", 271, 115, "#df8950", 0.078);
  fan(c, "M253 193 L289 219 429 169Z", 248, 188, "#eea877");
  body(
    c,
    "M23 164 L44 157 85 103 119 100 132 86 Q219 79 306 108 Q442 147 491 136 L491 166 Q425 164 261 201 Q123 230 24 179Z",
    90,
    214,
    ["#ad3930", "#da563b", "#e78957", "#efb481", "#ffefd0"],
    10,
    (ctx) => pen(ctx, "M156 121 Q253 112 485 151", "#ffdc8a", 3),
  );
  cheek(
    c,
    101,
    117,
    14,
    "M67 140 L97 161 151 160 122 121 128 101 M80 176 L115 200 146 166",
    "M26 171 L91 180 M137 147 L179 130",
  );
  const d = "M153 150 Q294 138 368 240 Q329 284 249 261 Q186 232 153 150Z";
  fan(c, d, 154, 151, "#22505c", 0.055);
  pen(c, d, "#1ab9c3", 5);
  for (let i = 0; i < 17; i++) spot(c, 207 + i * 8, 186 + i * 3 + Math.sin(i * 5) * 9, 3, "#7de7ce");
  pen(c, "M148 169 Q147 226 213 251 M137 180 Q125 228 193 261 M126 190 Q115 230 153 251", "#964739", 4);
}
function mullet(c) {
  fan(c, "M440 132 Q486 129 574 78 Q567 112 534 151 Q563 181 578 222 Q477 178 446 172Z", 452, 148, "#787869", 0.056);
  fan(c, "M205 112 L247 44 254 63 272 65 301 101Z", 207, 112, "#847d6a");
  fan(c, "M338 115 L381 71 433 139Z", 342, 115, "#817e70");
  fan(c, "M326 193 L371 229 425 176Z", 327, 195, "#958667");
  fan(c, "M171 204 L239 242 263 213Z", 174, 205, "#bf9d62");
  body(
    c,
    "M26 131 Q94 89 200 92 Q325 88 427 126 L489 132 489 171 Q425 169 322 197 Q127 243 36 160 Q12 152 26 131Z",
    91,
    212,
    ["#354641", "#9b9867", "#bbb798", "#e9e7d8", "#fff5d5"],
    17,
    (ctx) => {
      for (let i = 0; i < 6; i++)
        pen(ctx, `M126 ${110 + i * 15} Q273 ${103 + i * 16} 493 ${135 + i * 7}`, "#35494caa", 3);
    },
  );
  cheek(c, 79, 131, 13, "M117 102 Q152 160 107 192 M98 149 Q99 165 118 171", "M21 143 Q41 154 57 143", [
    "M133 129 Q199 119 247 157 L164 154Z",
    133,
    129,
    "#a39359",
  ]);
  pen(c, "M24 138 Q37 146 52 139", "#8d6c44", 6);
}
function eel(c) {
  fan(
    c,
    "M140 79 C284 -9 507 58 496 132 C493 188 386 170 358 187 Q478 269 579 176 Q545 273 420 266 Q255 258 289 179 Q329 129 396 128 Q352 83 140 142Z",
    349,
    118,
    "#77877c",
    0.033,
  );
  body(
    c,
    "M17 115 Q42 88 104 78 C299 23 494 71 476 136 C468 170 304 155 323 202 C336 234 480 281 579 176 C527 264 406 285 307 241 C226 205 300 132 403 130 C394 112 272 110 143 149 Q50 169 20 132Z",
    51,
    160,
    ["#263444", "#415266", "#63797b", "#b1baad", "#f2ddac"],
    0,
    (ctx) => {
      pen(ctx, "M125 108 C265 64 450 82 442 129 C441 152 273 137 286 207 Q381 294 533 226", "#52656a", 3);
      for (let i = 0; i < 18; i++) spot(ctx, 162 + i * 13, 99 - Math.sin(i / 8) * 14, 1.5, ink);
    },
  );
  cheek(c, 77, 108, 12, "M136 107 Q157 127 137 140", "M19 121 Q62 138 100 121", [
    "M147 105 Q206 91 225 121 Q173 141 147 118Z",
    147,
    109,
    "#627471",
  ]);
  spot(c, 35, 110, 2, ink);
}
const plates = { mackerel, plaice, bass, wrasse, garfish, gurnard, mullet, eel };
export function illustrate(canvas, id) {
  const c = canvas.getContext("2d");
  const { width, height } = canvas;
  c.save();
  c.resetTransform();
  c.clearRect(0, 0, width, height);
  const scale = Math.min(width / 600, height / 300);
  c.translate((width - scale * 600) / 2, (height - scale * 300) / 2);
  c.scale(scale, scale);
  c.lineCap = "round";
  c.lineJoin = "round";
  if (Object.hasOwn(plates, id)) plates[id](c);
  c.restore();
}
