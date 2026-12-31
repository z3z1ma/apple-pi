import * as T from "./graphics.js";
import { paint } from "./architecture-kit.js";

function cloth(w, h, draw) {
  const map = paint(w, h, (c) => {
    draw(c);
    for (let y = 0; y < h; y += 3) {
      c.fillStyle = "#fff0c01a";
      c.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 4) {
      c.fillStyle = "#1c0b241a";
      c.fillRect(x, 0, 1, h);
    }
  });
  return new T.MeshLambertMaterial({
    map,
    emissiveMap: map,
    emissive: 0x84604a,
    emissiveIntensity: 0.55,
    side: T.DoubleSide,
  });
}
const leaf =
  "M0 -77 L9 -40 L18 -49 L15 -19 L47 -57 L41 -35 L58 -40 L32 -9 L76 -21 L62 -4 L74 -1 L30 22 L54 36 L16 37 L4 31 L7 68 L0 70 L-2 32 L-21 37 L-55 32 L-33 21 L-73 0 L-59 -5 L-71 -21 L-31 -12 L-55 -43 L-40 -36 L-44 -55 L-15 -18 L-17 -47 L-9 -41 Z";
function maple(c, x, y, scale, rotation = 0) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  c.rotate(rotation);
  c.fill(new Path2D(leaf));
  c.restore();
}
function waves(c) {
  c.strokeStyle = "#82b8b9a0";
  c.lineWidth = 2;
  for (let i = 0; i < 15; i++) {
    const y = 323 + i * 6;
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(120, y + 64, 389, y - 114, 640, y + 72);
    c.stroke();
  }
}
export function noren(center) {
  return cloth(640, 416, (c) => {
    const gradient = c.createLinearGradient(0, 0, 0, 416);
    gradient.addColorStop(0, "#102140");
    gradient.addColorStop(0.74, "#254274");
    gradient.addColorStop(1, "#396388");
    c.fillStyle = gradient;
    c.fillRect(0, 0, 640, 416);
    waves(c);
    c.strokeStyle = "#ebc77d";
    c.lineWidth = 4;
    c.strokeRect(14, 13, 612, 388);
    c.fillStyle = "#fff6da";
    if (center) {
      c.textAlign = "center";
      c.font = "110px Georgia,serif";
      c.fillText("Mistfall", 320, 211);
      c.font = "bold 27px system-ui";
      c.fillText("T E A   H O U S E", 320, 276);
    } else {
      c.beginPath();
      c.arc(320, 194, 114, 0, 7);
      c.stroke();
      maple(c, 320, 191, 1.2, 0.13);
      c.fillStyle = "#da5a36";
      maple(c, 470, 276, 0.36, 0.65);
    }
  });
}
export function rushes() {
  return cloth(768, 384, (c) => {
    c.fillStyle = "#e2c68b";
    c.fillRect(0, 0, 768, 384);
    for (let i = 0; i < 768; i += 5) {
      c.fillStyle = "#795e4740";
      c.fillRect(i, 0, 2, 384);
      c.fillStyle = "#ffecb365";
      c.fillRect(i + 2, 0, 1, 384);
    }
    for (const y of [0, 362]) {
      c.fillStyle = "#253749";
      c.fillRect(0, y, 768, 22);
      c.strokeStyle = "#9f9664";
      c.lineWidth = 1.6;
      c.beginPath();
      for (let i = 0; i < 768; i += 16) {
        c.moveTo(i, y + 10);
        c.lineTo(i + 8, y + 3);
        c.lineTo(i + 16, y + 10);
        c.lineTo(i + 8, y + 17);
        c.closePath();
      }
      c.stroke();
    }
  });
}
function ridge(c, i) {
  const base = 420 + i * 113;
  const g = c.createLinearGradient(0, base - 196, 0, base + 80);
  g.addColorStop(0, ["#689798", "#325866", "#183b4a", "#142939"][i]);
  g.addColorStop(1, "#efebd9");
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(0, base + 240);
  for (let x = 0; x <= 514; x += 2) {
    const y =
      base +
      106 * Math.sin(x * 0.009 + i * 2.57) +
      28 * Math.cos(x * 0.039 + i) +
      4 * Math.sin(0.54 * x) +
      9 * Math.cos(0.15 * x + i);
    c.lineTo(x, y);
  }
  c.lineTo(514, base + 240);
  c.fill();
}
export function mistScroll() {
  return cloth(512, 1024, (c) => {
    c.fillStyle = "#f9efd8";
    c.fillRect(0, 0, 512, 1024);
    c.fillStyle = "#e76944";
    c.beginPath();
    c.arc(313, 232, 96, 0, 7);
    c.fill();
    for (let i = 0; i < 4; i++) ridge(c, i);
    c.strokeStyle = "#233543";
    c.lineWidth = 5;
    for (const [x, y] of [
      [202, 233],
      [159, 212],
      [213, 196],
    ]) {
      c.beginPath();
      c.moveTo(x - 18, y - 12);
      c.quadraticCurveTo(x - 1, y - 8, x, y);
      c.quadraticCurveTo(x + 2, y - 10, x + 24, y - 13);
      c.stroke();
    }
    c.fillStyle = "#a63628";
    c.fillRect(57, 906, 50, 50);
    c.fillStyle = "#fff6da";
    maple(c, 82, 931, 0.28);
  });
}
export function shade() {
  const map = paint(512, 336, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 336);
    g.addColorStop(0, "#b54120");
    g.addColorStop(0.24, "#ffbb64");
    g.addColorStop(0.49, "#fff7b4");
    g.addColorStop(0.78, "#ffb25a");
    g.addColorStop(1, "#c64124");
    c.fillStyle = g;
    c.fillRect(0, 0, 512, 336);
    c.fillStyle = "#ab3627";
    for (let i = 0; i < 4; i++) maple(c, i * 128 + 64, 168, 0.6, 0.17);
    c.fillStyle = "#67253d70";
    for (let y = 0; y < 336; y += 13) c.fillRect(0, y, 512, 2);
  });
  return new T.MeshBasicMaterial({ map });
}

function crane(c, x, y, size) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  c.fillStyle = "#202439";
  c.fill(new Path2D("M-50 12 Q-88 30 -151 21 L-92 19 L-146 11 L-39 8 Z M83 -3 L145 7 L80 6 Z"));
  c.fillStyle = "#fffce3";
  c.fill(
    new Path2D(
      "M-110 2 Q-60 -4 -23 -22 Q-6 -31 21 -9 C46 8 61 -13 78 -12 Q97 -10 97 4 Q81 2 75 4 C42 18 -13 27 -49 16 Z",
    ),
  );
  c.fill(new Path2D("M-28 6 Q-54 -25 -79 -110 Q-41 -108 8 -6 Q26 -51 57 -79 Q32 -36 28 -2 Z"));
  c.fillStyle = "#192837";
  c.fill(
    new Path2D("M-55 -42 L-110 -125 L-87 -112 L-94 -129 L-72 -110 L-73 -121 L-45 -92 L-40 -110 L-30 -77 L-50 -75 Z"),
  );
  c.fillStyle = "#f74b32";
  c.beginPath();
  c.arc(83, -9, 7, 0, 7);
  c.fill();
  c.restore();
}
export function autumn() {
  return cloth(1024, 512, (c) => {
    const sky = c.createLinearGradient(0, 10, 0, 510);
    sky.addColorStop(0, "#172d53");
    sky.addColorStop(0.55, "#41707e");
    sky.addColorStop(1, "#e5944d");
    c.fillStyle = sky;
    c.fillRect(0, 0, 1024, 512);
    c.fillStyle = "#ffcc69";
    c.beginPath();
    c.arc(659, 194, 100, 0, 7);
    c.fill();
    c.fillStyle = "#ffe2a280";
    for (let i = 0; i < 13; i++) c.fillRect(30 + ((i * 233) % 740), 140 + ((i * 37) % 187), 153 + i * 11, 2.3);
    c.fillStyle = "#361d37";
    c.fill(new Path2D("M-10 474 Q184 332 215 211 L291 82 L265 214 Q352 175 441 45 Q401 176 244 261 Q183 414 66 517Z"));
    for (let i = 0; i < 57; i++) {
      c.fillStyle = ["#f09631", "#db3e35", "#a63533", "#ffd975"][i % 4];
      const x = (i * 123) % 370;
      maple(c, 94 + x, 224 - x * 0.3 + 98 * Math.sin(i * 2.27), 0.45 - 0.18 * Math.sin(i), i);
    }
    crane(c, 616, 204, 0.94);
    crane(c, 771, 262, 0.66);
    c.fillStyle = "#ffa753";
    maple(c, 819, 401, 0.45, 2);
    maple(c, 468, 282, 0.28, 1);
  });
}
