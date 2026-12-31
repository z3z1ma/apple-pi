import * as T from "./graphics.js";

// The two leaves hinge at the spine. A reader looking over either shoulder
// sees a pressed sprig and a page of observations, not the jacket again.
function paper(side, cover) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 384;
  const c = canvas.getContext("2d");
  c.fillStyle = cover ? "#264f53" : "#ffebbc";
  c.fillRect(0, 0, 256, 384);
  c.strokeStyle = c.fillStyle = cover ? "#efc884" : "#81553c";
  c.textAlign = "center";
  if (cover) {
    c.lineWidth = 3;
    for (const m of [14, 21]) c.strokeRect(m, m, 256 - 2 * m, 384 - 2 * m);
    c.font = "bold 21px Georgia,serif";
    c.fillText("F I E L D   N O T E S", 128, 76);
    c.font = "italic 18px Georgia,serif";
    c.fillText("Camellia", 128, 315);
  } else {
    c.font = "italic 17px Georgia,serif";
    c.fillText(side < 0 ? "Camellia japonica" : "Spring", 128, 49);
    c.fillText(side < 0 ? "16" : "17", 128, 355);
  }
  if (!cover && side > 0) {
    for (let i = 0; i < 14; i++) {
      c.fillRect(32, 76 + i * 17, 158 + 24 * Math.sin(14 * i), 3);
    }
  } else sprig(c, cover);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
function sprig(c, cover) {
  c.translate(128, 188);
  c.rotate(0.32);
  c.lineWidth = 4;
  c.beginPath();
  c.moveTo(0, 91);
  c.quadraticCurveTo(-17, 26, 0, -41);
  c.stroke();
  if (!cover) c.fillStyle = "#617656";
  for (let i = 0; i < 4; i++) {
    const s = i % 2 ? 1 : -1;
    c.beginPath();
    c.ellipse(-8 + s * 24, -17 + 22 * i, 11, 33, s * 0.89, 0, Math.PI * 2);
    c.fill();
  }
  c.translate(0, -48);
  c.fillStyle = "#f08b68";
  for (let i = 0; i < 7; i++) {
    c.rotate((Math.PI * 2) / 7);
    c.beginPath();
    c.ellipse(0, 18, 13, 21, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = "#ffdf9a";
  c.beginPath();
  c.arc(0, 0, 12, 0, Math.PI * 2);
  c.fill();
}
function leaf(book, side) {
  const hinge = new T.Group();
  book.add(hinge);
  function layer(geometry, color, z, map = null) {
    const layer = new T.Mesh(geometry, new T.MeshLambertMaterial({ color, map }));
    layer.position.set(side * 0.079, 0, z);
    layer.castShadow = true;
    hinge.add(layer);
    return layer;
  }
  layer(new T.RoundedBoxGeometry(0.158, 0.237, 0.009, 2, 0.003), "#264f53", -0.004);
  layer(new T.RoundedBoxGeometry(0.152, 0.231, 0.018, 2, 0.003), "#dbac75", 0.009);
  layer(new T.PlaneGeometry(0.15, 0.228), "white", 0.0182, paper(side, false));
  layer(new T.PlaneGeometry(0.155, 0.234), "white", -0.0086, paper(side, true)).rotation.y = Math.PI;
  return hinge;
}
export function bookOfNotes(parent) {
  const book = new T.Group();
  parent.add(book);
  const left = leaf(book, -1),
    right = leaf(book, 1);
  const spine = new T.Mesh(
    new T.CylinderGeometry(0.012, 0.012, 0.235, 12),
    new T.MeshLambertMaterial({ color: "#19383e" }),
  );
  book.add(spine);
  return (weight, t) => {
    book.visible = weight > 0.04;
    if (!book.visible) return;
    const fold = 1.31 - 0.84 * weight;
    left.rotation.y = fold;
    right.rotation.y = -fold;
    book.position.set(0, 0.81 + 0.325 * weight + 0.005 * Math.sin(1.6 * t), -0.36 - 0.045 * weight);
    book.rotation.set(-0.63, 0.023 * Math.sin(1.34 * t), 0.029 * Math.cos(1.1 * t));
    book.scale.setScalar(T.MathUtils.smoothstep(weight, 0.04, 0.72));
  };
}
