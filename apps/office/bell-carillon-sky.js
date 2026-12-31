import { pitches } from "./bell-score.js";
import { sides } from "./voyage-port-kit.js";

// The reverse enamel: every pitch has a star in the bird's wake.
// Paint and projected light share one registration, 320 design units per metre.
export const starY = (i) => 144 - Math.cos((i - 7) * 0.208) * 96 + 17 * Math.sin(i * 2.34);
const ivory = "#ffebaf",
  gilt = "#efaa61",
  sea = "#216884",
  sky = "#142f50";
function disc(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}
function enamel(c, color, d) {
  c.fillStyle = color;
  c.fill(new Path2D(d));
}
function gull(c) {
  c.save();
  c.translate(480, 147);
  disc(c, 0, 0, 68, gilt);
  disc(c, 0, 0, 63, "#d76542");
  disc(c, 0, 0, 55, "#f8914a");
  disc(c, 0, 0, 51, "#ffd479");
  enamel(
    c,
    sky,
    "M-5 5 Q-73 -68 -164 -49 Q-100 -32 -66 -3 L-94 -11 L-44 14 L-81 28 L-22 23 Q16 34 48 6 L74 1 Q52 -11 37 -8 Q24 -7 18 -3 Q63 -51 127 -72 Q42 -65 -5 5Z",
  );
  enamel(
    c,
    ivory,
    "M-15 9 Q-86 -51 -151 -47 Q-82 -21 -54 6 L-76 0 L-38 17 L-56 23 L-19 19 Q14 29 47 2 L62 0 Q43 -10 28 -1 L7 11 Q44 -38 105 -65 Q45 -52 -2 13Z",
  );
  enamel(
    c,
    sea,
    "M-22 11 Q-77 -34 -136 -44 Q-85 -29 -48 5 L-61 -6Z M13 -1 Q42 -29 79 -48 L60 -39 L76 -50 Q43 -36 13 -1Z",
  );
  disc(c, 40, -1, 2.1, sky);
  c.restore();
}
function water(c) {
  for (const s of sides) {
    c.save();
    c.translate(480, 0);
    c.scale(s, 1);
    enamel(c, sea, "M-1 197 Q62 210 140 174 L182 193 L252 142 L301 173 L350 152 L480 180 V288 H-1Z");
    enamel(c, sky, "M-1 200 Q117 214 229 180 Q314 202 396 165 L480 140 V288 H-1Z");
    enamel(c, "#319799", "M-1 216 Q117 184 212 216 Q340 254 480 170 V288 H-1Z");
    enamel(c, "#163d5a", "M-1 227 Q126 189 226 241 Q325 285 480 194 V288 H-1Z");
    for (let i = 0; i < 6; i++) {
      c.save();
      c.translate(0, i * 8);
      c.fillStyle = i % 2 ? ivory : gilt;
      c.fillRect(-1, 211, 66 - 9 * i, 2);
      c.restore();
    }
    c.strokeStyle = "#79d8c2";
    c.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      c.stroke(new Path2D("M70 225 C209 207 227 324 480 213"));
      c.translate(0, 7);
    }
    c.restore();
  }
}
function constellation(c) {
  c.beginPath();
  for (const i of pitches.keys()) c.lineTo(928 - i * 64, starY(i));
  c.strokeStyle = gilt;
  c.lineWidth = 1.2;
  c.stroke();
  for (const i of pitches.keys()) {
    c.save();
    c.translate(928 - i * 64, starY(i));
    disc(c, 0, 0, 8, sky);
    disc(c, 0, 0, 7, gilt);
    disc(c, 0, 0, 6, sky);
    enamel(c, ivory, "M0 -14 L2 -2 L11 0 L2 2 L0 14 L-2 2 L-11 0 L-2 -2Z");
    c.restore();
  }
}
export function nocturne(c) {
  c.scale(2, 2);
  const fade = c.createLinearGradient(0, 0, 0, 210);
  fade.addColorStop(0, "#0c1c3a");
  fade.addColorStop(0.64, sea);
  fade.addColorStop(1, "#77d0c3");
  c.fillStyle = fade;
  c.fillRect(0, 0, 960, 288);
  for (let i = 0; i < 81; i++)
    disc(c, 13 + ((i * 191.359) % 926), 13 + ((i * 15.93) ** 2 % 128), 0.6 + (i % 3) * 0.38, ivory);
  gull(c);
  water(c);
  constellation(c);
  c.strokeStyle = gilt;
  c.lineWidth = 3;
  c.strokeRect(4, 4, 952, 280);
  c.lineWidth = 1.5;
  c.strokeRect(10, 10, 940, 268);
}
