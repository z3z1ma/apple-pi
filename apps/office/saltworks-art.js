import * as T from "./graphics.js";
import { paint, mesh } from "./architecture-kit.js";

const chalk = "#fff3cf",
  navy = "#14354a",
  sunset = "#e94d32",
  blue = "#27898b",
  honey = "#ffc859";
function shape(c, color, d) {
  c.fillStyle = color;
  c.fill(new Path2D(d));
}
function disk(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}
function type(c, color, font, text, x, y, width) {
  c.textAlign = "center";
  c.font = font;
  c.fillStyle = color;
  c.fillText(text, x, y, width);
}
function sign(c, text, sub, color) {
  c.fillStyle = color;
  c.fillRect(0, 0, 1024, 256);
  c.strokeStyle = honey;
  c.lineWidth = 5;
  c.strokeRect(9, 9, 1006, 238);
  for (const x of [28, 996]) for (const y of [27, 229]) disk(c, x, y, 6, honey);
  type(c, chalk, "bold 148px Georgia, serif", text, 512, 154, 884);
  type(c, honey, "bold 46px sans-serif", sub, 512, 219, 888);
  for (const x of [88, 936]) shape(c, honey, `M${x} 179 l6 16 16 6 -16 6 -6 16 -6 -16 -16 -6 16 -6Z`);
}
function subject(c, i, ink, sea) {
  if (i === 0) {
    shape(
      c,
      ink,
      "M14 369L92 341 148 363 181 400 220 465 264 489 98 464 16 479Z M62 234H142V252H62Z M69 198H135L102 151Z M79 189H86V241H79Z M117 189H124V241H117Z",
    );
    shape(c, chalk, "M77 250H127L146 366 102 349 59 393Z");
    shape(c, sunset, "M73 278H131L136 306H70Z");
    disk(c, 102, 216, 14, honey);
  } else if (i === 1) {
    shape(c, ink, "M83 427L419 420 358 476H154Z M270 421V111H260V421Z");
    shape(c, chalk, "M247 393L66 407Q199 233 246 143Z M284 153L290 395H414Q359 336 284 153Z");
    shape(c, sunset, "M270 109L346 134 270 149Z");
  } else if (i === 2) {
    shape(c, ink, "M10 472L10 249 116 140 210 236V472Z M191 493V302L275 205 380 299V487Z");
    for (let x = 41; x < 350; x += 49)
      for (let y = 322; y < 465; y += 62) {
        c.fillStyle = (x + y) % 3 ? honey : sea;
        c.fillRect(x, y, 21, 34);
      }
  } else {
    shape(c, chalk, "M27 308Q170 284 314 410L463 310 442 391 472 473 316 434Q138 554 39 376L120 371Z");
    disk(c, 146, 354, 10, ink);
    for (let x = 186; x < 301; x += 20) shape(c, sea, `M${x} 365q52 55 0 86q26 -54 0 -86`);
  }
}
function print(c, i) {
  const [sky, sun, sea, ink] = [
    [honey, sunset, blue, navy],
    ["#9fcbbe", chalk, "#497492", "#322a47"],
    ["#ee7652", honey, "#8b3844", "#432843"],
    ["#2b636f", chalk, "#12464a", "#102435"],
  ][i];
  c.fillStyle = chalk;
  c.fillRect(0, 0, 512, 768);
  c.save();
  c.beginPath();
  c.rect(25, 25, 462, 592);
  c.clip();
  c.fillStyle = sky;
  c.fillRect(0, 0, 512, 768);
  disk(c, 306, 261, 152, sun);
  c.fillStyle = sea;
  c.fillRect(0, 375, 512, 279);
  for (let j = 0; j < 32; j++) {
    c.fillStyle = j % 3 ? sun : ink;
    c.fillRect(180 + 134 * Math.sin(j * 7), 380 + j * 7, 142 + Math.sin(j) * 72, 2 + (j % 4));
  }
  subject(c, i, ink, sea);
  for (let j = 0; j < 4; j++) {
    const x = 110 + j * 93,
      y = 98 + 67 * Math.sin(j * 4);
    shape(c, ink, `M${x} ${y}q31 -5 47 8q19 -24 60 -26q-29 11 -59 46q-13 -15 -48 -28`);
  }
  for (let j = 0; j < 4; j++)
    for (let v = -1; v < 4; v++) {
      const x = v * 182 + j * 36,
        y = 480 + j * 39;
      shape(c, j % 2 ? ink : sea, `M${x} ${y + 30}q138 -105 182 0v76h-182Z`);
      shape(c, chalk, `M${x} ${y + 35}q70 -69 132 -53q-65 0 -132 53`);
    }
  c.restore();
  type(c, ink, "bold 73px Georgia, serif", ["BEACON", "OFFING", "PORT", "SHOAL"][i], 256, 693, 454);
  type(c, ink, "bold 23px sans-serif", "S A L T W O R K S    •    0" + (i + 1), 256, 733, 460);
}
function tray(c) {
  c.fillStyle = "#a75a39";
  c.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 72; i++) {
    const x = (i % 12) * 85 + 6,
      y = Math.floor(i / 12) * 85 + 6;
    c.fillStyle = "#342333";
    c.fillRect(x, y, 78, 78);
    c.fillStyle = ["#734133", "#794e3e", "#56434a", "#886045"][i % 4];
    c.fillRect(x + 6, y + 12, 66, 64);
    type(
      c,
      chalk,
      "bold 64px serif",
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&!.,?→#*+~"[i],
      x + 39,
      y + 64,
      64,
    );
  }
}
const shops = [
  "The Sail Loft",
  "Mariner Glass",
  "Tidepool Dye",
  "The Ropery",
  "Kestrel",
  "Book & Bell",
  "Copper Finch",
  "Pale Ale",
];
// One sheet of ink for every printed surface, including the hanging editions.
export function impressions() {
  const rects = new Map();
  const map = paint(2048, 2048, (c) => {
    function piece(id, x, y, w, h, draw) {
      rects.set(id, [x, y, w, h]);
      c.save();
      c.translate(x, y);
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      draw();
      c.restore();
    }
    for (let i = 0; i < 4; i++) piece(i, i * 512, 0, 512, 768, () => print(c, i));
    piece("press", 0, 768, 1024, 256, () => sign(c, "SALTWORKS", "L E T T E R P R E S S", navy));
    piece("mark", 1024, 768, 1024, 256, () => sign(c, "MERIDIAN", "Nº  07    /    PLATEN", "#163e39"));
    piece("tray", 0, 1024, 1024, 512, () => tray(c));
    for (let i = 0; i < 8; i++)
      piece("shop" + i, 1024, i * 128 + 1024, 1024, 128, () => {
        c.fillStyle = [navy, "#923d31", "#2f6361", "#653852"][i % 4];
        c.fillRect(0, 0, 1024, 128);
        c.strokeStyle = honey;
        c.lineWidth = 4;
        c.strokeRect(8, 7, 1008, 114);
        type(c, chalk, "bold 92px Georgia, serif", shops[i], 512, 94, 920);
      });
    piece("specimen", 0, 1536, 1024, 512, () => {
      c.fillStyle = chalk;
      c.fillRect(0, 0, 1024, 512);
      type(c, sunset, "bold 146px Georgia, serif", "Aa Bb Cc &", 512, 155, 964);
      type(c, navy, "bold 72px serif", "TYPE  •  SAMPLES", 512, 246, 940);
      for (let i = 0; i < 3; i++)
        type(
          c,
          navy,
          "bold 52px Georgia, serif",
          ["A B C D E F G H I J K L M", "N O P Q R S T U V W X Y Z", "0 1 2 3 4 5 6 7 8 9"][i],
          512,
          324 + i * 67,
          946,
        );
    });
  });
  const ink = new T.MeshLambertMaterial({
    map,
    emissiveMap: map,
    emissive: 0x775748,
    emissiveIntensity: 0.28,
    side: T.DoubleSide,
  });
  return (g, id, x, y, z, w, h) => {
    const [u, v, a, b] = rects.get(id);
    const geo = new T.PlaneGeometry(w, h),
      uv = geo.attributes.uv;
    for (let j = 0; j < 4; j++)
      uv.setXY(j, (u + 3 + uv.getX(j) * (a - 6)) / 2048, 1 - (v + 3 + (1 - uv.getY(j)) * (b - 6)) / 2048);
    return mesh(g, geo, ink, x, y, z);
  };
}

// The neighbours are closed shops. Paint domestic silhouettes behind the
// glazing so that the street changes character when the windows light up.
function display(c, i) {
  const band = c.createLinearGradient(0, 0, 0, 320);
  band.addColorStop(0, "#b6d6e9");
  band.addColorStop(0.62, "#fff9eb");
  band.addColorStop(1, "#f8bba7");
  c.fillStyle = band;
  c.fillRect(0, 0, 256, 320);
  const dark = "#3e3650",
    mid = "#705e69";
  if (i === 0) {
    for (let j = 0; j < 4; j++) {
      const y = 109 + j * 67;
      for (let q = 0; q < 17; q++) {
        const h = 27 + ((21 * q + 12 * j) % 34);
        c.fillStyle = [dark, mid, "#a96458", "#516575"][(j + q) % 4];
        c.fillRect(3 + q * 15, y - h, 13, h);
        c.fillStyle = "#f8ce97";
        c.fillRect(4 + q * 15, y - 8, 11, 2);
      }
      c.fillStyle = dark;
      c.fillRect(0, y, 256, 8);
    }
  } else if (i === 1) {
    for (let j = 0; j < 8; j++) {
      c.save();
      c.translate(35 + (j % 4) * 61, 173 + 133 * Math.floor(j / 4));
      c.scale(0.81, 1 + 0.26 * Math.sin(13 * j));
      shape(c, [mid, dark, "#526765", "#665163"][j % 4], "M-23 0V-51Q-23 -74 -8 -76V-107H8V-76Q23 -74 23 -51V0Z");
      c.fillStyle = "#ffdaab";
      c.fillRect(-19, -47, 38, 25);
      c.restore();
    }
    c.fillStyle = dark;
    c.fillRect(0, 171, 256, 7);
    c.fillRect(0, 302, 256, 22);
  } else if (i === 2) {
    shape(
      c,
      dark,
      "M14 237H249L213 279H53Z M138 236V41H143V236Z M124 219H31L124 81Z M153 221H237L153 62Z M140 44H178L140 62Z M105 267H164V304H105Z M0 290H256V321H0Z",
    );
  } else {
    shape(c, mid, "M0 0H106Q91 122 21 184L68 320H0Z M256 0H183Q204 157 238 178L201 320H256Z");
    c.fillStyle = dark;
    c.fillRect(172, 0, 4, 67);
    disk(c, 174, 79, 23, chalk);
    shape(c, dark, "M144 79H204L183 51H167Z M54 266H119L108 320H62Z");
    for (let j = 0; j < 9; j++) {
      c.save();
      c.translate(84, 269);
      c.rotate(Math.sin(j * 7));
      shape(c, dark, `M0 0q-24 -57 0 ${-67 - (j % 4) * 13}q16 48 0 ${67 + (j % 4) * 13}`);
      c.restore();
    }
  }
  shape(c, "#fff9dc39", "M0 218L131 0H185L0 287Z M8 320L211 0H232L26 320Z");
}
export function shopGlass() {
  const map = paint(1024, 320, (c) => {
    for (let i = 0; i < 4; i++) {
      c.save();
      c.translate(i * 256, 0);
      c.beginPath();
      c.rect(0, 0, 256, 320);
      c.clip();
      display(c, i);
      c.restore();
    }
  });
  return new T.MeshLambertMaterial({ map, color: 0x709db1, emissiveMap: map, emissive: 0xffb761 });
}
