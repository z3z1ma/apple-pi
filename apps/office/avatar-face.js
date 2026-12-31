import * as T from "./graphics.js";

function paint(c, color, path, width = 0) {
  const shape = new Path2D(path);
  if (!width) {
    c.fillStyle = color;
    c.fill(shape);
    return;
  }
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(shape);
}

function oval(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  c.fill();
}

function eye(c, style, closed) {
  const ink = "#321f30";
  const angular = style.cut === 0 || style.cut === 5;
  paint(
    c,
    style.brow,
    angular ? "M30 224 L93 200 L129 214 L97 212 L35 235Z" : "M32 222 Q83 192 126 222 Q79 204 32 228Z",
  );
  const blush = c.createRadialGradient(103, 318, 3, 103, 318, 52);
  blush.addColorStop(0, angular ? "#ee655c33" : "#ee655c66");
  blush.addColorStop(1, "#ed615d00");
  oval(c, blush, 103, 318, 55, 52);
  paint(c, "#af433744", "M94 314l-5 8 M102 314l-5 8 M110 314l-5 8", 2);
  c.translate(73, 273);
  c.scale(1, style.eyeHeight * (angular ? 0.81 : 1.09));
  if (closed) {
    paint(c, ink, "M-38 6 Q0 25 47 0 Q10 34 -38 6");
    return;
  }
  paint(c, "#99485499", "M-29 -25 Q4 -44 34 -28", 2);
  const lid = "M-39 4 Q-23 -35 39 -18 Q39 25 -13 22 Q-31 21 -39 4";
  paint(c, "#fff7e9", lid);
  c.save();
  c.clip(new Path2D(lid));
  const iris = c.createLinearGradient(0, -20, 0, 20);
  iris.addColorStop(0, ink);
  iris.addColorStop(0.69, style.eye);
  iris.addColorStop(1, "#ffd892");
  oval(c, ink, -4, -4, 25, 32);
  oval(c, iris, -4, -2, 22, 28);
  oval(c, ink, -4, -6, 12, 19);
  oval(c, "#fff", 9, -11, 6, 6);
  oval(c, "#fff8dc", -16, 8, 3, 3);
  c.restore();
  paint(c, ink, "M-40 5 Q-26 -33 27 -26 Q39 -25 48 -33 L40 -21 L52 -24 L38 -11 Q-11 -35 -40 5");
  paint(c, ink, "M7 20 Q22 19 27 13", 2);
  oval(c, "#fff5dc", 46, 29, 4, 2.4);
}

export function portrait(style, closed) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const c = canvas.getContext("2d");
  c.fillStyle = style.skin;
  c.fillRect(0, 0, 512, 512);
  c.translate(256, 0);
  c.lineCap = "round";
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    eye(c, style, closed);
    c.restore();
  }
  paint(c, "#954f4899", "M-3 333l5 5", 3);
  oval(c, "#fff2d1ad", 0, 324, 4, 3);
  paint(c, "#6d3133", `M-28 375 Q0 ${style.smile} 24 374`, 3.5);
  paint(c, "#c4665d88", "M-7 389q6 2 13 -1", 3);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}
