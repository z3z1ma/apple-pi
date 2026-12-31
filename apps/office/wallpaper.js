// Shared, tileable turbulence. Move through the field, not through a new
// set of random numbers per resolution, when a display changes size.
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}
let field;
function turbulence() {
  const f = new Float32Array(512 * 512),
    r = random(923);
  for (let s = 128, amp = 1; s >= 1; s >>= 1, amp *= 0.575) {
    addOctave(f, r, s, amp);
  }
  return f;
}
function addOctave(f, r, s, amp) {
  const n = 512 / s,
    a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = (r() - 0.5) * amp;
  for (let y = 0, k = 0; y < 512; y++) {
    const j = ((y / s) | 0) * n,
      l = (j + n) % a.length,
      v = (y / s) % 1;
    for (let i = 0; i < n; i++) {
      const m = (i + 1) % n,
        b = a[j + i] * (1 - v) + a[l + i] * v,
        d = (a[j + m] * (1 - v) + a[l + m] * v - b) / s;
      for (let x = 0; x < s; x++) f[k++] += b + d * x;
    }
  }
}
function noise(x, y) {
  return field[((y & 511) << 9) + (x & 511)];
}
function smooth(x, y) {
  const i = (y & 511) * 512,
    j = (i + 512) & 262143,
    a = x & 511,
    b = (x + 1) & 511,
    f = x - (x | 0),
    g = y - (y | 0);
  return (field[i + a] * (1 - f) + field[i + b] * f) * (1 - g) + (field[j + a] * (1 - f) + field[j + b] * f) * g;
}
function sat(v) {
  return Math.min(1, Math.max(0, v));
}
export function wallpaper(canvas, seedString, variant = 0) {
  field ??= turbulence();
  let hash = 31;
  for (const c of String(seedString)) hash = Math.imul(hash ^ c.codePointAt(0), 16777619);
  const rand = random(hash ^ Math.imul(variant + 1, 0x9e3779b9));
  for (let i = 0; i < 5; i++) rand();
  const ctx = canvas.getContext("2d"),
    w = canvas.width,
    h = canvas.height,
    img = ctx.createImageData(w, h),
    p = img.data;
  const X = rand() * 512 + 1024,
    Y = rand() * 512 + 1024,
    night = variant % 3 === 1,
    space = variant % 3 === 2,
    mirror = rand() < 0.5;
  const lake = Math.max(1, Math.floor(h * 0.735)),
    sun = 0.16 + rand() * 0.19,
    tilt = 0.35 + 0.25 * rand(),
    peak = 0.57 + rand() * 0.18;
  const scene = { w, h, p, X, Y, lake, sun, night, space, rand };
  sky(scene, tilt);
  if (night || space) stars(scene);
  if (!space) {
    mountains(scene, peak);
    reflection(scene);
    headlands(scene);
  }
  if (mirror) {
    const pixels = new Uint32Array(p.buffer);
    for (let y = 0; y < h; y++) pixels.subarray(y * w, (y + 1) * w).reverse();
  }
  ctx.putImageData(img, 0, 0);
}

function sky({ w, h, p, X, Y, lake, sun, night, space }, tilt) {
  for (let y = 0, k = 0; y < (space ? h : lake); y++) {
    const v = y / h;
    for (let x = 0; x < w; x++, k += 4) {
      const u = x / w,
        dx = u - sun,
        dy = v - 0.52;
      let r, g, b;
      if (space) {
        const d = v - 0.5 + tilt * (u - 0.5),
          n = noise(X + u * 480, Y + v * 264),
          t = noise(X + u * 700 + n * 64, Y + d * 460 + n * 56),
          dust = noise(X + u * 1250 + t * 63, Y + v * 800 + t * 114);
        const band = sat(1 - Math.abs(d + n * 0.31 + t * 0.14) * 2.35),
          hot = band * band * (1 + 0.67 * t + 0.26 * dust),
          core = sat(1 - 7 * Math.abs(d + 0.25 * n + 0.22 * t + 0.1 * dust)) * sat(1 - 2.2 * Math.abs(u - 0.46));
        const pink = sat(1.55 - 2 * u + n * 0.42),
          mist = sat(0.55 + n + t * 0.47);
        r = 6 + mist * 24 + hot * (66 + 102 * pink) + 100 * core;
        g = 5 + mist * 11 + hot * (30 + 17 * (1 - pink)) + 160 * core;
        b = 27 + mist * 48 + hot * (174 - 65 * pink) + 116 * core;
      } else if (night) {
        const a = u + 0.36 * v * (u - 0.4),
          q = smooth(X + a * 216, Y + v * 9),
          s = smooth(X + a * 880, Y + v * 58);
        const fold = Math.sin(a * (7 + sun * 9) + X + 0.7 * q),
          curtain = 0.345 + 0.105 * fold + 0.135 * q + 0.013 * s - v;
        const shimmer = 0.93 + 0.59 * q + 0.53 * s + 0.45 * noise(X + a * 3600, Y + v * 18);
        const ridge = curtain + 0.095 * Math.sin(a * 16 + q * 5) + 0.063;
        const ray =
          shimmer *
          (sat(0.58 + curtain * 16) / (1 + curtain * curtain * 46) +
            (0.54 * sat(0.77 + ridge * 19)) / (1 + ridge * ridge * 190));
        const glow = sat(0.93 + v - 0.52 * u + 0.27 * q),
          violet = sat(curtain * 4 + 0.06),
          base = v * v;
        r = 4 + base * 100 + ray * (11 + violet * 82);
        g = 8 + base * 172 + ray * (234 - 195 * violet) * glow;
        b = 33 + base * 206 + ray * (133 + 49 * violet);
      } else {
        const n = noise(X + u * 410, Y + v * 710),
          cloud = noise(X + u * 460 + n * 49, Y + v * 1280 + n * 115),
          veil = sat((cloud + 0.52 * n - 0.01) * 2.3) * sat(2 - v * 3.6);
        const halo = 1 / (1 + 12 * dx * dx + 19 * dy * dy),
          l = sat(v * 1.63),
          warm = sat(1 - Math.abs(v - 0.39) * 3);
        r = 31 + 220 * l + halo * 149 + veil * (95 + warm * 31);
        g = 49 + 95 * l + halo * 94 + veil * 48;
        b = 115 + 70 * l + halo * 11 + veil * 26 - warm * halo * 72;
      }
      const grain = (noise(x, y) + noise(x * 16, y * 21)) * 3;
      p[k] = r + grain;
      p[k + 1] = g + grain;
      p[k + 2] = b + grain;
      p[k + 3] = 255;
    }
  }
}
function stars({ w, h, p, space, rand }) {
  for (let i = 0; i < (space ? 8500 : 1700); i++) {
    const x = (rand() * w) | 0,
      y = (rand() * h) | 0,
      z = rand() ** 8,
      size = z > 0.97 ? Math.ceil(w / 160) : 1;
    if (!space && y > h * 0.55) continue;
    for (let j = Math.max(-size, -y); j <= Math.min(size, h - y - 1); j++)
      for (let m = Math.max(-size, -x); m <= Math.min(size, w - x - 1); m++) {
        const k = ((y + j) * w + x + m) * 4,
          dist = ((j * j + m * m) * 768 * 768) / (w * w),
          l = (24 + z * 240) / (1 + dist * (z > 0.97 ? 1.4 : 6));
        p[k] += l;
        p[k + 1] += l;
        p[k + 2] += l * 1.24;
      }
  }
}

function mountains(scene, peak) {
  const { w } = scene;
  // A relief map in camera space. Trace the grazing light across each
  // scanline; a projecting spur casts its own shadow on the next face.
  const profile = new Float32Array(w),
    prev = new Float32Array(w);
  for (let layer = 0; layer < 2; layer++) {
    ridge(scene, peak, profile, prev, layer);
  }
}
function ridge({ w, h, p, X, Y, lake, sun, night }, peak, profile, prev, layer) {
  const offset = X + layer * 240;
  for (let x = 0; x < w; x++) {
    const u = x / w,
      d = Math.abs(u - peak);
    profile[x] = layer
      ? (night ? 0.37 : 0.177) + Math.min(d * 0.98, 0.21 + 0.095 * Math.sin(u * 18 + Y)) + 0.185 * sat((0.5 - u) * 3)
      : 0.39 + 0.06 * Math.sin(u * 13 + X);
  }
  for (let y = layer ? 0 : Math.floor(0.123 * h); y < lake; y++) {
    let shadow = -1,
      prior = 0;
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const k = (y * w + x) * 4,
        u = x / w,
        tx = offset + u * 830,
        ty = Y + v * 460;
      const a = smooth(tx + v * 157, ty * 0.74),
        s = smooth(tx * 2 + a * 40 - v * 128, ty * 1.45),
        rock = smooth(tx * 5 + 25 * s, ty * 2.8 + 15 * a);
      const depth = v - profile[x] + a * 0.144 + s * 0.062 + rock * 0.014;
      const slope = (depth - prior) * w,
        up = (depth - prev[x]) * h;
      prev[x] = depth;
      prior = depth;
      shadow = Math.max(shadow - 0.39 / w, depth);
      if (depth < 0) continue;
      const snow = sat((0.435 - v + up * 0.061 + s * 0.23 + rock * 0.15) * 5.8),
        light = sat((slope + 0.36) * 0.72) * sat(1 - (shadow - depth) * 260) * sat((0.58 - v) * 4.5);
      const haze = sat((v - 0.41) * 3) * 0.51 + (1 - layer) * 0.42;
      const sky = sat(0.51 + 0.2 * up + 0.38 * s + 0.23 * rock + 0.15 * slope);
      const ice = snow * (0.35 + 0.65 * sky);
      let r, g, b;
      if (night) {
        const shine = 0.33 * ice + light * (0.3 + 0.7 * ice);
        r = 7 + shine * 82 + haze * 32;
        g = 14 + shine * 130 + haze * 61;
        b = 35 + shine * 166 + haze * 72;
      } else {
        const heat = light * (0.56 + 0.48 * ice);
        r = 26 + ice * 95 + heat * 179 + haze * 117;
        g = 26 + ice * 84 + heat * (48 + 86 * ice) + haze * 62;
        b = 62 + ice * 107 + heat * 25 + haze * 61;
        // Backlit dust catches the last warm light above the treeline.
        const flare = (1 - 0.47 * layer) / (1 + 28 * (u - sun) * (u - sun) + 43 * (v - 0.45) * (v - 0.45));
        r += (257 - r) * flare * 0.6;
        g += (139 - g) * flare * 0.58;
        b += (112 - b) * flare * 0.44;
      }
      p[k] = r;
      p[k + 1] = g;
      p[k + 2] = b;
    }
  }
}
function reflection({ w, h, p, X, Y, lake, rand }) {
  // Compress the reflection towards the viewer, breaking it up with
  // elongated ripples. Closer headlands hide part of the reflected sky.
  for (let y = lake; y < h; y++) {
    const f = (y - lake) / h;
    for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x),
        ripple = noise(X + (x / w) * 1420, Y + y * 37),
        sy = Math.max(
          0,
          Math.min(lake - 1, Math.floor(lake - 1 - (y - lake) * (1.61 + ripple * 0.36 + rand() * 0.027))),
        );
      const j = (sy * w + x) * 4;
      for (let c = 0; c < 3; c++) p[k + c] = p[j + c] * (0.94 - f * 0.85) + 2 + c * 3 + ripple * 12;
      p[k + 3] = 255;
    }
  }
}
function headlands(scene) {
  const { w, h, X, Y, lake, rand } = scene;
  const profile = new Float32Array(w);
  const tint = scene.night ? [26, 58, 67] : [100, 82, 117];
  // Successive pine-covered headlands meet a still alpine lake.
  for (let layer = 0; layer < 4; layer++) {
    let tip = 1;
    const shore = lake + Math.floor(layer * layer * 0.009 * h);
    for (let x = 0; x < w; x++) {
      const u = x / w,
        d = layer % 2 ? 1 - u : u,
        tx = X + layer * 106 + u * 490;
      const base = 0.518 + layer * 0.049 + (0.31 + 0.043 * layer) * d + smooth(tx, Y) * 0.124;
      tip = Math.min(base - rand() ** 8 * (0.011 + 0.005 * layer), tip + 6 / w);
      profile[x] = tip;
    }
    paintForest(scene, profile, shore, layer, tint);
  }
}
function paintForest({ w, h, X, Y, p, rand }, profile, shore, layer, [r, g, b]) {
  let tip = 1;
  for (let x = w - 1; x >= 0; x--) {
    const u = x / w,
      tx = X + layer * 106 + u * 490;
    tip = Math.min(profile[x], tip + 6 / w);
    const canopy = tip + (rand() - 0.5) * 0.004;
    const mist = (3 - layer) * 0.158;
    for (let y = (canopy * h) | 0; y < h; y++) {
      const reflected = y >= shore,
        water = reflected ? noise(X + u * 1560, Y + y * 43) : 0;
      const v = reflected ? (shore - 1 - (y - shore) * (1.21 + water * 0.49)) / h : y / h;
      if (reflected && v < canopy - 0.05) break;
      if (reflected && v < canopy) continue;
      const fog =
        (mist +
          sat((v - tip) * 5) * (0.245 - 0.061 * layer) +
          0.093 * noise(tx * 2, Y + v * 510) +
          0.041 * noise(tx * 7, Y + v * 1100)) *
        (reflected ? 0.88 : 1);
      const k = 4 * (y * w + x);
      p[k] = 7 + fog * r + water * 9;
      p[k + 1] = 12 + fog * g + water * 9;
      p[k + 2] = 28 + fog * b + water * 9;
    }
  }
}
