import { BufferGeometry, CanvasTexture, Float32BufferAttribute, SRGBColorSpace } from "./graphics.js";

// One side elevation drives both the painted markings and the sculpture. A unit
// is 1/1000 of a body length. Stations: nose to tail, crown, belly, half-beam.
const ink = "#101736",
  gold = "#ffcd23",
  milk = "#fffde6";
const plates = {
  clownfish: {
    stations: [
      [0, 499, 519, 8],
      [28, 464, 557, 37],
      [75, 423, 597, 61],
      [145, 375, 640, 81],
      [228, 341, 660, 94],
      [315, 329, 669, 98],
      [410, 333, 665, 95],
      [500, 352, 645, 80],
      [588, 385, 612, 59],
      [667, 428, 571, 38],
      [739, 448, 551, 23],
      [802, 450, 548, 11],
    ],
    back: [
      [144, 406],
      [206, 318],
      [252, 287],
      [292, 292],
      [333, 308],
      [377, 307],
      [420, 332],
      [486, 316],
      [550, 318],
      [603, 334],
      [637, 362],
      [644, 391],
      [627, 429],
    ],
    belly: [
      [418, 621],
      [512, 667],
      [576, 668],
      [609, 656],
      [636, 611],
      [629, 570],
    ],
    tail: [
      [758, 457],
      [861, 401],
      [914, 393],
      [953, 406],
      [984, 438],
      [1000, 486],
      [996, 531],
      [978, 565],
      [943, 594],
      [896, 604],
      [840, 586],
      [758, 541],
    ],
    wing: [241, 503, 89, 197, 115, "#ff8423", ink],
    eye: [114, 467, 39, "#ff9f36"],
    mouth: [508, 59],
    hues: ["#ff982e", "#ff580b", "#ff7c13", "#ffd569"],
    paint(c) {
      for (const [line, width] of [
        ["M158 286 Q269 450 168 695", 89],
        ["M461 248 C521 404 320 412 443 500 Q490 530 429 714", 82],
        ["M729 394 Q697 503 731 605", 53],
      ]) {
        stroke(c, line, ink, width + 31);
        stroke(c, line, milk, width);
      }
    },
  },
  tang: {
    stations: [
      [0, 506, 529, 6],
      [27, 464, 553, 27],
      [67, 408, 586, 47],
      [130, 352, 635, 63],
      [218, 306, 679, 81],
      [318, 281, 702, 88],
      [424, 284, 707, 86],
      [516, 305, 695, 75],
      [602, 342, 652, 58],
      [671, 398, 596, 39],
      [737, 449, 557, 23],
      [811, 457, 547, 9],
    ],
    back: [
      [85, 418],
      [177, 302],
      [244, 269],
      [335, 252],
      [436, 252],
      [523, 264],
      [607, 294],
      [683, 327],
      [739, 371],
      [742, 395],
      [695, 431],
    ],
    belly: [
      [308, 678],
      [368, 737],
      [426, 750],
      [498, 748],
      [579, 727],
      [638, 695],
      [687, 652],
      [720, 589],
      [694, 554],
    ],
    tail: [
      [752, 456],
      [901, 369],
      [1000, 334],
      [960, 420],
      [950, 501],
      [964, 593],
      [1000, 670],
      [882, 624],
      [752, 542],
    ],
    wing: [226, 508, 82, 181, 92, "#2f69fc", gold],
    eye: [119, 447, 34, "#60c8ff"],
    mouth: [517, 45],
    hues: ["#2568ef", "#1948fa", "#108aff", "#7ae8fa"],
    paint(c) {
      fill(
        c,
        `M20 496 Q130 402 184 376 C335 307 528 371 627 333 L805 464 L830 548
        Q696 530 605 637 C541 446 437 480 304 469 Q255 466 212 426 L90 464Z`,
        ink,
      );
      fill(c, "M303 420 C335 361 574 384 587 426 C584 483 346 462 303 420", "#2076ff");
      fill(c, "M608 508 L1005 300 V700 Z", gold);
      stroke(c, "M708 319 Q742 365 739 397 Q662 366 507 349", ink, 32);
    },
  },
  bannerfish: {
    stations: [
      [0, 593, 624, 9],
      [33, 565, 630, 24],
      [71, 534, 642, 33],
      [122, 452, 682, 44],
      [177, 365, 724, 54],
      [255, 281, 768, 64],
      [341, 235, 790, 74],
      [427, 233, 780, 76],
      [516, 261, 742, 70],
      [598, 314, 677, 56],
      [673, 379, 603, 38],
      [747, 445, 556, 22],
      [812, 454, 549, 12],
    ],
    back: [
      [233, 342],
      [295, 236],
      [346, 148],
      [394, 103],
      [427, 185],
      [471, 218],
      [532, 220],
      [595, 234],
      [656, 264],
      [701, 301],
      [727, 348],
      [740, 415],
      [707, 438],
    ],
    belly: [
      [259, 725],
      [302, 815],
      [345, 844],
      [442, 808],
      [554, 757],
      [663, 677],
      [706, 631],
      [730, 590],
      [688, 547],
    ],
    tail: [
      [758, 452],
      [875, 372],
      [930, 353],
      [969, 352],
      [994, 419],
      [1000, 515],
      [989, 596],
      [968, 649],
      [882, 625],
      [758, 545],
    ],
    wing: [284, 530, 69, 189, 122, "#ffc214", "#fff08e"],
    eye: [155, 527, 40, "#b6bebc"],
    mouth: [612, 46],
    hues: ["#fffcdb", "#fffbed", "#fffdf3", "#d5eee9"],
    paint(c) {
      fill(c, "M414 115 Q830 286 864 257 L1100 333 L1090 702 L768 584 Q664 316 414 115", gold);
      fill(c, "M25 506 L99 526 Q177 510 162 343 L267 275 Q224 518 57 604Z", ink);
      fill(c, "M326 149 Q359 312 546 423 Q398 595 376 859 L251 841 Q236 583 404 438 Q306 325 292 223Z", ink);
      fill(c, "M504 198 Q723 358 760 530 Q726 657 590 744 Q670 464 461 222Z", ink);
    },
  },
  fusilier: {
    stations: [
      [0, 502, 515, 7],
      [47, 465, 550, 31],
      [114, 432, 578, 50],
      [203, 404, 597, 67],
      [318, 390, 606, 73],
      [438, 402, 601, 65],
      [561, 426, 581, 53],
      [669, 458, 553, 35],
      [753, 473, 533, 17],
      [818, 473, 531, 10],
    ],
    back: [
      [169, 450],
      [225, 389],
      [301, 337],
      [331, 352],
      [404, 377],
      [505, 388],
      [584, 405],
      [625, 426],
      [589, 456],
    ],
    belly: [
      [435, 575],
      [573, 616],
      [624, 603],
      [664, 572],
      [610, 544],
    ],
    tail: [
      [771, 481],
      [883, 378],
      [1000, 317],
      [891, 499],
      [997, 679],
      [887, 622],
      [771, 525],
    ],
    wing: [182, 498, 62, 145, 61, "#96cde3", "#caedff"],
    eye: [94, 489, 30, "#ffe599"],
    mouth: [508, 41],
    hues: ["#459cbe", "#459df4", "#c1eaff", "#fffbe3"],
    paint(c) {
      fill(c, "M788 420 L1030 253 V713 L794 567Z", gold);
      fill(c, "M7 498 Q140 337 363 366 L802 358 L857 511 Q321 405 7 498", gold);
      stroke(c, "M143 498 Q463 469 813 507", "#faffeb", 7);
      stroke(c, "M160 472 Q433 438 800 492", "#287bb1", 10);
    },
  },
};

function stroke(c, path, color, width) {
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke(new Path2D(path));
}
function fill(c, path, color) {
  c.fillStyle = color;
  c.fill(new Path2D(path));
}
function spot(c, x, y, r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
}
function features(c, { eye: [x, y, r, iris], mouth: [lip, width], wing: [base] }) {
  // Operculum, nostril, mouth and corneal double reflection.
  stroke(c, `M${base - 12} ${y - 35} q43 89 -36 155`, "#3519255c", 7);
  stroke(c, `M${base - 6} ${y - 35} q43 89 -36 155`, "#fffad654", 4);
  spot(c, x * 0.46, y + 1, 5, "#160e2899");
  stroke(c, `M-10 ${lip} q${width} 14 ${width + 10} -2`, ink, 6);
  spot(c, x, y, r + 4, "#2b132390");
  spot(c, x, y, r, ink);
  spot(c, x, y, r * 0.88, iris);
  spot(c, x - 1, y - 1, r * 0.69, "#050919");
  spot(c, x - r * 0.28, y - r * 0.34, r * 0.2, "white");
  spot(c, x + r * 0.23, y + r * 0.3, r * 0.08, "#aad6f2");
}

function fins(c, id, plate) {
  // Cut around the body so the inked margins stop where the fins join it.
  const spine = plate.stations.map(([x, y]) => [x, y]);
  const gut = plate.stations.map(([x, , y]) => [x, y]).reverse();
  c.save();
  c.clip(new Path2D("M-12 -250 H1012 V970 H-12 Z M" + spine.concat(gut).join("L") + " Z"), "evenodd");
  for (const fin of [plate.back, plate.belly, plate.tail]) {
    const path = "M" + fin.join("L");
    stroke(c, path, id === "clownfish" || id === "tang" ? ink : "#fffaca99", fin === plate.tail ? 42 : 30);
    stroke(c, path, "#fffccdcb", 6);
    const x = fin[0][0],
      y = fin[0][1];
    for (let i = 1; i < fin.length; i++) {
      const [a, b] = fin[i - 1],
        [d, e] = fin[i];
      for (let t = 0; t < 1; t += 0.25) {
        const px = a + (d - a) * t,
          py = b + (e - b) * t;
        stroke(
          c,
          `M${px} ${py} L${fin === plate.tail ? x : px - 45} ${fin === plate.tail ? 500 : y}`,
          "#fff2cc4a",
          2.5,
        );
      }
    }
  }
  c.restore();
}

function pigment(id, plate) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d");
  c.setTransform(1, 0, 0, 0.84, 12, 210);
  const base = c.createLinearGradient(0, 312, 0, 690);
  plate.hues.forEach((color, i) => base.addColorStop(i / 3, color));
  c.fillStyle = base;
  c.fillRect(-12, -250, 1024, 1220);
  plate.paint(c);
  // Scalloped rows of scales, picked out by the light on their leading edges.
  for (let i = 0; i < 27; i++) {
    c.beginPath();
    for (let x = 205 + (i % 2) * 10; x < 787; x += 20) {
      c.moveTo(x, 283 + i * 16);
      c.quadraticCurveTo(x + 13, 291 + i * 16, x, 299 + i * 16);
    }
    c.lineWidth = 2;
    c.strokeStyle = i % 3 === 0 ? "#fff7e629" : "#662f4d17";
    c.stroke();
  }
  fins(c, id, plate);
  features(c, plate);
  // Reserve two clear atlas patches above the back for paired fins and pennant.
  c.fillStyle = milk;
  c.fillRect(297, -248, 708, 275);
  c.fillStyle = plate.wing[5];
  c.fillRect(0, -244, 269, 226);
  c.fillStyle = plate.wing[6];
  c.fillRect(205, -244, 60, 226);
  for (let i = 0; i <= 12; i++) stroke(c, `M8 -135 L253 ${-226 + i * 16}`, "#ffeecd7a", 4);
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  return map;
}

// Paired strips meet along the spine; the two sides share vertices and normals.
export function fishArt(id) {
  const plate = plates[id],
    coords = [],
    uv = [],
    triangles = [],
    flex = [];
  function vertex(x, y, z = 0, u = x, v = y, sail = 0) {
    coords.push(0.5 - x * 0.001, 0.5 - y * 0.001, z * 0.001);
    uv.push((u + 12) / 1024, 1 - (v * 0.84 + 210) / 1024);
    flex.push(sail);
    return flex.length - 1;
  }
  const n = id === "fusilier" ? 10 : 14;
  for (const [x, top, bottom, w] of plate.stations) {
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n;
      const j = vertex(x, (top + bottom + (bottom - top) * Math.cos(a)) * 0.5, w * Math.sin(a));
      const next = i === n - 1 ? j - n + 1 : j + 1;
      if (j >= n) triangles.push(j - n, next, j, j - n, next - n, next);
    }
  }
  const last = flex.length - n;
  for (let i = 2; i < n; i++) triangles.push(0, i, i - 1, last, last + i - 1, last + i);
  function strip(pairs) {
    const start = flex.length;
    for (const [a, b] of pairs) {
      const j = vertex(...a);
      vertex(...b);
      if (j > start) triangles.push(j - 2, j - 1, j, j, j - 1, j + 1);
    }
  }
  for (const fin of [plate.back, plate.belly])
    strip(
      fin.map(([x, y]) => [
        [x, 500],
        [x, y],
      ]),
    );
  strip(
    plate.tail.map(([x, y], i) => [
      [753, 460 + (80 * i) / (plate.tail.length - 1)],
      [x, y],
    ]),
  );
  const [x, y, z, w, h] = plate.wing;
  for (const side of [1, -1]) {
    strip(
      [
        [0, -0.13, 0.22],
        [0.33, -0.34, 0.61],
        [0.73, -0.44, 0.86],
        [0.94, -0.07, 0.85],
        [1, 0.24, 0.5],
      ].map(([t, a, b]) =>
        [a, b].map((k) => [
          x + t * w,
          y + h * (k + t * 0.29),
          side * (z - 13 + t * 112),
          12 + t * 230,
          -167 + k * 132,
          t * side,
        ]),
      ),
    );
  }
  if (id === "bannerfish") {
    strip(
      [
        [325, 252, 83],
        [372, 145, 68],
        [438, 58, 59],
        [527, -14, 51],
        [628, -51, 42],
        [742, -82, 36],
        [851, -129, 28],
        [960, -217, 4],
      ].map(([a, b, d], i) => [
        [a, b, 0, 400, -180, i / 10],
        [a + d, b + d, 0, 500, -70, i / 10],
      ]),
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(coords, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  geometry.setAttribute("sail", new Float32BufferAttribute(flex, 1));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return { geometry, map: pigment(id, plate) };
}
