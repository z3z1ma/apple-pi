import { cove, fill, oval, stroke } from "./fishing-art-cove.js";
import { illustrate } from "./fishing-art-prints.js";
export { species, illustrate } from "./fishing-art-prints.js";

const foam = "#fffadd",
  ink = "#102937",
  gold = "#ffd175";
const tau = Math.PI * 2;
function sailboat(c, w, h, t) {
  c.save();
  c.translate(w * (0.766 + 0.036 * Math.cos(0.072 * t)), h * 0.365 + Math.sin(1.6 * t));
  const s = Math.min(h / 790, w / 830);
  c.scale(s, s);
  oval(c, "#ffd795", 0, 0, 45, 1.2);
  oval(c, "#476574", 0, 2, 26, 1.9);
  for (let i = 0; i < 6; i++) oval(c, "#ffdea87d", Math.sin(i + t * 1.8) * 6, 6 + i * 3, 12 - i, 1);
  c.rotate(0.057 * Math.sin(t * 1.5));
  fill(c, "#43344a", "M-32 -9 Q-12 -4 28 -9 L21 -1H-23Z M-2 -6 V-71H0V-6Z");
  fill(c, "#ffdb9b", "M-4 -64 Q-30 -38 -31 -16 L-5 -13Z M1 -59 V-14 L25 -15Z");
  fill(c, "#de7353", "M-6 -59 Q-20 -39 -26 -16 L-5 -13Z M2 -51 V-16H17Z M-1 -72L14 -68 -1 -65Z");
  stroke(c, "#fff3b8", 1, "M-1 -66L-33 -9 M1 -61L26 -9 M-32 -9Q-12 -5 28 -9");
  c.restore();
}
function gull(c, x, y, s, t) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.rotate(Math.sin(t) * 0.14);
  const lift = 4 + 7 * Math.sin(2 * t);
  const path = `M-21 ${1 - lift} Q-8 ${-6 - lift} 0 0 Q8 ${-7 - lift} 20 ${-1 - lift} Q7 ${-3 - lift} 0 3 Q-9 ${-3 - lift} -21 ${1 - lift}Z`;
  stroke(c, "#ffdfa8", 1.3, path);
  fill(c, "#343348", path);
  c.restore();
}
function glints(c, w, h, t) {
  // Small wind ripples and flashes pick up the sun. Work in perspective.
  for (let i = 0; i < 172; i++) {
    const d = (i * 0.618) % 1,
      phase = i * 5.2 + t * (1.4 + (i % 4) * 0.35);
    const x = w * ((i * 0.471 + 0.014 * Math.sin(phase * 0.32)) % 1),
      y = h * (0.365 + 0.405 * d) + d * 3 * Math.sin(phase);
    const life = (1 + Math.sin(phase)) * 0.5;
    oval(c, i % 2 ? "#e9fff1ac" : "#ffeaaeab", x, y, life * (0.016 * w + 6) * (0.4 + d), 0.32 + d * 0.8);
  }
  for (let i = 0; i < 61; i++) {
    const d = (i * 0.7345) % 1,
      phase = 7 * i + t * (1.5 + (i % 3) * 0.41);
    const x = w * (0.626 + (0.025 + d * 0.086) * Math.sin(i * 153 + phase * 0.08)),
      y = h * (0.351 + d * 0.275) + Math.cos(phase) * 2;
    const life = Math.max(0, Math.sin(phase)) ** 3;
    oval(c, "#fffee9", x, y, life * (6 + 12 * d), 1.3);
    if (i % 4 === 0) oval(c, "#fffbd9", x, y, life, life * (3 + d * 5));
  }
}
function shoal(c, w, h, t) {
  const travel = (t * 0.047) % 2;
  const u = travel < 1 ? travel : 2 - travel;
  c.save();
  c.translate(w * (u * 1.46 - 0.23), h * (0.556 + Math.sin(t * 0.5) * 0.018));
  const s = Math.min(w / 890, h / 650);
  c.scale(travel < 1 ? s : -s, s);
  for (let i = 0; i < 8; i++) {
    c.save();
    c.translate(-i * 29 + Math.sin(i + t) * 8, Math.sin(351 * i) * 35 + Math.sin(i + t * 2) * 5);
    c.rotate(0.07 * Math.sin(t * 4 + i));
    fill(c, "#082c3c5e", "M0 0 Q-10 -8 -30 0 Q-7 6 0 0 M-27 0 L-37 -4 -37 4Z");
    stroke(c, "#94f5cb75", 0.9, "M-2 -1Q-8 -4 -20 -2");
    c.restore();
  }
  c.restore();
}
function wind(c, w, h, t) {
  c.save();
  c.scale(w / 1000, h / 700);
  c.clip(new Path2D("M0 338L300 307 409 260 540 240 821 240 1000 290V420L829 470 690 498 629 543 200 548 0 476Z"));
  c.scale(1000 / w, 700 / h);
  glints(c, w, h, t);
  c.restore();
  sailboat(c, w, h, t);
  shoal(c, w, h, t);
  const s = Math.min(w / 680, h / 720);
  for (let i = 0; i < 5; i++) {
    const phase = t * 0.18 + i * 2.2;
    gull(
      c,
      w * (0.39 + 0.11 * Math.sin(phase * 0.43) + i * 0.012),
      h * (0.19 + 0.04 * Math.sin(phase)),
      s * (0.41 + 0.135 * i),
      phase * 4,
    );
  }
}
function ring(c, x, y, r, color, weight = 1.5) {
  c.strokeStyle = color;
  c.lineWidth = weight;
  c.beginPath();
  c.ellipse(x, y, r, r * 0.27, 0, 0, tau);
  c.stroke();
}
function bottle(c, x, y, t) {
  c.save();
  c.translate(x, y + Math.cos(2.6 * t) * 2);
  oval(c, "#15384999", 0, 8, 26, 5);
  ring(c, 0, 8, 27 + Math.sin(2 * t) * 4, foam, 1.3);
  c.save();
  c.rotate(-0.6 + 0.095 * Math.sin(t * 2));
  fill(c, "#9f572e", "M15 -4L27 -5V5L15 4Z");
  const glass = "M-20 -9H6Q12 -9 14 -4H20V4H14Q12 9 6 9H-20Q-25 9 -25 0Q-25 -9 -20 -9Z";
  fill(c, "#178783", glass);
  stroke(c, ink, 2, glass);
  fill(c, "#83d8b6", "M-18 -7H7L11 -3H19V-1H-21Z");
  fill(c, "#ffdf97", "M-19 -5H6Q11 -2 6 5H-18Q-21 0 -19 -5Z");
  stroke(c, "#a75637", 2, "M-8 -5V5");
  oval(c, "#d83f2c", -8, 0, 3.4);
  stroke(c, "#fff9c8", 1.5, "M-20 -7H6 M15 -2H19 M-20 5H-11");
  c.restore();
  stroke(c, "#d4fff2", 2, "M-30 8Q-15 6 -9 10L8 9 M15 7H30");
  const shine = 1 + Math.sin(t * 2) * 0.22;
  c.translate(27, -12);
  c.scale(shine, shine);
  fill(c, foam, "M0 -8Q1 -1 6 0 Q1 1 0 8 Q-1 1 -6 0 Q-1 -1 0 -8");
  c.restore();
}
function splash(c, x, y, r, t) {
  for (let i = 0; i < 15; i++) {
    const a = (t * 1.8 + i * 0.342) % 1,
      off = (i % 2 ? 1 : -1) * (0.12 + a) * ((i % 5) + 1) * 0.14;
    const h = (0.4 + ((i * 0.71) % 1)) * Math.sin(a * Math.PI);
    oval(c, i % 2 ? "#ffffde" : "#e1fff2de", x + r * off, y - r * h, 1.2 + r * 0.05 * (1 - a), 1 + r * 0.095 * (1 - a));
  }
}
function aim(c, x, y, t, s) {
  const r = (35 + 2 * Math.sin(t * 2)) * s;
  ring(c, x, y, r, ink, 3.4);
  ring(c, x, y, r, foam, 2);
  ring(c, x, y, r * 0.6, "#fff8d591");
  oval(c, ink, x, y, 5);
  oval(c, gold, x, y, 3.4);
  ring(c, x, y, r + ((t * 0.46) % 1) * 20, "#fff3bb73", 1.3);
}
function bobber(c, x, y, t, s, line, tx, ty) {
  const bite = line.phase === "bite";
  const flying = line.phase === "casting";
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  if (!flying) {
    oval(c, "#12324888", 0, 0, 14, 4);
    ring(c, 0, 0, 14 + ((t * 14) % 20), "#fff5cdac");
    ring(c, 0, 0, 19 + Math.sin(t * 3) * 2, foam);
    if (bite || line.nibble) splash(c, 0, 0, bite ? 34 : 10, t);
    if (line.phase === "waiting" && line.age < 0.47 && !line.reduced) splash(c, 0, 0, 19, line.age);
  }
  const skew = Math.sin(t * 3) * (bite ? 0.45 : 0.12);
  c.save();
  c.scale(1 / s, 1 / s);
  c.translate(-x, -y);
  wire(c, line, x + 30 * s * Math.sin(skew), y - 30 * s * Math.cos(skew), tx, ty, s);
  c.restore();
  c.rotate(skew);
  c.fillStyle = ink;
  c.fillRect(-2.5, -34, 5, 32);
  c.fillStyle = "#ff5737";
  c.fillRect(-1.5, -33, 3, 10);
  oval(c, ink, 0, -10, 9, 13);
  oval(c, foam, 0, -10, 7, 11);
  fill(c, "#eb432a", "M-7 -11C-7 -24 7 -25 7 -11Z");
  stroke(c, "#fff6c6", 1.75, "M-4 -15L-3 -18");
  c.restore();
  if (bite) {
    ring(c, x, y, 39 * s, foam, 2.5);
    ring(c, x, y, 49 * s, gold, 2);
    c.save();
    c.translate(x, y - 56 * s);
    c.scale(s, s);
    oval(c, ink, 0, 0, 16);
    oval(c, gold, 0, 0, 14);
    stroke(c, ink, 3.8, "M0 -8V1");
    oval(c, ink, 0, 7, 2.2);
    c.restore();
  }
}
// The cane is a single tapered quadratic. Place the bindings and guides on
// that same curve so they follow the bend even on a hard run.
function cane(c, w, h, x, y, s, tension) {
  const bx = w * 0.72,
    by = h * 1.04;
  const cx = x + (bx - x) * (0.53 - tension * 0.08) + h * 0.063 * tension,
    cy = y + (by - y) * (0.28 - tension * 0.6);
  const r = s * 10;
  const path = `M${bx - r} ${by} Q${cx - r * 0.38} ${cy} ${x - 1} ${y} L${x + 1} ${y} Q${cx + r * 0.38} ${cy} ${bx + r} ${by}Z`;
  fill(c, "#b66b36", path);
  stroke(c, ink, s * 1.9, path);
  stroke(c, "#ffe29e", 1.4 * s, `M${bx - r * 0.53} ${by} Q${cx - r * 0.21} ${cy} ${x} ${y}`);
  for (const u of [0, 0.12, 0.29, 0.49, 0.75, 0.84, 0.88, 0.91, 0.94, 0.97, 1]) {
    const v = 1 - u,
      dx = v * (cx - x) + u * (bx - cx),
      dy = v * (cy - y) + u * (by - cy);
    c.save();
    c.translate(x * v * v + 2 * cx * v * u + bx * u * u, y * v * v + 2 * cy * v * u + by * u * u);
    c.rotate(Math.atan2(-dx, dy));
    const width = s * (2 + u * 8);
    c.fillStyle = ink;
    c.fillRect(-width, -s * 3, width * 2, 7 * s);
    c.fillStyle = gold;
    c.fillRect(-width, -s, width * 2, 1.7 * s);
    if (u < 0.8) {
      oval(c, ink, -width - 2 * s, 0, 4 * s);
      oval(c, foam, -width - 2 * s, 0, 2 * s);
    }
    c.restore();
  }
}
function wire(c, line, x, y, tx, ty, s) {
  const sag =
    line.phase === "casting"
      ? -Math.abs(ty - y) * 0.79
      : Math.min(77, Math.hypot(x - tx, y - ty) * 0.29) * (1 - line.tension);
  const path = `M${tx - 3} ${ty} Q${(x + tx) * 0.5 - 12} ${(y + ty) * 0.5 + sag} ${x} ${y}`;
  stroke(c, "#153449bb", s * 3.2, path);
  stroke(c, line.tension > 0.77 ? "#ff8665" : foam, s * 1.68, path);
}
function hooked(c, line, sprite, x, y, t, s) {
  const run = line.running ? 1 : 0.55;
  const length = s * (82 + line.progress * 53);
  c.save();
  c.translate(x, y + 4);
  c.rotate(run * 0.26 * Math.cos(7 * t));
  if (line.rod > 0) c.scale(-1, 1);
  c.globalAlpha = 0.84;
  c.drawImage(sprite, -length * 0.42, -length * 0.226, length, length * 0.45);
  c.restore();
  for (let i = 0; i < 3; i++) ring(c, x, y, ((t * 1.18 + i * 0.32) % 1) * length * 0.81, "#e4fff1ae", 1.5);
  oval(c, "#fff5bb", x, y, 4 * s, 3 * s);
  splash(c, x, y, 34 * s * run, t);
}
function release(c, line, sprite, x, y, s) {
  const u = line.reduced ? 0.8 : Math.min(1, line.age / 0.75);
  const leap = Math.min(1, u / 0.63),
    length = 127 * s;
  const dx = x - length * 0.7 * leap,
    dy = y - 43 * s * leap;
  if (leap < 1) {
    c.save();
    c.translate(dx, dy - 59 * s * Math.sin(leap * Math.PI));
    c.rotate(0.88 - 1.68 * leap);
    c.drawImage(sprite, -length * 0.5, -length * 0.25, length, length * 0.5);
    c.restore();
  }
  if (u > 0.56) {
    const age = (u - 0.56) / 0.44;
    c.save();
    c.globalAlpha = 1 - age;
    ring(c, dx, dy, s * (22 + age * 68), foam, 2);
    ring(c, dx, dy, s * (7 + age * 48), foam);
    splash(c, dx, dy, s * 46, age * 0.56);
    c.restore();
  }
}
function tackle(c, w, h, line, t, sprite) {
  const s = Math.min(1.4, Math.max(0.84, Math.min(h / 680, w / 740)));
  const tx = w * (0.57 + line.rod * 0.18),
    ty = h * (0.59 + line.tension * 0.11) + Math.sin(t * 1.4) * 2;
  const x = w * line.x,
    y = h * line.y + Math.sin(t * 3.3) * 2;
  if (line.bottle) bottle(c, w * line.bottle.x, h * line.bottle.y, t);
  cane(c, w, h, tx, ty, s, line.tension);
  switch (line.phase) {
    case "idle":
      return aim(c, x, y, t, s);
    case "landed":
    case "lost":
      return;
    case "releasing":
      return release(c, line, sprite, x, y, s);
    case "playing":
      wire(c, line, x, y, tx, ty, s);
      return hooked(c, line, sprite, x, y, t, s);
    default:
      bobber(c, x, y, t, s, line, tx, ty);
  }
}
function shadow(canvas, id) {
  illustrate(canvas, id);
  const c = canvas.getContext("2d");
  c.save();
  c.globalCompositeOperation = "source-atop";
  c.fillStyle = "#063a487b";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.restore();
}
export function seascape(canvas) {
  const c = canvas.getContext("2d", { alpha: false });
  const land = document.createElement("canvas");
  land.width = land.height = 0;
  const sprite = document.createElement("canvas");
  let fish;
  return (line) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const px = Math.min(devicePixelRatio, 2, Math.sqrt(4_000_000 / (w * h))),
      width = Math.round(w * px),
      height = Math.round(h * px);
    if (land.width !== width || land.height !== height) {
      land.width = canvas.width = width;
      land.height = canvas.height = height;
      cove(land, w, h);
    }
    if ((line.phase === "playing" || line.phase === "releasing") && line.fish !== fish) {
      fish = line.fish;
      shadow(sprite, fish);
    }
    c.resetTransform();
    c.drawImage(land, 0, 0);
    c.scale(width / w, height / h);
    c.lineCap = c.lineJoin = "round";
    const t = line.reduced ? 0 : line.time;
    wind(c, w, h, t);
    tackle(c, w, h, line, t, sprite);
  };
}
