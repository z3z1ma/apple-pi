import { stars } from "./telescope-sky-objects.js";

const tau = Math.PI * 2;
function surface(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}
function grain(seed = 546) {
  const rng = random(seed),
    lut = new Float32Array(65536);
  for (let i = 0; i < lut.length; i++) lut[i] = rng() - 0.5;
  return (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = x - i,
      v = y - j,
      a = i & 255,
      b = (i + 1) & 255,
      c = (j & 255) << 8,
      d = ((j + 1) & 255) << 8;
    return (1 - v) * ((1 - u) * lut[c + a] + u * lut[c + b]) + v * ((1 - u) * lut[d + a] + u * lut[d + b]);
  };
}
// Painterly dust, not survey imagery. Lock it to the sphere, following the
// J2000 galactic equator and brightening toward the Galactic Centre. A coarse
// plate keeps the fill work bounded at Retina resolutions.
export function backdrop() {
  const canvas = surface(1, 1),
    paint = canvas.getContext("2d"),
    noise = grain(),
    ray = {};
  let pixels;
  function shade(out, index, p, rho) {
    const x = -0.054876 * p.a - 0.873437 * p.b - 0.483835 * p.c;
    const y = 0.494109 * p.a - 0.44483 * p.b + 0.746982 * p.c;
    const z = -0.867666 * p.a - 0.198076 * p.b + 0.455984 * p.c;
    const u = y + 0.56 * x,
      v = z + 0.13 * x;
    const stain = noise(u * 4, v * 4),
      cloud =
        noise(u * 13, v * 13) +
        0.66 * noise(u * 38, v * 38) +
        0.43 * noise(u * 106, v * 106) +
        0.24 * noise(u * 230, v * 230);
    const lat = z + 0.07 * stain,
      lane = lat + 0.036 * cloud;
    const diffuse = (1.15 + 0.38 * x) / (1 + 32 * lat * lat);
    const light = Math.max(0, 1 + cloud - 0.81 / (1 + 900 * lane * lane)) * diffuse;
    const edge = 1 / (1 + 0.45 * rho);
    out[index] = (7 + stain * 8 + light * (19 + 12 * x) + diffuse * 3) * edge;
    out[index + 1] = (17 + stain * 7 + light * 21 + diffuse * 8) * edge;
    out[index + 2] = (36 + stain * 16 + light * 34 + diffuse * 10) * edge;
    out[index + 3] = 255;
  }
  return (c, view) => {
    const { width, height } = view,
      scale = Math.max(2, Math.sqrt((width * height) / 60000)),
      w = Math.ceil(width / scale),
      h = Math.ceil(height / scale);
    if (!pixels || canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      pixels = paint.createImageData(w, h);
    }
    const sx = width / w,
      sy = height / h;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) * sx,
          y = (j + 0.5) * sy;
        shade(
          pixels.data,
          (i + j * w) * 4,
          view.ray(ray, x, y),
          (x / width - 0.5) ** 2 * 4 + (y / height - 0.5) ** 2 * 4,
        );
      }
    paint.putImageData(pixels, 0, 0);
    c.drawImage(canvas, 0, 0, width, height);
  };
}
function disc(c, x, y, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  c.fill();
}
function haze(c, x, y, r, ink) {
  const v = c.createRadialGradient(x, y, 0, x, y, r);
  v.addColorStop(0, ink);
  v.addColorStop(1, ink.slice(0, 7) + "00");
  c.fillStyle = v;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}
function spike(c, r, color) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(-0.9, 0);
  c.lineTo(0, -r);
  c.lineTo(0.9, 0);
  c.lineTo(0, r);
  c.fill();
}
function glint(c, x, y, tint) {
  c.save();
  c.translate(x, y);
  haze(c, 0, 0, 44, tint + "33");
  haze(c, 0, 0, 18, tint + "61");
  haze(c, 0, 0, 9, tint + "cd");
  spike(c, 26, tint + "b5");
  c.rotate(Math.PI / 2);
  spike(c, 20, tint + "b5");
  c.rotate(Math.PI / 4);
  spike(c, 9, tint + "9a");
  c.rotate(Math.PI / 2);
  spike(c, 9, tint + "9a");
  disc(c, 0, 0, 3.8, tint);
  disc(c, 0, 0, 2.4, "#fffcf2");
  c.restore();
}
const colors = ["#8bbfff", "#b4d9ff", "#dbe9ff", "#fff7e6", "#ffdfac", "#ffb478", "#ff8b68"];
function tone(bv) {
  if (bv === null) return 2;
  const i = [-0.14, 0.03, 0.4, 0.75, 1.25, 1.65].findIndex((t) => bv < t);
  return i < 0 ? 6 : i;
}
export function starlight() {
  const plate = surface(192, 192 * colors.length),
    ink = plate.getContext("2d");
  ink.scale(2, 2);
  colors.forEach((tint, i) => glint(ink, 48, 48 + i * 96, tint));
  const hues = stars.map((p) => tone(p.bv));
  return (c, view, visible) => {
    const zoom = Math.min(1.7, Math.max(0.85, (65 / view.fov) ** 0.28));
    for (const p of visible) {
      const mag = stars[p.i].mag,
        hue = hues[p.i];
      if (mag < 3.7) {
        const r = (5 + 34 * Math.exp(-0.53 * (mag + 1))) * zoom;
        c.drawImage(plate, 0, 192 * hue, 192, 192, p.x - r, p.y - r, r * 2, r * 2);
      } else {
        const r = (2.38 - 0.255 * mag) * zoom;
        c.globalAlpha = Math.min(0.95, 1.6 - 0.16 * mag);
        c.fillStyle = colors[hue];
        c.fillRect(p.x - r * 0.5, p.y - r * 0.5, r, r);
        c.globalAlpha = 1;
      }
    }
  };
}
// Hand-coloured chart symbols: dust lanes and reflection nebulosity are
// illustrative. The points shining through are always catalogue stars.
const art = new Map();
function cloud(x, y, noise) {
  let sum = 0,
    amplitude = 1;
  for (let i = 0; i < 6; i++) {
    sum += noise(x, y) * amplitude;
    amplitude *= 0.66;
    const u = 1.8 * x + 1.15 * y;
    y = 1.8 * y - 1.15 * x;
    x = u;
  }
  return sum;
}
function dust(x, y, noise) {
  const grain = cloud(x * 3, y * 3, noise),
    warp = cloud(x * 4 + 38, y * 4 + 38, noise),
    fibre = cloud(11 * x + grain, 9 * y + warp, noise),
    r = x * x + y * y;
  const bright = Math.max(0, 1 - r) ** 2 * (0.7 + grain + 0.5 * warp);
  const vein = 1 / (1 + 300 * (y + 0.22 * warp + 0.1 * fibre + 0.14) ** 2);
  const ridge = Math.exp(-Math.abs(r - 0.22 + 0.16 * grain + 0.1 * warp) * 36);
  return [Math.max(0, bright * (1.25 + 0.55 * fibre) * (1 - 0.91 * vein)), ridge * (1 - r)];
}
function andromeda(x, y, n) {
  const z = x * 0.57 + y * 0.82,
    t = (y * 0.57 - x * 0.82) * 3.45,
    r = Math.sqrt(z * z + t * t);
  const a = Math.atan2(t, z),
    lane = Math.sin(29 * r + 2 * a + 4 * n),
    arms = 1 - (0.47 + 0.26 * Math.sin(a)) * Math.max(0, lane) ** 2;
  const disc = Math.max(0, 1 - r) ** 1.6 * (1 + 1.13 * n) * arms,
    core = 1 / (1 + 170 * (z * z + t * t * 0.23));
  return [138 * disc + 296 * core, 149 * disc + 219 * core, 209 * disc + 128 * core];
}
function palette(target, noise) {
  if (target.name === "Andromeda Galaxy") return (x, y) => andromeda(x, y, cloud(x * 10, y * 10, noise));
  if (target.name === "Pleiades")
    return (x, y) => {
      const w = cloud(7 * x - 3 * y, 0.75 * x + 3 * y, noise);
      const gas = (1 - x * x - y * y) ** 2 * Math.max(0, 0.65 + w);
      return [36 * gas, 79 * gas, 163 * gas];
    };
  if (target.name.endsWith("Nebula"))
    return (x, y) => {
      const [gas, ridge] = dust(x, y, noise),
        h = 1 / (1 + 95 * (x * x + y * y));
      return [132 * gas + 48 * ridge + 90 * h, 41 * gas + 28 * ridge + 147 * h, 84 * gas + 80 * ridge + 207 * h];
    };
  return (x, y) => {
    const h = 1 / (1 + 20 * (x * x + y * y)),
      light = h * (0.94 + noise(140 * x, 140 * y) + 0.4 * noise(26 * x, 26 * y));
    return [204 * light, 184 * light, 134 * light];
  };
}
function illustration(target) {
  const size = 224,
    plate = surface(size, size),
    c = plate.getContext("2d"),
    pixels = c.createImageData(size, size),
    ink = palette(target, grain(Math.round(target.ra * 100)));
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) * 2) / size - 1,
        y = ((j + 0.5) * 2) / size - 1,
        r = x * x + y * y;
      if (r >= 1) continue;
      const [a, b, d] = ink(x, y),
        k = (i + j * size) * 4;
      pixels.data[k] = a;
      pixels.data[k + 1] = b;
      pixels.data[k + 2] = d;
      pixels.data[k + 3] = Math.min(255, 765 * (1 - r));
    }
  c.putImageData(pixels, 0, 0);
  return plate;
}
export function nebulae(c, view, hits) {
  c.save();
  c.globalCompositeOperation = "lighter";
  for (const h of hits) {
    const { target, x, y } = h;
    if (target.kind !== "Deep sky") continue;
    if (!art.has(target)) art.set(target, illustration(target));
    const r = Math.max(24, view.r * 0.016) * (target.name === "Andromeda Galaxy" ? 1.45 : 1);
    const n = view.project(target.ra, target.dec + 0.01);
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(n.x - x, y - n.y));
    c.drawImage(art.get(target), -r, -r, r * 2, r * 2);
    c.restore();
    h.offset = 12 + r * 0.62;
  }
  c.restore();
}
function brightLimb(view, { sun, moon }) {
  // Project a short step from the Moon along the great circle toward the
  // Sun, not the chord across the whole stereographic chart.
  const p = view.project(moon.ra, moon.dec),
    a = view.project(sun.ra, sun.dec);
  const lat = (moon.dec * tau) / 360,
    d = ((sun.ra - moon.ra) * tau) / 360;
  if (!p || !a) return 0;
  const east = Math.sin(d),
    north = Math.tan((sun.dec * tau) / 360) * Math.cos(lat) - Math.sin(lat) * Math.cos(d);
  const q = view.project(moon.ra + (0.001 * east) / Math.cos(lat), moon.dec + 0.001 * north);
  return Math.atan2(q.y - p.y, q.x - p.x);
}
function lunar(c, r, angle, k) {
  c.save();
  c.rotate(angle);
  haze(c, 0, 0, r * 3.7, "#cae1ff58");
  disc(c, 0, 0, r, "#293856");
  c.beginPath();
  c.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
  c.ellipse(0, 0, Math.abs(2 * k - 1) * r, r, 0, Math.PI / 2, -Math.PI / 2, k < 0.5);
  c.closePath();
  c.fillStyle = "#fff2ce";
  c.fill();
  c.clip();
  for (const [x, y, s] of [
    [-0.2, 0.32, 0.22],
    [0.28, -0.49, 0.25],
    [0.5, -0.16, 0.17],
    [0.05, -0.19, 0.2],
    [-0.51, -0.36, 0.27],
  ])
    disc(c, x * r, y * r, s * r, "#83756739");
  c.restore();
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  c.strokeStyle = "#ebf5ffd0";
  c.lineWidth = 0.8;
  c.stroke();
}
function solar(c, r) {
  haze(c, 0, 0, r * 6, "#ffab454d");
  haze(c, 0, 0, r * 2.7, "#ffcc6c96");
  disc(c, 0, 0, r, "#ffbc52");
  haze(c, 0, 0, r, "#fff8ca");
  c.beginPath();
  c.arc(0, 0, r, 0, tau);
  c.strokeStyle = "#fffbc4";
  c.lineWidth = 1.5;
  c.stroke();
}
export function solarDiscs(c, view, hits, system) {
  // As with star discs, an enlarged chart symbol at wide angles.
  const r = Math.max(11, view.r * 0.00232);
  for (const h of hits) {
    if (h.target.mag !== null) continue;
    c.save();
    c.translate(h.x, h.y);
    h.radius = r + 3;
    if (h.target === system.moon) lunar(c, r, brightLimb(view, system), system.illumination);
    else solar(c, r);
    c.restore();
  }
}
