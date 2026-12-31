import * as T from "./graphics.js";
import { mesh, paint } from "./architecture-kit.js";
const tau = 2 * Math.PI;
function border(c) {
  for (const [w, col] of [
    [0.41, "#375554"],
    [0.3, "#de8656"],
    [0.2, "#f5d8a3"],
    [0.14, "#31857c"],
  ]) {
    c.strokeStyle = col;
    c.lineWidth = w;
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(s * 2, 15);
      c.lineTo(s * 2, 3.12);
      c.lineTo(s * 3.12, 2);
      c.lineTo(s * 9, 2);
      c.stroke();
      c.beginPath();
      c.moveTo(s * 2, -15);
      c.lineTo(s * 2, -3.12);
      c.lineTo(s * 3.12, -2);
      c.lineTo(s * 9, -2);
      c.stroke();
    }
  }
}
function rose(c) {
  for (const [r, col] of [
    [2.95, "#315654"],
    [2.9, "#d3a151"],
    [2.84, "#2d7273"],
    [2.54, "#fdd893"],
    [2.49, "#324851"],
    [2.435, "#ffe1b4"],
  ]) {
    c.fillStyle = col;
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.fill();
  }
  for (let i = 0; i < 32; i++) {
    c.rotate(tau / 32);
    c.fillStyle = i % 2 ? "#eeb970" : "#fde3a0";
    c.beginPath();
    c.ellipse(0, 2.685, 0.07, 0.095, 0, 0, tau);
    c.fill();
    if (i % 2) continue;
    const r = i % 4 ? 2.38 : 1.84;
    for (const s of [-1, 1]) {
      c.fillStyle = s === 1 ? "#297770" : "#78a990";
      c.beginPath();
      c.moveTo(0, 0.37);
      c.bezierCurveTo(s * 0.64, 1.2, s * 0.18, 1.33, 0, r);
      c.closePath();
      c.fill();
    }
    c.fillStyle = "#d87b50";
    c.beginPath();
    c.ellipse(0, 0.6, 0.102, 0.47, 0, 0, tau);
    c.fill();
  }
  c.fillStyle = "#f6bf63";
  c.beginPath();
  c.arc(0, 0, 0.29, 0, tau);
  c.fill();
}
function marble(c) {
  c.scale(1024 / 18, 2048 / 30);
  c.translate(9, 15);
  c.fillStyle = "#ebccaa";
  c.fillRect(-9, -15, 18, 30);
  for (let i = 0; i < 31000; i++) {
    c.fillStyle = i % 2 ? "#a14d2818" : "#fffff75c";
    c.fillRect(Math.random() * 18 - 9, Math.random() * 30 - 15, 0.048, 0.034);
  }
  for (let i = -12; i <= 12; i++) {
    for (let j = -20; j <= 20; j++) {
      c.fillStyle = (i + j) % 2 ? "#fcf2d455" : "#fcf2d414";
      c.fillRect(0.75 * i, 0.75 * j, 0.75, 0.75);
      c.save();
      c.translate(0.75 * i, 0.75 * j);
      c.rotate(tau / 8);
      c.fillStyle = "#6c9692";
      c.fillRect(-0.079, -0.079, 0.158, 0.158);
      c.restore();
    }
  }
  border(c);
  rose(c);
  c.strokeStyle = "#775c4661";
  c.lineWidth = 0.018;
  for (let i = -12; i < 12; i++) for (let j = -20; j < 20; j++) c.strokeRect(i * 0.75, j * 0.75, 0.75, 0.75);
}
export function mosaic(g) {
  const map = paint(1024, 2048, marble);
  const material = new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffb56b });
  mesh(g, new T.PlaneGeometry(18, 30), material, 0, 0, 0).rotation.x = -tau / 4;
  return ({ rain, night }) => {
    material.emissiveIntensity = 0.08 * rain + 0.29 * night;
  };
}
