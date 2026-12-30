import { T } from "./graphics.js";

const TAU = 2 * Math.PI;
const { sin, cos, random, sqrt } = Math;
const [glow, star, smoke, fire, ripple, seal, cross, shard, streak, plume, coal, beam] = Array.from(
  { length: 12 },
  (_, i) => i,
);

// Paint once at boot. Hard-edged, shaded clouds keep their silhouette against bright sky.
function makeAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 768;
  const c = canvas.getContext("2d");
  function tile(i) {
    c.setTransform(1, 0, 0, 1, 128 + 256 * (i % 4), 128 + 256 * Math.floor(i / 4));
    c.fillStyle = c.strokeStyle = "white";
  }
  function path(d, color) {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  }
  function halo(alpha = 1) {
    const fill = c.createRadialGradient(0, 0, 0, 0, 0, 119);
    for (const [t, a] of [
      [0, 1],
      [0.12, 0.85],
      [0.28, 0.51],
      [0.53, 0.18],
      [1, 0],
    ])
      fill.addColorStop(t, `rgba(255,255,255,${a * alpha})`);
    c.fillStyle = fill;
    c.fillRect(-119, -119, 238, 238);
  }
  tile(glow);
  halo();
  tile(star);
  halo(0.52);
  path("M0 -119 C3 -16 8 -5 116 0 C8 5 3 16 0 119 C-3 16 -8 5 -116 0 C-8 -5 -3 -16 0 -119", "white");
  const cloud =
    "M-64 66 C-106 61 -122 14 -85 -13 C-98 -45 -71 -82 -39 -74 C-15 -108 37 -92 51 -61 C88 -67 106 -27 93 1 C125 28 85 85 51 70 C22 102 -39 95 -64 66";
  for (const i of [smoke, fire]) {
    tile(i);
    path(cloud, i === fire ? "#d53b19" : "#99939b");
    path(
      "M-76 39 Q-108 26 -77 -8 Q-85 -70 -31 -65 Q18 -102 47 -52 Q95 -40 79 -1 Q102 36 55 51 Q42 28 21 44 Q-11 80 -29 42 Q-56 25 -76 39",
      i === fire ? "#ff8b16" : "#dbd4cd",
    );
    path(
      "M-61 3 Q-73 -59 -24 -55 Q19 -93 38 -41 Q84 -40 61 3 Q30 -31 10 10 Q-19 -15 -61 3",
      i === fire ? "#ffe868" : "#fff5dd",
    );
    if (i === fire) path("M-37 -21 Q-7 -30 -16 -58 Q22 -38 17 -19 L42 -25 Q14 18 34 30 Q-22 27 -37 -21", "#ffffd8");
  }
  function arc(r, w, s = 0, e = TAU) {
    c.beginPath();
    c.arc(0, 0, r, s, e);
    c.lineWidth = w;
    c.stroke();
  }
  tile(ripple);
  arc(108, 5);
  arc(102, 2, 0, 2.2);
  arc(102, 2, 3.1, 5.3);
  tile(seal);
  arc(105, 3);
  arc(84, 2);
  for (let i = 0; i < 48; i++) {
    if (i % 6 === 0) {
      path("M0 -118 L7 -100 L0 -73 L-7 -100Z", "white");
      arc(95, 4, 0.13, 0.65);
    } else c.fillRect(-1.5, 97, 3, 6);
    c.rotate(TAU / 48);
  }
  tile(cross);
  path("M-30 -94 H30 V-30 H94 V30 H30 V94 H-30 V30 H-94 V-30 H-30Z", "white");
  tile(shard);
  path("M0 -108 L54 0 L0 108 L-54 0Z", "white");
  tile(streak);
  path("M-117 0 Q-30 -9 73 -39 Q114 -42 114 0 Q114 42 73 39 Q-30 9 -117 0", "white");
  tile(plume);
  path("M-108 3 Q-38 -5 -7 -31 L-19 -10 L54 -55 L48 -20 Q106 -47 114 -8 Q106 44 43 24 L55 53 L-11 18 L-7 31Z", "white");
  tile(coal);
  path("M-80 -62 L56 -98 L80 2 L-5 89 L-66 44Z", "#583638");
  path("M-80 -62 L56 -98 L37 -57 L-66 44Z", "#ffa321");
  tile(beam);
  const grad = c.createLinearGradient(0, -118, 0, 118);
  grad.addColorStop(0, "#fff0");
  grad.addColorStop(1, "#ffff");
  c.fillStyle = grad;
  c.fillRect(-116, -118, 232, 236);
  c.globalCompositeOperation = "destination-in";
  const sides = c.createLinearGradient(-116, 0, 116, 0);
  for (const [p, a] of [
    [0, 0],
    [0.16, 0.53],
    [0.2, 0.42],
    [0.42, 0.9],
    [0.5, 1],
    [0.55, 0.71],
    [0.79, 0.42],
    [0.84, 0.56],
    [1, 0],
  ])
    sides.addColorStop(p, `rgba(255,255,255,${a})`);
  c.fillStyle = sides;
  c.save();
  c.beginPath();
  c.rect(-120, -120, 240, 240);
  c.clip();
  c.fillRect(-120, -120, 240, 240);
  c.restore();
  return atlasTexture(c);
}

function atlasTexture(c) {
  const { canvas } = c;
  // White under transparent texels avoids dark fringes as the mips shrink.
  const { data } = c.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < data.length; i += 4) if (!data[i + 3]) data[i] = data[i + 1] = data[i + 2] = 255;
  const map = new T.DataTexture(new Uint8Array(data.buffer), canvas.width, canvas.height);
  map.flipY = true;
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

// Everything from a tiny spark to the orbital seal goes through one draw. The
// triangles are world-space so a ship can sail behind a tower mid-salvo.
function makeBatch(scene, camera) {
  const capacity = 4096;
  const geometry = new T.BufferGeometry();
  const data = new Float32Array(capacity * 4 * 9);
  const buffer = new T.InterleavedBuffer(data, 9).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute("position", new T.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute("uv", new T.InterleavedBufferAttribute(buffer, 2, 3));
  geometry.setAttribute("color", new T.InterleavedBufferAttribute(buffer, 4, 5));
  const index = new Uint16Array(capacity * 6);
  for (let i = 0; i < capacity; i++) index.set([4 * i, 4 * i + 1, 4 * i + 2, 4 * i, 4 * i + 2, 4 * i + 3], i * 6);
  geometry.setIndex(new T.BufferAttribute(index, 1));
  const mesh = new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({
      map: makeAtlas(),
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      fog: false,
      side: T.DoubleSide,
      forceSinglePass: true,
    }),
  );
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
  const right = new T.Vector3(),
    up = new T.Vector3(),
    across = new T.Vector3(),
    vertical = new T.Vector3();
  const color = new T.Color();
  let cursor = 0;
  function begin() {
    cursor = 0;
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  }
  function end() {
    mesh.visible = cursor > 0;
    geometry.setDrawRange(0, cursor / 6);
    buffer.clearUpdateRanges();
    buffer.addUpdateRange(0, cursor);
    buffer.needsUpdate = true;
  }
  function vertex(x, y, z, u, v, opacity) {
    data[cursor++] = x;
    data[cursor++] = y;
    data[cursor++] = z;
    data[cursor++] = u;
    data[cursor++] = v;
    data[cursor++] = color.r;
    data[cursor++] = color.g;
    data[cursor++] = color.b;
    data[cursor++] = opacity;
  }
  function quad(tile, x, y, z, tint, opacity) {
    if (opacity <= 0.01 || cursor >= data.length) return;
    color.setHex(tint);
    const u = (tile % 4) / 4,
      v = 1 - Math.floor(tile / 4) / 3;
    vertex(x - across.x - vertical.x, y - across.y - vertical.y, z - across.z - vertical.z, u, v - 1 / 3, opacity);
    vertex(
      x + across.x - vertical.x,
      y + across.y - vertical.y,
      z + across.z - vertical.z,
      u + 0.25,
      v - 1 / 3,
      opacity,
    );
    vertex(x + across.x + vertical.x, y + across.y + vertical.y, z + across.z + vertical.z, u + 0.25, v, opacity);
    vertex(x - across.x + vertical.x, y - across.y + vertical.y, z - across.z + vertical.z, u, v, opacity);
  }
  function stamp(tile, x, y, z, tint, opacity, w, h = w, a = 0) {
    across
      .copy(right)
      .multiplyScalar(cos(a))
      .addScaledVector(up, sin(a))
      .multiplyScalar(w * 0.5);
    vertical
      .copy(up)
      .multiplyScalar(cos(a))
      .addScaledVector(right, -sin(a))
      .multiplyScalar(h * 0.5);
    quad(tile, x, y, z, tint, opacity);
  }
  function ring(tile, x, y, z, tint, opacity, r, a = 0) {
    across.set(cos(a) * r, 0, sin(a) * r);
    vertical.set(sin(a) * r, 0, -cos(a) * r);
    quad(tile, x, y, z, tint, opacity);
  }
  function column(x, y, z, tint, opacity, w, h) {
    across.copy(right).multiplyScalar(w * 0.5);
    vertical.set(0, h * 0.5, 0);
    quad(beam, x, y + h * 0.46, z, tint, opacity);
  }
  function line(tile, x, y, z, tint, opacity, dx, dy, dz, w) {
    across.set(dx, dy, dz).multiplyScalar(0.5);
    const rx = across.dot(right),
      ry = across.dot(up);
    vertical
      .copy(up)
      .multiplyScalar(rx)
      .addScaledVector(right, -ry)
      .setLength(w * 0.5);
    quad(tile, x - across.x, y - across.y, z - across.z, tint, opacity);
  }
  return { begin, end, stamp, ring, column, line };
}

const white = 0xfffee2,
  amber = 0xffb138,
  opal = 0x5efff4,
  vermilion = 0xff4235,
  jade = 0x68ffac;
const hue = (owner) => (owner === 2 ? vermilion : opal);
const fract = (n) => n - Math.floor(n);
const ease = (n) => 1 - (1 - n) ** 3;

function blast(b, e, t) {
  const { type, x, y, z, r, seed } = e;
  const big = type === "boom";
  const size = big ? Math.max(1.1, 1.46 * r) : e.heavy ? 1.11 : 0.61;
  const age = t / e.life;
  for (let i = 0; i < (big ? 12 : 3); i++) {
    const a = seed + i * 2.4;
    const f = (age - i * 0.011) * (0.94 + fract(a) * 0.45);
    if (f < 0 || f > 1) continue;
    const d = (0.38 + fract(5 * a) * 0.6) * size * ease(f);
    const s = size * (0.74 + fract(2 * a) * 0.65) * ease(Math.min(1, 7 * f));
    const px = x + cos(a) * d,
      py = y + size * f * (1 + sin(a)),
      pz = z + sin(a) * d;
    b.stamp(smoke, px, py, pz, big ? 0x806573 : 0xd9caca, 1 - f * f, s, s, sin(a) * f);
    b.stamp(fire, px, py, pz, white, Math.min(1, 1.69 - f * 3.9), s * 1.1, s * 1.1, a + f);
  }
  if (e.reduced) return;
  if (age < 0.42) {
    const flash = 1 - age / 0.42;
    b.ring(ripple, x, y, z, white, flash, size * (0.35 + 2.2 * ease(1 - flash)));
    b.stamp(glow, x, y, z, amber, flash * 0.63, 5.2 * size);
    b.stamp(star, x, y, z, white, flash ** 3, 6 * size, 3.6 * size, 0.17);
  }
  sparks(b, e, age, size, big);
}

function sparks(b, e, age, size, big) {
  for (let i = 0; i < (big ? 32 : 9); i++) {
    const a = e.seed + i * 2.4;
    const f = age * (1.25 + fract(a) * 2.4);
    if (f > 1) continue;
    const d = size * (1 + fract(a * 33) * 2) * f * (2 - f);
    const lift = size * (f * (fract(a * 5) * 5 + 1) - f * f * 4);
    const x = e.x + d * cos(a),
      y = e.y + lift,
      z = e.z + d * sin(a);
    if (big && i % 3 === 1) b.stamp(coal, x, y, z, white, 1 - f * f, 0.22 * size, 0.24 * size, a + 9 * f);
    else {
      const s = size * (1 - f);
      b.line(streak, x, y, z, amber, 1 - f * f, s * cos(a), s * (lift / size - 2 * f), s * sin(a), s * 0.26);
      b.stamp(shard, x, y, z, white, 1 - f, s * 0.12, s * 0.21, a);
    }
  }
}

function muzzle(b, e, t, tint, strength) {
  if (t < 0.2 && !e.reduced) {
    const pulse = 1 - t / 0.2;
    b.stamp(glow, e.x, e.y, e.z, tint, pulse, 4 * strength);
    b.stamp(star, e.x, e.y, e.z, white, pulse, 2.8 * strength, 1.7 * strength, e.seed);
  }
}

function launch(b, e, t) {
  const heavy = e.type === "heavy",
    heal = e.type === "heal";
  const tint = heal ? jade : hue(e.owner);
  const strength = heavy ? 1.5 : 1;
  const f = Math.min(1, t / e.duration);
  const lift = e.lift;
  const dx = e.to.x - e.x,
    dy = (e.to.y || 1) + e.impactLift - e.y,
    dz = e.to.z - e.z;
  const x = e.x + dx * f,
    y = e.y + dy * f + lift * f * (1 - f),
    z = e.z + dz * f;
  const trail = Math.min(f, e.trail);
  muzzle(b, e, t, tint, strength);
  if (f < 1) {
    const vx = dx * trail,
      vy = (dy + lift * (1 - 2 * f + trail)) * trail,
      vz = dz * trail;
    b.line(streak, x, y, z, tint, 0.93, vx, vy, vz, strength * 0.84);
    b.line(heavy ? plume : streak, x, y, z, white, 0.95, vx * 0.84, vy * 0.84, vz * 0.84, strength * 0.27);
    b.stamp(glow, x, y, z, tint, 1, strength * 2.7);
    b.stamp(star, x, y, z, white, 1, strength * 1.45, strength * 0.94, e.reduced ? 0 : t * 8);
  }
  if (heal && f === 1) mend(b, x, y, z, t - e.duration);
}

function mend(b, x, y, z, t) {
  const f = t / 0.84;
  b.ring(seal, x, y - 0.28, z, jade, 1 - f, 1 + ease(f), t * 2);
  b.stamp(glow, x, y, z, jade, 0.68 * (1 - f), 3.8);
  for (let i = 0; i < 4; i++) {
    const v = f - i * 0.09;
    if (v < 0) continue;
    const px = x + cos(i * 2.4) * 0.86,
      py = y + 1.8 * v,
      pz = z + sin(i * 2.4) * 0.86;
    b.stamp(cross, px, py, pz, 0x119477, 1 - f, 0.53);
    b.stamp(cross, px, py, pz, white, 1 - f, 0.37);
  }
}

function rise(b, e, t) {
  const capture = e.type === "capture";
  const f = t / e.life;
  const r = capture ? 3.6 : Math.max(0.84, e.r);
  const tint = e.type === "research" ? amber : hue(e.owner);
  const py = e.y + 0.17;
  const pulse = 1 - f * f;
  b.ring(ripple, e.x, py, e.z, white, 1 - f, r * (0.9 + ease(f) * 1.95));
  b.ring(seal, e.x, py + r * ease(f), e.z, tint, pulse, r * 1.52, f * 1.4);
  b.column(e.x, py, e.z, tint, 0.46 * pulse, 1.62 * r, r * 4.8 * ease(f));
  if (e.reduced) return;
  for (let i = 0; i < 24; i++) {
    const a = e.seed + i * 2.4;
    const v = f * 1.5 - fract(a * 5) * 0.5;
    if (v <= 0 || v >= 1) continue;
    const d = r * (0.66 + fract(a) * 0.6);
    const x = e.x + d * cos(a + f),
      z = e.z + d * sin(a + f);
    const y = py + r * v * (1.3 + fract(a * 3) * 1.6);
    const s = sin(v * Math.PI) * sqrt(r);
    b.column(x, y, z, i % 3 ? tint : white, sin(v * Math.PI), s * 0.085, s * 0.94);
    b.stamp(star, x, y, z, white, 1 - v, 0.64 * s, 1.1 * s);
  }
}

function order(b, e, t) {
  const f = t / e.life;
  const r = 0.46 + (1 - f) ** 3;
  const y = e.y + 0.21;
  const tint = hue(e.owner);
  b.ring(ripple, e.x, y, e.z, 0x193a47, 1 - f * f, r + 0.07);
  b.ring(ripple, e.x, y, e.z, tint, 1 - f * f, r);
  b.column(e.x, y, e.z, tint, 0.72 * (1 - f), 0.5, 2.4);
  b.stamp(star, e.x, y + 0.06, e.z, white, 1 - f, 1.28);
}

function construction(b, e, time) {
  const { x, z, r, progress } = e;
  const tint = hue(e.owner);
  b.ring(seal, x, 0.18, z, amber, 0.77, r * 1.36, -time * 0.38);
  b.ring(ripple, x, 0.18 + progress * r * 1.7, z, tint, 0.82, r * 1.16, time);
  for (let i = 0; i < 10; i++) {
    const f = fract(time * 0.75 + i * 0.31);
    const a = time * 0.5 + (i * TAU) / 10;
    const px = x + cos(a) * r,
      pz = z + sin(a) * r;
    b.column(px, 0.1, pz, tint, 0.58, 0.06, r * 1.6);
    b.stamp(star, px, 0.14 + r * f * 1.5, pz, white, sin(f * Math.PI), 0.52);
  }
}

function smolder(b, e, time) {
  const { x, z, r } = e;
  const y = e.ship ? e.y + 0.28 : r * 1.35;
  const phase = time + e.id;
  for (let i = 4; i >= 0; i--) {
    const f = fract(phase + i * 0.2);
    const px = x + r * (0.54 * f + 0.12 * cos(i)),
      py = y + f * 1.68 * r;
    const s = r * (0.6 + f * 0.65);
    b.stamp(smoke, px, py, z, 0x5a4959, 0.85 * (1 - f), s, s, f * 0.35);
  }
  b.stamp(fire, x, y, z, white, 0.87, r * 0.55, r * (0.65 + 0.22 * sin(phase * 18)));
}

// A short memory of actual travel, rather than the order, keeps the wake
// attached through turns and lets it die away when a vessel stops.
function wake(b, e, time, trails) {
  let w = trails.get(e);
  if (!w) {
    w = { x: e.x, z: e.z, dx: 0, dz: 0, time };
    trails.set(e, w);
  }
  const dt = time - w.time;
  if (dt > 0) {
    const fade = Math.exp(-7 * dt);
    w.dx = w.dx * fade + ((e.x - w.x) / dt) * (1 - fade);
    w.dz = w.dz * fade + ((e.z - w.z) / dt) * (1 - fade);
    w.x = e.x;
    w.z = e.z;
    w.time = time;
  }
  const speed = Math.hypot(w.dx, w.dz);
  if (speed < 0.25) return;
  const dx = w.dx / speed,
    dz = w.dz / speed;
  const len = Math.min(4.8, speed * 0.59);
  const tint = hue(e.owner);
  for (const side of [-1, 1]) {
    const x = e.x - e.r * (dx * 0.73 + side * dz * 0.52),
      z = e.z - e.r * (dz * 0.73 - side * dx * 0.52);
    const y = e.y - 0.16;
    const strength = Math.min(1, speed * 0.27);
    b.line(streak, x, y, z, tint, 0.62 * strength, dx * len, 0, dz * len, 0.72 * e.r);
    b.line(streak, x, y, z, white, 0.87 * strength, dx * len, 0, dz * len, 0.23 * e.r);
    b.stamp(glow, x, y, z, tint, 0.74 * strength, e.r * 0.92);
  }
}

// The sim tracks centers (y=1 for hits on buildings). Put the visible
// impact on the upper deck or roof and the flash at the firing rail.
function impactLift(y, r) {
  return y > 1 ? 0.5 * r : 1.13 * r;
}
function stage(e) {
  if (e.type === "hit") e.y += impactLift(e.y, e.r);
  if (e.type === "boom" && e.y === 0) e.y = e.r * 0.8;
  if (!e.to) return;
  e.lift = e.type === "heavy" ? 6 : 2;
  e.trail = e.type === "heal" ? 0.74 : 0.45;
  const dx = e.to.x - e.x,
    dz = e.to.z - e.z;
  const offset = Math.min(0.3, (1.26 * e.r) / Math.max(0.01, Math.hypot(dx, dz)));
  e.x += dx * offset;
  e.z += dz * offset;
  e.y += 0.34 * e.r;
  e.impactLift = impactLift(e.to.y, e.to.r ?? 1);
}

const durations = {
  hit: 0.48,
  boom: 1.45,
  build: 0.6,
  complete: 1.05,
  train: 0.86,
  research: 1.25,
  capture: 1.85,
  order: 0.62,
};
const draw = {
  shot: launch,
  heavy: launch,
  heal: launch,
  hit: blast,
  boom: blast,
  build: rise,
  complete: rise,
  train: rise,
  research: rise,
  capture: rise,
  order,
};
export function effects(api) {
  const batch = makeBatch(api.scene, api.camera);
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const trails = new WeakMap();
  const active = [];
  let game = api.game,
    now = game.time,
    wall = 0;
  function sync() {
    if (game !== api.game || api.game.time < now) active.length = 0;
    game = api.game;
    now = game.time;
  }
  function emit(event) {
    sync();
    const { type } = event;
    if (!draw[type]) return;
    const duration = event.duration || 0.28;
    const life = event.heavy ? 0.72 : (durations[type] ?? duration + (type === "heal" ? 0.84 : 0));
    const e = {
      ...event,
      y: event.y ?? 0,
      r: event.r ?? 1,
      duration,
      life,
      start: type === "order" ? wall : now,
      seed: random() * TAU,
      reduced: motion.matches,
    };
    stage(e);
    active.push(e);
  }
  function ambient() {
    for (const e of game.entities) {
      if (!e.visible) {
        trails.delete(e);
        continue;
      }
      if (e.ship) wake(batch, e, now, trails);
      if (e.progress < 1) construction(batch, e, now);
      else if (e.hp < 0.34 * e.max) smolder(batch, e, now);
    }
  }
  function lanterns(light) {
    if (light > 0.78 || api.defs[api.mode]) return;
    const dusk = (0.78 - light) * 1.5;
    for (const lot of api.lanterns) {
      const x = lot.x + sin(lot.turn) * 0.84,
        z = lot.z + cos(lot.turn) * 0.84;
      const power = dusk * (0.95 + 0.05 * cos(wall * 4.2 + x));
      batch.stamp(glow, x, 0.4, z, 0xff9831, 0.85 * power, 2.2);
      batch.stamp(star, x, 0.46, z, 0xffec9c, power, 0.42);
      batch.ring(glow, x, 0.09, z, 0xffad45, 0.62 * power, 2.7);
    }
    landmarks(dusk);
  }
  function landmarks(dusk) {
    for (const e of game.entities) {
      if (!e.visible || e.ship || e.progress < 1) continue;
      const tint = e.kind === "spire" ? jade : amber;
      batch.ring(glow, e.x, 0.12, e.z, tint, 0.67 * dusk, e.r * 5);
      if (e.kind === "citadel" || e.kind === "spire")
        batch.stamp(glow, e.x, e.kind === "citadel" ? 5.9 : 3.4, e.z, jade, 0.55 * dusk, 3.7);
    }
  }
  function update(dt, light) {
    sync();
    wall += dt;
    batch.begin();
    ambient();
    lanterns(light);
    let n = 0;
    for (const e of active) {
      const age = (e.type === "order" ? wall : now) - e.start;
      if (age >= e.life || e.to?.visible === false) continue;
      draw[e.type](batch, e, age);
      active[n++] = e;
    }
    active.length = n;
    batch.end();
  }
  return { emit, update };
}
