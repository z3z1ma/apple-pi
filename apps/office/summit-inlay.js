import { paint } from "./garden-art.js";

const tau = Math.PI * 2;
const gold = "#e3ad65",
  ivory = "#ffedbb",
  midnight = "#162e40";

function cedar(c, rand) {
  const colors = ["#ae6745", "#b87149", "#c27c52", "#ba7048", "#ca8356", "#c0784d"];
  c.fillStyle = "#623b32";
  c.fillRect(0, 0, 1536, 1536);
  for (let row = 0; row < 48; row++) {
    const y = row * 32;
    c.fillStyle = colors[Math.floor(rand() * colors.length)];
    c.fillRect(0, y, 1536, 30);
    c.fillStyle = "#ffda9680";
    c.fillRect(0, y, 1536, 1.8);
    for (let n = 0; n < 174; n++) {
      c.fillStyle = n % 2 ? "#59241723" : "#fff4c121";
      c.fillRect(rand() * 1536, y + 1 + rand() * 28, 22 + rand() * 191, 0.9);
    }
    for (let join = 64 + Math.floor(rand() * 342); join < 1536; join += 382 + Math.floor(rand() * 155)) {
      c.fillStyle = "#613726";
      c.fillRect(join, y, 2, 31);
      for (const d of [-8, 9]) {
        c.fillRect(join + d, y + 6, 3, 3);
        c.fillRect(join + d, y + 21, 3, 3);
      }
    }
  }
  const shade = c.createRadialGradient(768, 768, 462, 768, 768, 900);
  shade.addColorStop(0, "#4d250d00");
  shade.addColorStop(1, "#281a2660");
  c.fillStyle = shade;
  c.fillRect(0, 0, 1536, 1536);
  for (const [margin, color, width] of [
    [16, midnight, 27],
    [33, gold, 6],
    [44, "#68392b", 3],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.strokeRect(margin, margin, 1536 - 2 * margin, 1536 - 2 * margin);
  }
}
function circle(c, r, color, width) {
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  if (width) {
    c.lineWidth = width;
    c.strokeStyle = color;
    c.stroke();
  } else {
    c.fillStyle = color;
    c.fill();
  }
}
function gradations(c) {
  for (let i = 0; i < 360; i++) {
    c.fillStyle = i % 30 ? gold : ivory;
    const width = i % 5 ? 1.4 : 3.5;
    const height = i % 5 ? 9 : i % 30 ? 17 : 29;
    c.fillRect(-width / 2, -351, width, height);
    c.rotate(tau / 360);
  }
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (let i = 0; i < 16; i++) {
    c.fillStyle = ivory;
    if (i % 4 === 0) {
      c.font = "bold 39px Georgia,serif";
      c.fillText("NESW"[i / 4], 0, -295);
    } else if (i % 2 === 0) {
      c.font = "bold 20px Georgia,serif";
      c.fillText(["NE", "SE", "SW", "NW"][(i - 2) / 4], 0, -295);
    } else {
      c.save();
      c.translate(0, -296);
      circle(c, 4, gold);
      c.restore();
    }
    c.rotate(tau / 16);
  }
}
function rose(c) {
  for (let i = 0; i < 16; i++) {
    const len = i % 2 ? 156 : i % 4 ? 215 : 269;
    const width = i % 2 ? 16 : 29;
    for (const side of [-1, 1]) {
      c.beginPath();
      c.moveTo(0, -len);
      c.lineTo(width * side, -90);
      c.lineTo(0, -60);
      c.closePath();
      c.fillStyle = side < 0 ? ivory : "#bd7742";
      if (i === 0) c.fillStyle = side < 0 ? "#ff834b" : "#cf422c";
      c.fill();
    }
    c.rotate(tau / 16);
  }
}
function compass(c, rand) {
  c.translate(768, 512);
  circle(c, 384, "#532d21");
  circle(c, 380, gold);
  circle(c, 370, midnight);
  const sky = c.createRadialGradient(0, 0, 74, 0, 0, 260);
  sky.addColorStop(0, "#183544");
  sky.addColorStop(1, "#2d6268");
  circle(c, 262, sky);
  for (let i = 0; i < 490; i++) {
    const a = rand() * tau,
      r = Math.sqrt(rand()) * 260,
      size = 0.7 + rand() ** 6 * 2.2;
    c.fillStyle = "#f8e7b9";
    c.fillRect(r * Math.sin(a), r * Math.cos(a), size, size);
  }
  for (const r of [133, 196, 260, 267, 321, 355, 363]) circle(c, r, gold, r === 260 ? 5 : 1.8);
  gradations(c);
  rose(c);
  circle(c, 96, midnight);
  circle(c, 90, gold, 5);
  circle(c, 78, gold, 2);
}
export function decking(rand) {
  return paint(1536, 1536, (c) => {
    cedar(c, rand);
    compass(c, rand);
  });
}
