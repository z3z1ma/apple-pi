import * as T from "./graphics.js";

// Resist-dyed streamers. U runs from the mouth to the tail; V wraps once
// around the fabric, seam on top. Paint both faces of each fish by hand.
function dye(c, x, y, r, color, from = 0, to = Math.PI * 2) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, from, to);
  c.fill();
}
function cloth(color, light) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext("2d");
  c.fillStyle = color;
  c.fillRect(0, 0, 1024, 512);
  const cream = "#fff0c1",
    blue = "#182836";
  for (let i = 13; i >= 0; i--) {
    for (let j = -1; j < 9; j++) {
      const x = i * 50 + 245,
        y = (j + 0.5 * (i % 2)) * 64;
      dye(c, x, y, 52, cream);
      dye(c, x - 3, y, 49, i % 4 === 2 ? light : color);
      dye(c, x - 4, y, 40, light);
      dye(c, x - 7, y, 39, color);
    }
  }
  c.fillStyle = cream;
  c.fillRect(0, 0, 23, 512);
  c.fillRect(37, 0, 7, 512);
  for (const y of [128, 384]) {
    dye(c, 129, y, 119, cream);
    dye(c, 120, y, 114, color);
    dye(c, 142, y, 75, light);
    dye(c, 142, y, 62, cream);
    dye(c, 134, y, 43, blue);
    dye(c, 121, y + 18, 13, cream);
    for (let i = 0; i < 6; i++) {
      const a = (y - 256) / 128;
      c.fillStyle = cream;
      c.beginPath();
      c.moveTo(267, y);
      c.lineTo(437 - i * 10, y - a * (47 + i * 11));
      c.lineTo(425 - i * 10, y - a * (55 + i * 11));
      c.fill();
    }
  }
  for (let y = 0; y < 512; y += 12) {
    c.fillStyle = cream;
    c.fillRect(913, y, 112, 3);
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshLambertMaterial({ map, side: T.DoubleSide });
}
function streamer() {
  const cloth = new T.PlaneGeometry(1, 1, 16, 16),
    { position, uv } = cloth.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = uv.getX(i),
      a = uv.getY(i) * 2 * Math.PI;
    const r = 0.142 + 0.064 * Math.sin(1.8 + x * 4.71) + 0.093 * Math.max(0, x - 0.78) * 5;
    const tail = Math.max(0, x - 0.81) * 0.63 * Math.sin(a) ** 2;
    position.setXYZ(i, x - tail, Math.cos(a) * r - 0.081 * Math.sin(6 * x), Math.sin(a) * r * 0.65 + 0.11 * x * x);
  }
  cloth.computeVertexNormals();
  return cloth;
}
export function koi(parent, wire) {
  const fabric = [cloth("#bc4427", "#f69139"), cloth("#1d626a", "#6dab93"), cloth("#254266", "#5791ae")];
  const shape = streamer(),
    fish = [];
  for (let i = 0; i < 7; i++) {
    const p = new T.Mesh(shape, fabric[i % 3]);
    p.position.set(-4.43 + 1.325 * i, 3.59 + 0.315 * Math.sin(i * 2.22), -4.35 + 0.421 * Math.cos(i * 2.39));
    p.scale.setScalar(1.034 + 0.23 * Math.cos(i * 2.1));
    const { x, y, z } = p.position;
    wire([x, 4.6, z], [x, y, z]);
    parent.add(p);
    fish.push(p);
  }
  return ({ time, rain, reduced }) => {
    if (reduced) return;
    for (const [i, p] of fish.entries()) {
      p.rotation.y = 0.31 * Math.sin(i + time * 0.65) + 0.17;
      p.rotation.z = 0.12 * Math.cos(i * 1.8 + time * 1.1);
      p.rotation.x = (0.13 + rain * 0.16) * Math.sin(i * 1.6 + time * 1.46);
    }
  };
}
