// The dry colours are printed once, beneath the running tide and tackle.
const turn = Math.PI * 2;
function dye(seed) {
  let n = seed;
  return () => {
    n = (1664525 * n + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
function wash(c, y1, y2, stops) {
  const grad = c.createLinearGradient(0, y1, 0, y2);
  for (const [at, value] of stops) grad.addColorStop(at, value);
  return grad;
}
export function oval(c, color, x, y, w, h = w) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, 0, 0, turn);
  c.fill();
}
export function fill(c, color, d) {
  c.fillStyle = color;
  const path = new Path2D(d);
  c.fill(path);
  return path;
}
export function stroke(c, color, width, d) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(new Path2D(d));
}
function ground(c, color, y, h) {
  c.fillStyle = color;
  c.fillRect(0, y, 1000, h);
}
function sun(c, w, h) {
  const x = w * 0.626,
    y = Math.max(h * 0.248, Math.min(87, h * 0.268)),
    r = Math.min(w * 0.078, h * 0.064);
  const corona = c.createRadialGradient(x, y, r * 0.8, x, y, r * 4.3);
  corona.addColorStop(0, "#fff7aeda");
  corona.addColorStop(0.36, "#ffde8588");
  corona.addColorStop(1, "#ffbb6300");
  oval(c, corona, x, y, r * 4.3);
  oval(c, "#ffedab48", x, y, r * 1.49);
  oval(c, "#fffbd887", x, y, r * 1.12);
  oval(c, "#ffffdc", x, y, r);
}
function clouds(c) {
  fill(
    c,
    "#ffcab1",
    "M1000 39 Q976 23 965 44 Q926 32 921 68 Q909 63 899 75 Q895 87 888 85 Q838 58 833 100 Q809 92 800 116 Q749 110 741 129 L666 133 882 138 1000 117Z",
  );
  fill(
    c,
    "#d98584",
    "M1000 52 Q967 42 959 62 Q930 53 916 87 Q902 81 882 100 Q850 82 837 113 Q804 103 798 130 L940 134 1000 129Z",
  );
  fill(c, "#fcb38e", "M1000 98 Q945 86 929 123 Q897 124 901 138 Q878 139 862 150 L1000 153Z");
  fill(c, "#ffdb9b", "M1000 124 Q974 115 954 141 Q912 127 899 146 Q864 134 847 151 L754 157 1000 156Z");
  fill(
    c,
    "#fec39a",
    "M0 43 Q72 23 96 80 Q142 62 158 102 Q188 94 208 116 Q265 95 277 126 Q308 118 326 138 L461 145 0 140Z",
  );
  fill(c, "#d28188", "M0 59 Q68 42 85 91 Q119 78 146 114 Q178 100 193 129 Q251 110 263 134 L328 141 0 143Z");
  fill(c, "#f7a182", "M0 95 Q41 84 74 121 Q104 94 154 136 Q195 124 214 146 L358 156 0 158Z");
  fill(
    c,
    "#ffddb1",
    "M226 75 Q254 62 275 77 L367 83 179 82Z M384 129 Q411 114 445 129 Q476 119 503 132 L574 136 332 135Z",
  );
  fill(
    c,
    "#fff0b8bb",
    "M225 174 Q258 152 307 174 Q342 165 357 177 L483 179 137 181Z M522 199 L706 193 832 198 749 202Z",
  );
  const rand = dye(711);
  for (let i = 0; i < 76; i++) {
    const x = rand() * 1000,
      y = 66 + rand() * 155;
    oval(c, i % 2 ? "#ffe8b777" : "#ffdcb243", x, y, Math.min(x, 1000 - x) * 0.09 + rand() * 46, rand() * 1.6 + 0.2);
  }
}
function horizon(c) {
  fill(
    c,
    "#c7887b",
    "M0 186 L55 175 85 183 102 179 143 193 173 203 235 195 290 211 314 210 365 222 379 218 406 224 474 227 495 234 573 237 600 242 0 246Z",
  );
  fill(
    c,
    "#cf8b7b",
    "M613 237 L689 230 702 227 738 223 749 218 767 221 811 200 828 198 839 192 863 199 919 178 953 172 977 172 1000 162 1000 243 625 242Z",
  );
  fill(
    c,
    "#9f7580",
    "M0 172 L99 178 140 191 161 187 216 206 247 203 291 220 336 214 392 228 423 230 450 236 440 243 0 245Z M714 241 L744 235 757 232 790 228 809 212 843 215 850 208 866 206 905 190 933 194 979 183 1000 171 1000 247Z",
  );
  fill(
    c,
    "#70657b",
    "M0 191 L210 211 228 219 277 225 294 224 320 232 363 240 361 246 0 248Z M792 244 L821 235 855 233 890 216 915 218 943 201 986 198 1000 192 1000 250Z",
  );
  fill(
    c,
    "#4a566c",
    "M800 249 L855 242 870 236 885 236 891 226 915 221 933 225 949 219 958 202 977 207 1000 201 1000 257Z",
  );
  fill(c, "#e19677", "M882 237 L891 226 915 221 908 226 901 225 897 233Z M940 224 L958 202 978 208 960 207 946 224Z");
}
function beacon(c, w, h) {
  const s = Math.min(w / 755, h / 685, Math.max(0.31, (h * 0.266 - 65) / 83));
  c.save();
  c.translate(w * 0.156, h * 0.266);
  c.scale(s, s);
  const deep = "#2b344d",
    brick = "#b73f2f",
    white = "#ffecbe";
  // Cottage, attached shed and chimney
  fill(c, white, "M-71 11V-9L-27 -17L-14 -4V16Z M5 12V-9H29L37 1V14Z");
  fill(c, "#ae7170", "M-70 11V-9L-40 -12V13Z M5 8V-7H29L28 12Z");
  fill(c, deep, "M-80 -5 L-68 -18 -27 -18 -39 -5Z M-64 -14 V-25H-58V-14Z M6 -4V-15H30L40 -2Z");
  fill(c, brick, "M-74 -13L-68 -18H-27L-13 -4H-17L-28 -14Z M9 -9V-15H30L39 -4H35L29 -11Z");
  fill(c, deep, "M-33 11V-4H-27V11Z M-57 1V-3H-53V1Z M-47 1V-3H-43V1Z M26 9V2H30V9Z");
  fill(c, deep, "M-13 14 L-8 -56H8L14 14Z");
  c.save();
  c.clip(fill(c, white, "M-11 12 L-7 -55H7L12 12Z"));
  fill(c, brick, "M-13 -35Q0 -32 13 -35V-20Q0 -17 -13 -20Z M-16 -4 Q0 1 16 -4V10H-16Z");
  fill(c, "#27264a57", "M-12 -60 H-1 L-3 11H-12Z");
  c.restore();
  fill(
    c,
    deep,
    "M-12 -55 H12 L9 -50H-9Z M-10 -68L0 -76 10 -68 8 -67V-55H-8V-67Z M-2 -45H1V-40H-2Z M-3 -15H1V-9H-3Z M-4 11V2H2V11Z",
  );
  fill(c, brick, "M-7 -69 L0 -76 10 -69Z");
  fill(c, "#ffe076", "M-5 -66H5V-58H-5Z");
  stroke(c, deep, 1.25, "M0 -83V-72 M-12 -55V-60H12V-55 M-2 -66V-58 M4 -66V-58");
  const light = c.createRadialGradient(2, -62, 1, 2, -62, 17);
  light.addColorStop(0, "#fff97e99");
  light.addColorStop(1, "#ffc55900");
  oval(c, light, 2, -62, 17);
  oval(c, "#ffffdb", 1, -62, 2.7);
  c.restore();
}
function headland(c) {
  const rand = dye(72);
  fill(
    c,
    "#333d52",
    "M0 188L49 192 85 200 109 198 134 190 154 188 164 185 202 191 215 189 237 213 248 218 253 237 278 243 283 250 311 256 308 262 0 278Z",
  );
  fill(
    c,
    "#b45d4c",
    "M164 189L203 191 215 189 237 213 248 218 253 237 278 243 283 250 253 248 224 224 219 231 206 212 199 216Z M96 203L142 200 150 209 117 214Z M43 212L78 207 95 223Z",
  );
  fill(
    c,
    "#ffb867",
    "M189 196L209 192 213 196 224 202 205 201 197 206Z M211 208L231 208 245 219 248 230 243 221 229 217 228 223Z M250 238L275 243 281 250 269 245Z",
  );
  fill(
    c,
    "#724856",
    "M153 204L172 196 184 202 190 218 209 230 214 226 225 243 268 249 275 257 216 259 161 238Z M57 205L66 224 49 233 35 233 28 210Z",
  );
  fill(c, "#ac703a", "M0 189L43 190 84 200 132 189 165 184 209 187 220 193 180 193 157 197 110 210 70 209 0 202Z");
  fill(c, "#414739", "M0 189L49 191 73 201 104 197 164 187 209 187 182 191 113 207 84 214 31 204 0 206Z");
  for (let i = 0; i < 70; i++) {
    const x = rand() * 105,
      y = 193 + x * 0.08 + rand() * 10,
      r = 5 + rand() * 32 * (1 - x / 110);
    c.save();
    c.translate(x, y);
    c.scale(0.32 * r, r);
    fill(
      c,
      i % 4 ? "#283e44" : "#394743",
      "M-1 0 L-.55 -.22 -.85 -.19 -.4 -.5 -.63 -.46 -.22 -.77 -.38 -.72 0 -1 .42 -.66 .22 -.73 .65 -.43 .44 -.46 .9 -.16 .47 -.24 1 0Z",
    );
    c.restore();
  }
  fill(
    c,
    "#172e41",
    "M0 201 L55 221 73 219 118 222 134 216 149 220 165 237 203 244 234 258 257 265 267 270 244 276 173 276 149 287 78 290 60 301 0 307Z",
  );
  fill(
    c,
    "#4e4351",
    "M34 219L70 216 98 231 79 228 61 240Z M102 221L131 214 145 218 162 236 149 227 126 229Z M148 244L184 238 205 248 213 245 231 259 199 257 189 250Z",
  );
  fill(c, "#ffb171", "M94 220L131 213 146 218 151 225 137 218 133 216Z M191 240L209 245 214 249Z");
  fill(
    c,
    "#112d3f",
    "M273 273L289 266 317 263 332 270 347 272 348 276 272 277Z M350 267L365 260 379 262 391 268Z M4 316L29 307 56 309 78 315Z",
  );
  fill(c, "#95555a", "M285 268L305 262 317 263 332 270 313 266Z M350 267L364 260 380 262 385 265 368 263Z");
  stroke(
    c,
    "#e7e5b4",
    1.6,
    "M0 307L49 305 61 302 99 300M74 292L152 288 176 283M158 281L207 277M235 275L271 275 M278 278 L331 278 M350 277L364 276 M346 269H387",
  );
}
function cut(c, color, x, y, len, a) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - len, y);
  c.lineTo(x - len * 0.22, y - a);
  c.lineTo(x + len * 0.23, y - a * 0.8);
  c.lineTo(x + len, y);
  c.lineTo(x + len * 0.15, y + a * 0.62);
  c.closePath();
  c.fill();
}
function glitter(c) {
  const rand = dye(933);
  const glow = c.createLinearGradient(0, 238, 0, 497);
  glow.addColorStop(0, "#ffe083db");
  glow.addColorStop(0.47, "#ffc07066");
  glow.addColorStop(1, "#e1ae5d00");
  for (let i = 0; i < 157; i++) {
    const y = 239 + i * 1.5;
    cut(c, glow, 626 + Math.sin(i * 52) * i * 0.24, y, (0.43 + rand()) * (54 + i * 1.3), 1 + rand() * 4);
  }
  for (let i = 0; i < 1100; i++) {
    const d = rand() ** 2,
      y = 239 + d * 277,
      x = 626 + (rand() + rand() + rand() - 1.5) * (65 + 189 * d);
    c.globalAlpha = (1 - d) * (0.42 + rand() * 0.55);
    cut(c, i % 4 ? "#fff1a8" : "#ffa353", x, y, (rand() + 0.18) * (29 + d * 42), 0.8 + rand() * (1 + d * 4));
  }
  c.globalAlpha = 1;
}
function tidalBands(c) {
  ground(
    c,
    wash(c, 238, 700, [
      [0, "#db9972"],
      [0.05, "#537483"],
      [0.13, "#277481"],
      [0.29, "#32a69b"],
      [0.41, "#52b4a2"],
      [0.57, "#208785"],
      [0.73, "#0e5664"],
      [1, "#0b293f"],
    ]),
    237,
    465,
  );
  fill(
    c,
    "#09415c36",
    "M0 269Q420 284 544 262L619 264 534 270 865 253H1000V308L736 313Q707 301 697 316L523 296 193 320 0 318Z",
  );
  fill(c, "#f5ca6545", "M0 420Q191 352 500 364Q792 371 1000 339V377Q767 389 695 399T288 423Q156 429 0 477Z");
  fill(c, "#f1ef882a", "M0 373Q172 322 399 361Q476 370 766 367L574 391 267 380 0 440Z");
  fill(c, "#00304850", "M0 492L112 473 241 478 343 506 383 504 299 468 541 515 723 504 965 440 1000 426V700H0Z");
}
function reefs(c) {
  fill(
    c,
    "#132d3f",
    "M0 501L49 518 70 512 106 524 133 570 144 575 168 611 209 625 222 669 335 700H0Z M1000 443L948 460 936 483 893 487 882 495 861 532 815 554 816 566 904 570 1000 562Z M686 541L728 521 756 519 805 540Z",
  );
  fill(
    c,
    "#466065",
    "M0 501L47 506 64 515 98 518 117 541 88 530 39 524 36 541Z M141 578L169 607 189 610 209 623 179 617 159 620Z M1000 437L945 458 937 483 909 484 887 493 857 538 881 525 905 491 946 489 958 462Z M686 541L728 521 756 519 769 525 733 527Z",
  );
  fill(
    c,
    "#bd8360",
    "M0 499L45 507 66 514 99 518 109 531 80 516 57 517 23 510Z M943 458L955 453 970 455 951 460 944 472Z M899 487L932 483 910 488 887 500Z M717 525L729 519 759 518 771 527 749 522Z",
  );
  fill(
    c,
    "#0a2131",
    "M0 569L56 605 91 599 126 631 235 661 248 700H0Z M1000 539L950 574 932 567 870 589 850 648 773 700H1000Z",
  );
  stroke(
    c,
    "#a4ded0",
    3,
    "M673 544L723 543 768 549M765 546Q802 547 843 540 M789 572L883 564 908 576 972 570 M904 556L951 548 M90 514L138 522 156 544 193 544 M129 562L157 562 190 586 226 590 M197 612L260 625 330 624",
  );
  stroke(
    c,
    "#a4ded0",
    1.7,
    "M701 550L754 554 M777 558 L828 552 M733 571L794 577 M844 575Q867 585 908 580 M171 552L255 549 M213 580L288 580 M230 600L292 608 M264 614L349 617",
  );
}
function weed(c) {
  const rand = dye(333);
  for (const [x, y, amount] of [
    [70, 605, 30],
    [140, 656, 26],
    [930, 631, 39],
    [970, 573, 14],
  ]) {
    for (let i = 0; i < amount; i++) {
      c.save();
      c.translate(x + (rand() - 0.5) * 175, y + rand() * 30);
      c.rotate(rand() * 2.6 - 1.3);
      const scale = 0.45 + rand() * 0.84;
      c.scale(scale, scale);
      fill(
        c,
        i % 5 ? "#0b2431" : "#224749",
        "M0 18 Q-13 -41 6 -72 Q-2 -38 0 18 M1 0 Q-1 -20 15 -24 Q8 -18 1 0 M-2 -24 Q-9 -45 -15 -42 Q-7 -39 -2 -24",
      );
      c.restore();
    }
  }
}
function water(c) {
  const rand = dye(354);
  tidalBands(c);
  for (let i = 0; i < 1680; i++) {
    const d = rand() ** 1.44,
      y = 240 + 464 * d,
      x = rand() * 1010;
    const len = (0.22 + rand()) * (22 + d * 82),
      size = (0.25 + rand()) * (1 + d * 6);
    c.globalAlpha = (0.14 + rand() * 0.5) * (1 - 0.57 * d);
    cut(c, ["#07354e", "#235168", "#87e2c4", "#fcdda2", "#b5f9df", "#004465"][i % 6], x, y, len, size);
  }
  c.globalAlpha = 1;
  glitter(c);
  for (let i = 0; i < 157; i++) {
    const d = rand(),
      x = rand() * 1000,
      y = 249 + 250 * d;
    cut(c, "#fff4c388", x, y, rand() * (8 + 19 * d), 0.4 + rand() * 1.4);
  }
}
function grain(c, w, h) {
  const rand = dye(21),
    paper = document.createElement("canvas");
  paper.width = paper.height = 139;
  const p = paper.getContext("2d"),
    pixels = p.createImageData(139, 139);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const tone = rand() > 0.53 ? 255 : 0;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = tone;
    pixels.data[i + 3] = rand() * 13;
  }
  p.putImageData(pixels, 0, 0);
  c.fillStyle = c.createPattern(paper, "repeat");
  c.fillRect(0, 0, w, h);
}
export function cove(canvas, w, h) {
  const c = canvas.getContext("2d", { alpha: false });
  c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  c.save();
  c.scale(w / 1000, h / 700);
  ground(
    c,
    wash(c, 0, 239, [
      [0, "#487697"],
      [0.34, "#af99a9"],
      [0.6, "#fb9d78"],
      [0.82, "#ffcc81"],
      [1, "#ffe3a0"],
    ]),
    0,
    250,
  );
  c.restore();
  sun(c, w, h);
  c.save();
  c.scale(w / 1000, h / 700);
  clouds(c);
  water(c);
  horizon(c);
  c.restore();
  c.save();
  c.translate(0, Math.min(10, Math.max(0, 66 - h * 0.153)));
  beacon(c, w, h);
  c.scale(w / 1000, h / 700);
  headland(c);
  c.restore();
  c.save();
  c.scale(w / 1000, h / 700);
  reefs(c);
  weed(c);
  c.restore();
  grain(c, w, h);
}
