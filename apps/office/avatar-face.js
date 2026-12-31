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

function wash(c, color, x, y, w, h) {
  const tint = c.createRadialGradient(x, y, 0, x, y, w);
  tint.addColorStop(0, color);
  tint.addColorStop(1, color.slice(0, 7) + "00");
  oval(c, tint, x, y, w, h);
}

function eye(c, style, closed, side) {
  const ink = "#281b2c";
  const angular = style.cut === 0 || style.cut === 5;
  const arched = style.eyeHeight > 0.87;
  paint(
    c,
    style.brow,
    angular ? "M31 218 L94 197 Q115 199 132 214 L98 208 L36 230Z" : "M31 216 Q83 184 129 216 Q82 199 33 225Z",
  );
  wash(c, "#a34a5f42", 84, 269, 67, 54);
  wash(c, angular ? "#eb67543d" : "#eb62577a", 103, 324, 54, 50);
  if (Math.sin(style.phase) > 0.58) {
    for (const [x, y] of [
      [42, 319],
      [63, 327],
      [85, 318],
      [108, 326],
      [120, 314],
    ]) {
      oval(c, "#833d3b99", x + side * 4, y + side * 2, 2.4, 2.3);
    }
  } else paint(c, "#a343414d", "M91 318l-5 8 M101 318l-5 8 M111 318l-5 8", 2.5);
  c.translate(73, 273);
  c.scale(1, (0.44 + style.eyeHeight * 0.68) * (angular ? 0.8 : 1));
  if (closed) {
    paint(c, ink, "M-40 5 Q5 27 49 -2 L41 6 L48 5 Q7 36 -40 5");
    return;
  }
  paint(c, "#99485499", "M-29 -29 Q4 -49 34 -32", 2);
  const lid = arched
    ? "M-43 6 Q-22 -41 41 -20 Q42 30 -12 27 Q-35 25 -43 6"
    : "M-43 6 Q-19 -31 41 -22 Q38 29 -15 24 Q-32 21 -43 6";
  const white = c.createLinearGradient(0, -20, 0, 12);
  white.addColorStop(0, "#d7b6b3");
  white.addColorStop(1, "#fffaf0");
  paint(c, white, lid);
  c.save();
  c.clip(new Path2D(lid));
  const iris = c.createLinearGradient(0, -19, 0, 28);
  iris.addColorStop(0, ink);
  if (style.player) iris.addColorStop(0.37, style.eye);
  iris.addColorStop(0.65, style.eye);
  iris.addColorStop(1, "#ffda94");
  oval(c, ink, -4, -4, 27, 33);
  oval(c, iris, -4, -2, 24, 29);
  oval(c, ink, -4, -6, 13, 20);
  paint(c, "#ffe9acaa", "M-17 14 Q-5 25 10 15", 2.5);
  // Both catchlights face the same window, even on the mirrored eye.
  oval(c, "#fff", -4 + side * 13, -11, 7, 7);
  oval(c, "#fff8dc", -4 - side * 13, 10, 3.5, 3.5);
  c.restore();
  paint(c, ink, "M-44 7 Q-26 -36 27 -31 Q39 -30 50 -39 L43 -26 L54 -30 L41 -12 Q-12 -39 -44 7");
  paint(c, ink, "M9 24 Q25 22 30 14", 2.5);
  oval(c, "#fff5dc", 45, 32, 4, 2.4);
}

export function portrait(style, closed) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const c = canvas.getContext("2d");
  c.fillStyle = style.skin;
  c.fillRect(0, 0, 512, 512);
  c.translate(256, 0);
  c.lineCap = "round";
  wash(c, "#fff0c728", 0, 290, 175, 180);
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    eye(c, style, closed, s);
    c.restore();
  }
  wash(c, "#cf5a4f4a", 0, 332, 23, 22);
  paint(c, "#954f4899", "M-5 334l6 4 5 -3", 3);
  oval(c, "#fff2d1c2", 0, 323, 5, 3);
  wash(c, "#c7515a42", 0, 382, 31, 15);
  if (style.smile > 391) {
    paint(c, "#732e38", "M-33 369 Q0 377 33 369 Q4 406 -33 369");
    paint(c, "#fff1dd", "M-27 372 Q0 378 27 372 Q0 388 -27 372");
  } else {
    const smile = `M-30 374 Q0 ${style.smile + 3} 28 371`;
    // A rose lower lip under the ink keeps the smile legible across complexions.
    if (style.player) {
      paint(c, "#f0888070", `M-27 376 Q0 ${style.smile + 11} 26 373`, 7);
      paint(c, "#381524", smile, 5.5);
    } else paint(c, "#642e38", smile, 4.5);
  }
  paint(c, "#fff0c9aa", "M-7 390q6 2 13 -1", 3);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}
