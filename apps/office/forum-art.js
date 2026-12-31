import * as T from "./graphics.js";

// A continuous folding-screen landscape. Keep the river and boats at the
// ends of the composition, clear of the shared display in the middle.
function ridge(c, random, y, fill, scale) {
  let drift = 0;
  c.beginPath();
  c.moveTo(0, 640);
  for (let x = 0; x <= 2048; x += 2) {
    drift = drift * 0.91 + random() * 7 - 3.5;
    const t = x / scale + y;
    const h = y + drift + Math.sin(t) * 43 + Math.sin(t * 3.2) * 14 + Math.sin(t * 6.7) * 7;
    c.lineTo(x, h);
  }
  c.lineTo(2048, 640);
  c.fillStyle = fill;
  c.fill();
}
function boat(c, x, y, s) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.fillStyle = "#334549";
  c.fill(new Path2D("M-38 0 Q0 6 40 -2 L26 8 L-22 8 Z M-1 0 L-1 -76 L1 -76 L1 0 Z"));
  c.fillStyle = "#fff0cc";
  c.fill(new Path2D("M3 -72 Q26 -42 28 -9 L3 -6 Z M-3 -60 L-21 -5 L-3 -7 Z"));
  c.fillStyle = "#486466";
  for (let i = 0; i < 6; i++) c.fillRect(25 * Math.sin(i * 4) - 20, 12 + 4 * i, 33 - i * 3, 1.6);
  c.restore();
}
export function landscape(c, random) {
  const sky = c.createLinearGradient(0, 0, 0, 500);
  sky.addColorStop(0, "#e59b72");
  sky.addColorStop(0.52, "#ffe4b5");
  sky.addColorStop(1, "#689b98");
  c.fillStyle = sky;
  c.fillRect(0, 0, 2048, 640);
  c.fillStyle = "#fff6c1";
  c.beginPath();
  c.arc(415, 166, 100, 0, Math.PI * 2);
  c.fill();
  for (let i = 0; i < 190; i++) {
    c.fillStyle = "#ffeac53a";
    c.fillRect(random() * 2050 - 90, random() * 250, random() * 280, random() * 4);
  }
  ridge(c, random, 221, "#c49987", 136);
  ridge(c, random, 276, "#987d7e", 114);
  ridge(c, random, 312, "#61757c", 90);
  const water = c.createLinearGradient(0, 355, 0, 640);
  water.addColorStop(0, "#f4c697");
  water.addColorStop(0.5, "#89b2a9");
  water.addColorStop(1, "#477c80");
  c.fillStyle = water;
  c.fillRect(0, 361, 2048, 280);
  for (let i = 0; i < 960; i++) {
    const x = random() * 2048;
    c.fillStyle = Math.abs(x - 412) < random() * 105 ? "#fff2acba" : "#ffefc653";
    c.fillRect(x, 362 + random() * 275, 1 + random() * 66, 1 + random() * 2);
  }
  for (const x of [0, 2048]) {
    c.save();
    c.translate(x, 0);
    if (x) c.scale(-1, 1);
    c.fillStyle = "#2a545a";
    c.fill(new Path2D("M0 252 Q110 267 189 361 L305 409 L0 422 Z"));
    for (let i = 0; i < 150; i++) {
      const a = random() * 230,
        b = 251 + a * 0.59,
        h = random() * (90 - a * 0.25);
      c.fillStyle = ["#25474c", "#33575b", "#325353"][i % 3];
      c.beginPath();
      c.moveTo(a - 10, b + 10);
      c.lineTo(a, b - h);
      c.lineTo(a + 10, b + 10);
      c.fill();
    }
    c.restore();
  }
  boat(c, 389, 456, 1);
  boat(c, 1595, 395, 0.62);
  boat(c, 1682, 433, 0.8);
  ridge(c, random, 601, "#264447", 112);
  for (let i = 0; i < 59000; i++) {
    c.fillStyle = i % 2 ? "#fff8cc24" : "#2f1e3a12";
    c.fillRect(random() * 2048, random() * 640, random() * 6, 1.4);
  }
}
export function weave(c, random) {
  c.fillStyle = "#426664";
  c.fillRect(0, 0, 1024, 512);
  for (let y = 0; y < 512; y += 2) {
    c.fillStyle = y % 4 ? "#13363a29" : "#e9e6c529";
    c.fillRect(0, y, 1024, 1);
  }
  for (let i = 0; i < 18000; i++) {
    c.fillStyle = i % 2 ? "#16334438" : "#dcefc61f";
    c.fillRect(random() * 1024, random() * 512, random() * 6, 2);
  }
  c.strokeStyle = "#c4b486";
  c.lineWidth = 1;
  for (const i of [12, 16, 32]) c.strokeRect(i, i, 1024 - 2 * i, 512 - 2 * i);
  for (let x = 32; x < 996; x += 32) {
    for (const y of [24, 488]) {
      c.beginPath();
      c.moveTo(x - 6, y);
      c.lineTo(x, y + 4);
      c.lineTo(x + 6, y);
      c.lineTo(x, y - 4);
      c.closePath();
      c.stroke();
    }
  }
}
export function directory(c) {
  c.fillStyle = "#f3e5c8";
  c.fillRect(0, 0, 1024, 640);
  c.fillStyle = "#333f40";
  c.font = "500 49px serif";
  c.fillText("Campus   /   案内図", 56, 77);
  c.font = "24px sans-serif";
  c.fillText("N  ↑", 902, 77);
  c.strokeStyle = "#bbac90";
  c.lineWidth = 26;
  for (const x of [202, 512, 822]) {
    c.beginPath();
    c.moveTo(x, 192);
    c.lineTo(x, 534);
    c.stroke();
  }
  c.fillStyle = "#b6c196";
  c.fillRect(60, 298, 904, 116);
  c.fillStyle = "#f3e5c8";
  c.fillRect(60, 339, 904, 34);
  c.textAlign = "center";
  c.font = "bold 30px sans-serif";
  ["Library", "Atelier", "Observatory", "Café", "Forum", "Gallery"].forEach((name, i) => {
    const x = 202 + 310 * (i % 3),
      y = i < 3 ? 193 : 518;
    c.fillStyle = i === 4 ? "#bf4829" : "#305557";
    c.fillRect(x - 135, y - 73, 270, 146);
    c.fillStyle = "#fff4ce";
    c.fillText(name, x, y + 9);
    if (i === 4) {
      c.font = "20px sans-serif";
      c.fillText("YOU ARE HERE", x, y + 44);
      c.font = "bold 30px sans-serif";
    }
  });
}
export function panel(parent, x, y, z, w, h, paint, random, width = 1024, height = 640) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), random);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshLambertMaterial({ map }));
  mesh.receiveShadow = true;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
