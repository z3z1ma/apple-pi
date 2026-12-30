import { T } from "./graphics.js";

const tau = Math.PI * 2;
const { sin, cos, floor, max, min } = Math;
const polar = (a, r, y = 0, side = 0) => [r * cos(a) - side * sin(a), y, r * sin(a) + side * cos(a)];
const tint = (c, gain = 1) => new T.Color(c).multiplyScalar(gain);

// Batch by island, so the renderer can still cull whole groves and cliffs.
class Paint {
  points = [];
  colors = [];
  uv = [];
  put(p, color, alpha, uv) {
    this.points.push(...p);
    this.colors.push(color.r, color.g, color.b);
    if (alpha != null) this.colors.push(alpha);
    if (uv) this.uv.push(...uv);
  }
  triangle(a, b, c, u, v = u, w = u) {
    this.put(a, u);
    this.put(b, v);
    this.put(c, w);
  }
  // Ease even the widest canopies away from the playable disk, leaving
  // a little room for the straight chords between the projected vertices.
  clearInside(r) {
    for (let i = 0; i < this.points.length; i += 3) {
      const d = Math.hypot(this.points[i], this.points[i + 2]) / r;
      if (d >= 0.88 || this.points[i + 1] < -0.32) continue;
      const scale = (0.79 + 0.09 / (1 + (0.88 - d) / 0.09)) / d;
      this.points[i] *= scale;
      this.points[i + 2] *= scale;
    }
  }
  mesh(group, material) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(this.points, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(this.colors, (3 * this.colors.length) / this.points.length));
    if (this.uv.length) g.setAttribute("uv", new T.Float32BufferAttribute(this.uv, 2));
    if (!material.isMeshBasicMaterial) g.computeVertexNormals();
    const mesh = new T.Mesh(g, material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
}

function surface(size, span) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const pen = canvas.getContext("2d");
  pen.translate(size / 2, size / 2);
  pen.scale(size / span, size / span);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return { pen, texture };
}

// Broad washes, short strokes and scattered flecks. Paths and contact shade are
// painted into the same map; nothing to fight the ground plane at high zoom.
function meadow(site, paths, rand, pick) {
  const { r } = site;
  const span = r * 2.4;
  const { pen, texture } = surface(Math.ceil(26 * span), span);
  const fleck = (x, z, w, h, angle, color) => {
    pen.fillStyle = color;
    pen.beginPath();
    pen.ellipse(x, z, w, h, angle, 0, tau);
    pen.fill();
  };
  const stain = (x, z, radius, color) => {
    const wash = pen.createRadialGradient(x, z, 0, x, z, radius);
    wash.addColorStop(0, color);
    wash.addColorStop(1, color.slice(0, 7) + "00");
    pen.fillStyle = wash;
    pen.fillRect(x - radius, z - radius, radius * 2, radius * 2);
  };
  pen.fillStyle = site.resource === "aether" ? "#86c45d" : "#c6bb4a";
  pen.fillRect(-span / 2, -span / 2, span, span);
  const washes =
    site.resource === "aether"
      ? ["#e5dc5fa6", "#ffeca774", "#428e5b87", "#3887506a", "#a8dc4a99"]
      : ["#eed165a6", "#ffeca774", "#4b9a4187", "#58904d6a", "#bede5a99"];
  for (let i = 0; i < r * r * 0.9; i++) {
    const [x, , z] = polar(rand() * tau, Math.sqrt(rand()) * r * 1.14);
    stain(x, z, 1.4 + rand() * 3, pick(washes));
  }
  for (let i = 0; i < r * r * 4; i++) {
    const [x, , z] = polar(rand() * tau, Math.sqrt(rand()) * r * 1.14);
    const c = pick(["#f2ee7938", "#4d97432e", "#37865d33", "#fcf7a135"]);
    for (let j = 0; j < 7; j++)
      fleck(x + rand() - 0.5, z + rand() - 0.5, 0.07 + rand() * 0.31, 0.036 + rand() * 0.09, -0.46 + rand() * 0.23, c);
  }
  for (const path of paths) paintPath(path);
  function paintPath(path) {
    const { width } = path;
    const point = (d) => roadPoint({ r }, path, d);
    pen.beginPath();
    pen.moveTo(0, 0);
    for (let d = 0; d < r; d += 0.18) {
      const [x, , z] = point(d);
      pen.lineTo(x, z);
    }
    pen.lineCap = "round";
    for (const [size, color] of [
      [1.6, "#ddbf6a66"],
      [1.2, "#ddb674c0"],
      [0.86, "#eac97e"],
    ]) {
      pen.lineWidth = size * width;
      pen.strokeStyle = color;
      pen.stroke();
    }
    for (let d = 0.8; d < r; d += 0.26) {
      const [x, , z] = point(d),
        [u, , v] = point(d + 0.1);
      pen.save();
      pen.translate(x, z);
      pen.rotate(Math.atan2(v - z, u - x));
      for (let j = 0; j < 8; j++)
        fleck(
          rand() * 0.4,
          (rand() - 0.5) * width * 1.94,
          0.05 + rand() * 0.17,
          0.04 + rand() * 0.12,
          rand(),
          pick(["#f7dd9e65", "#bf934656", "#b4c56870"]),
        );
      for (let j = -1; j <= 1; j++)
        if (rand() < 0.39) {
          const y = (j * 0.29 + rand() * 0.12 - 0.06) * width,
            l = 0.14 + 0.12 * rand(),
            w = width * (0.17 + 0.13 * rand());
          pen.fillStyle = "#99754170";
          pen.beginPath();
          pen.roundRect(0, y, l, w, 0.055);
          pen.fill();
          pen.fillStyle = pick(["#ffe7b0", "#f3d692", "#fce3a5"]);
          pen.beginPath();
          pen.roundRect(-0.025, y - 0.035, l, w, 0.055);
          pen.fill();
        }
      pen.restore();
    }
  }
  for (let i = 0; i < r * r * 22; i++) {
    const [x, , z] = polar(rand() * tau, Math.sqrt(rand()) * r * 1.14);
    fleck(x, z, 0.022 + rand() * 0.066, 0.025, -rand(), pick(["#ffef9880", "#ffeac489", "#2d79455e", "#deeb5677"]));
  }
  return { texture, span, stain };
}

function cascadeTexture() {
  const { pen, texture } = surface(128, 128);
  pen.fillStyle = "#46bfd6";
  pen.fillRect(-64, -64, 128, 128);
  for (let i = 0; i < 83; i++) {
    pen.fillStyle = ["#04748d55", "#8bfffb88", "#e6ffff99", "#89cfff99"][i % 4];
    const x = ((i * 47) % 128) - 64,
      y = ((i * 71) % 128) - 64;
    for (const shift of [0, -128]) pen.fillRect(x, y + shift, 1 + (i % 6), 4 + (i % 43));
  }
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  return texture;
}

function layout(site) {
  let seed = ((site.id + 1) * 16777619) >>> 0;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pick = (values) => values[floor(rand() * values.length)];
  const { r } = site;
  const phase = rand() * tau;
  const fit = (a) =>
    r *
    (1 +
      0.057 * sin(3 * a + phase) +
      0.044 * cos(5 * a - phase) +
      0.027 * sin(9 * a + phase) +
      0.019 * cos(15 * a + phase));
  const count = Math.ceil(r * 6.5);
  const step = tau / count;
  const rim = Array.from({ length: count }, (_, i) => fit(i * step) + 0.34 * (rand() - 0.5));
  const paths = Array.from({ length: r > 12 ? 5 : 3 }, (_, i) => ({
    a: phase + (tau * i) / (r > 12 ? 5 : 3) + rand() * 0.45,
    bend: (rand() - 0.5) * r * 0.18,
    width: 0.68 + rand() * 0.44,
  }));
  return { r, rand, pick, rim, count, step, phase, fit, paths };
}

export function roads(site) {
  return layout(site).paths;
}

export function roadPoint({ r }, { a, bend }, d) {
  return polar(a, d, 0, bend * (sin((d / r) * 6 - 0.6) + 0.55) * min(1, d * 0.55));
}

function island(site, rock, foliage, water) {
  const { r, rand, pick, rim, count, step, phase, fit, paths } = layout(site);
  const group = new T.Group();
  group.position.set(site.x, 0, site.z);
  const cliff = new Paint(),
    grove = new Paint(),
    falls = new Paint(),
    lawn = new Paint();
  const { texture, span, stain } = meadow(site, paths, rand, pick);
  const fallAngles = [site.id === 0 ? 1.04 : phase + 0.87];
  if (r > 10) fallAngles.push(fallAngles[0] + 2.6);
  const near = (a, b) => 2 * r * Math.abs(sin((a - b) * 0.5));
  const verts = rim.map((radius, i) => polar(i * step, radius));
  for (let i = 0; i < count; i++) {
    for (const p of [[0, 0, 0], verts[(i + 1) % count], verts[i]]) {
      lawn.put(p, tint(0xffffff), null, [0.5 + p[0] / span, 0.5 - p[2] / span]);
    }
  }
  lawn.mesh(group, new T.MeshLambertMaterial({ map: texture }));

  const depths = rim.map((_, i) => r * (0.63 + 0.13 * cos(i * step * 4 + phase) + rand() * 0.17));
  // Wind-scoured ledges; warm limestone gives way to dark blue columnar rock.
  function escarpment() {
    let ring = verts,
      colors = rim.map(() => tint("#97c64b"));

    for (const [scale, drop, wobble, base] of [
      [1.012, 0.16, 0.1, "#668b32"],
      [1, 0.32, 0.14, "#7c6937"],
      [1.005, 0.41, 0.16, "#ebcf92"],
      [0.986, 0.79, 0.29, "#ba9966"],
      [0.97, 1, 0.38, "#786655"],
      [0.98, 1.14, 0.41, "#809080"],
      [0.934, -0.34, 0.62, "#4a6a71"],
      [0.78, -0.63, 0.8, "#284760"],
      [0.47, -0.88, 0.72, "#18354f"],
      [0.08, -1, 0.42, "#427891"],
    ]) {
      const next = rim.map((radius, i) =>
        polar(
          i * step,
          radius * scale + wobble * (rand() - 0.46),
          drop < 0 ? depths[i] * drop : -Number(drop) * (0.8 + 0.2 * sin(i * step * 5) + rand() * 0.17),
        ),
      );
      const tones = next.map(() => tint(base, 0.78 + 0.42 * rand()));
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        cliff.triangle(ring[i], ring[j], next[i], colors[i], colors[j], tones[i]);
        cliff.triangle(ring[j], next[j], next[i], colors[j], tones[j], tones[i]);
      }
      ring = next;
      colors = tones;
    }
  }
  // Hand-shaped solids share a vertical profile; each layer has its own silhouette and light.
  function solid(batch, x, y, z, w, h, d, n, layers, lean = 0) {
    const angle = rand() * tau;
    let before, shades;
    for (const [height, size, color] of layers) {
      const edge = [],
        cs = [];
      for (let k = 0; k < n; k++) {
        const a = angle + (tau * k) / n,
          f = size * (0.83 + rand() * 0.31);
        edge.push([
          x + cos(a) * f * w + lean * height,
          y + h * (height + size * (rand() - 0.5) * 0.12),
          z + sin(a) * f * d,
        ]);
        cs.push(tint(color, 0.82 + rand() * 0.34));
      }
      if (!before) {
        before = edge;
        shades = cs;
        continue;
      }
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        if (size) batch.triangle(edge[k], edge[j], before[k], cs[k], cs[j], shades[k]);
        if (before[k][0] !== before[j][0]) batch.triangle(edge[j], before[j], before[k], cs[j], shades[j], shades[k]);
      }
      before = edge;
      shades = cs;
    }
  }
  function crags() {
    for (let i = 0; i < count; i++) {
      const a = i * step,
        w = 0.48 + rand() * 0.94,
        d = 0.56 + rand() * 0.7;
      const [x, , z] = polar(a, rim[i] - 0.76);
      const top = rand() < 0.37 ? -0.39 : -1.16 - rand() * 1.2;
      const h = depths[i] * (0.32 + rand() * 0.54);
      solid(
        cliff,
        x,
        top - h,
        z,
        w,
        h,
        d,
        5,
        [
          [0, 0, "#548397"],
          [0.28, 0.59, "#345372"],
          [0.91, 1, "#58767b"],
          [0.972, 0.91, top > -0.5 ? "#c7a275" : "#72867f"],
          [1, 0, top > -0.5 ? "#efd398" : "#8a9980"],
        ],
        cos(a) * 0.63,
      );
      if (rand() < 0.42) {
        const [u, , v] = polar(a, rim[i] + rand() * 2);
        const s = 0.16 + rand() * 0.32;
        solid(cliff, u, -h - 1.6, v, s, s * 2.8, s, 4, [
          [0, 0, "#77adc2"],
          [0.73, 1, "#35556a"],
          [1, 0, "#82a59e"],
        ]);
      }
    }
  }
  const leaf = site.resource === "aether" ? ["#113747", "#217e60", "#99cd5f"] : ["#164d45", "#46994f", "#abc943"];
  function crown(x, y, z, w, h, palette) {
    solid(
      grove,
      x,
      y,
      z,
      w,
      h,
      w * 0.88,
      6,
      [
        [0, 0, palette[0]],
        [0.34, 0.91, palette[0]],
        [0.64, 1, palette[1]],
        [0.88, 0.68, palette[2]],
        [1, 0, palette[2]],
      ],
      w * 0.19,
    );
    // Broken edges and sun-catching sprays, on the outer faces of each crown.
    for (let j = 0; j < 11; j++) {
      const a = (tau * (j + rand())) / 11;
      const f = 0.3 + 0.67 * rand(),
        u = x + w * (0.12 + cos(a) * f),
        v = z + w * sin(a) * f * 0.88;
      const y0 = y + h * (1.02 - f * f * 0.39);
      const s = w * (0.08 + rand() * 0.19);
      const glint = tint(palette[2], 1 + rand() * 0.36);
      const root = tint(palette[1]);
      grove.triangle([u - s, y0, v], [u + s, y0, v + s], [u + s * 0.24, y0 + s * 0.42, v - s], root, glint, glint);
    }
  }
  function tree(x, z, h, cypress) {
    stain(x, z, 1.2, "#153f39ed");
    solid(
      grove,
      x,
      -0.08,
      z,
      0.09 * h,
      h * 0.78,
      0.08 * h,
      5,
      [
        [0, 1, "#502e26"],
        [0.37, 0.56, "#804731"],
        [1, 0.24, "#91533a"],
      ],
      h * 0.08,
    );
    if (cypress) {
      solid(
        grove,
        x,
        h * 0.08,
        z,
        h * 0.15,
        h * 0.92,
        h * 0.15,
        7,
        [
          [0, 0, "#143445"],
          [0.16, 0.93, "#125347"],
          [0.48, 0.86, "#20724d"],
          [0.81, 0.48, "#4da953"],
          [1, 0, "#9cc951"],
        ],
        0.13,
      );
    } else {
      const palette = rand() < 0.16 ? ["#a04237", "#f37833", "#ffc257"] : leaf;
      crown(x + 0.1, h * 0.5, z, h * 0.4, h * 0.53, palette);
      for (let i = 0; i < 4; i++) {
        const a = (i * tau) / 4 + rand() * 0.72;
        crown(
          x + 0.1 + h * 0.29 * cos(a),
          h * (0.34 + rand() * 0.23),
          z + h * 0.26 * sin(a),
          h * (0.21 + 0.094 * rand()),
          h * 0.36,
          palette,
        );
      }
    }
  }
  function flowers(x, z, size, blossom) {
    const stem = tint("#5b9733"),
      bloom = tint(blossom);
    for (let i = 0; i < 5; i++) {
      const u = x + (rand() - 0.5) * size * 4,
        v = z + (rand() - 0.5) * size * 4,
        h = (0.5 + rand()) * size;
      grove.triangle([u - h * 0.2, 0, v], [u + h * 0.2, 0, v], [u + h * 0.43, h * 1.5, v], stem, stem, tint("#d0e456"));
      grove.triangle(
        [u - h * 0.31, h, v],
        [u + h * 0.4, h * 0.78, v + h * 0.3],
        [u + h * 0.21, h * 1.4, v - h * 0.38],
        bloom,
      );
    }
  }
  function wildflowers() {
    for (let i = 0; i < r * r * 0.85; i++) {
      const a = rand() * tau,
        d = Math.sqrt(rand()) * fit(a) * 0.96;
      if (paths.some((p) => near(a, p.a) < 1.24)) continue;
      const [x, , z] = polar(a, d);
      if (d > r * 0.7 && fallAngles.some((b) => near(a, b) < 1.7)) continue;
      flowers(x, z, 0.08 + rand() * 0.084, pick(["#fff6cc", "#faf275", "#ffab39", "#fa7955", "#fefefe"]));
    }
  }
  // Ribbons of ivy drape the seams between the hanging columns.
  function ivy(a, radius, size) {
    for (let j = -1; j <= 1; j++) {
      const width = size * 0.26;
      const depth = size * (1.8 + (j === 0 ? 2.5 : 0.8));
      const contact = radius + size * 0.63;
      for (let k = 0; k < 7; k++) {
        const y = (-depth * k) / 7,
          side = size * j * 0.48 + sin(a + k) * width * 0.21;
        const w = width * (1 - k * 0.08);
        const l = polar(a, contact, y, side - w),
          v = polar(a, contact, y, side + w);
        const end = polar(a, contact + 0.087, y - depth * 0.29, side + w * 0.3);
        grove.triangle(l, v, end, tint("#82b633"), tint("#48833b"), tint("#19554e"));
      }
    }
  }
  function woodland() {
    for (let i = 0; i < count; i++) {
      const a = i * step;
      if (fallAngles.some((b) => near(a, b) < 1.6)) continue;
      const [x, , z] = polar(a, rim[i] - 0.28);
      const size = 0.18 + 0.65 * rand();
      if (rand() < 0.74) {
        stain(x, z, 1.3, "#205945ea");
        crown(x, -size * 0.33, z, size, size * 1.29, leaf);
        flowers(x, z, size * 0.28, "#fff9c4");
      } else {
        solid(cliff, x, -0.16, z, size, size * 1.24, size * 0.77, 5, [
          [0, 1, "#635646"],
          [0.67, 0.77, "#aea58a"],
          [1, 0, "#e2d3aa"],
        ]);
      }
      if (rand() < 0.5) {
        const [u, , v] = polar(a, rim[i] + 0.13);
        ivy(a, rim[i], size);
        solid(grove, u, -size * 3, v, size, size * 3.15, size * 0.8, 5, [
          [0, 0, "#1b5e56"],
          [0.81, 0.83, "#397e44"],
          [0.96, 1, "#72a347"],
          [1, 0, "#abcd41"],
        ]);
      }
      if (paths.some((p) => near(a, p.a) < 1.51)) continue;
      const distance = rim[i] - 0.37 - rand() * 1.35;
      if (distance < 0.828 * r || rand() > 0.83) continue;
      const [u, , v] = polar(a, distance);
      const h = min(3.15, (1.39 + rand() * 2.1) * (sin(4 * a + phase) * 0.28 + 1));
      tree(u, v, h, cos(3 * a - phase) + rand() > 0.84);
    }
  }
  function cascade(angle) {
    const radius = fit(angle);
    const width = min(r * 0.16, 1.77);
    const inner = max(r * 0.85, radius - 1.85);
    const [x, , z] = polar(angle, inner);
    stain(x, z, width * 1.5, "#087164");
    // A shaded spring, tucked just under the brighter, moving surface.
    for (let i = 0; i < 16; i++) {
      const lip = (n) => {
        const a = (tau * n) / 16,
          w = width * (0.96 + 0.11 * sin(5 * a));
        return polar(angle, inner + 0.17 + w * 0.45 * cos(a), 0.023, w * 0.57 * sin(a));
      };
      const pool = [x, 0.024, z];
      const cool = tint("#0e848e"),
        pale = tint("#5dddc1");
      grove.triangle(pool, lip(i + 1), lip(i), cool, pale, pale);
    }
    for (const side of [-1, 1]) {
      const [u, , v] = polar(angle, radius - 0.72, 0, 0.69 * width * side);
      solid(cliff, u, -0.28, v, 0.77, 0.76, 0.68, 6, [
        [0, 1, "#635646"],
        [0.72, 0.87, "#a49474"],
        [1, 0, "#e2d3aa"],
      ]);
      crown(u, 0.04, v, 0.58, 0.69, leaf);
    }
    function stream(offset, w, reach, length) {
      let previous;
      for (let i = -3; i <= 20; i++) {
        const t = max(i / 20, 0);
        const dist = i < 0 ? T.MathUtils.lerp(inner - 0.18, radius + 0.52, (i + 3) / 3) : radius + 0.52 + reach * t;
        const y = 0.046 - length * t * t;
        const edge = [-1, 1].map((sign) => {
          const side = (offset + sign * w * (1 - 0.42 * t + 0.05 * sin(t * 15))) * (i === -3 ? 0.07 : 1);
          return [
            polar(angle, dist, y, side),
            tint(i < 0 ? "#a2e8eb" : "#dfffff"),
            min(1, (1 - t) * 2.1, (i + 3) * 0.59),
            [sign * 0.37, -(i * 0.042 - y * 0.32)],
          ];
        });
        if (previous)
          for (const corner of [edge[0], previous[0], edge[1], edge[1], previous[0], previous[1]]) falls.put(...corner);
        previous = edge;
      }
    }
    stream(0, width * 0.49, 2.28, 15);
    stream(-width * 0.51, width * 0.073, 2.94, 12);
    stream(width * 0.49, width * 0.12, 2.68, 13);
    for (let i = 0; i < 24; i++) {
      const [u, , v] = polar(angle, radius + rand() * 0.81, 0, (rand() - 0.5) * width);
      const s = 0.07 + rand() * 0.15;
      solid(grove, u, 0, v, s, s * rand(), s, 4, [
        [0, 1, "#88faff"],
        [1, 0, "#ffffff"],
      ]);
    }
  }
  escarpment();
  crags();
  woodland();
  for (const angle of fallAngles) cascade(angle);
  grove.clearInside(r);
  cliff.clearInside(r);
  wildflowers();
  cliff.mesh(group, rock);
  grove.mesh(group, foliage).castShadow = true;
  falls.mesh(group, water);
  return group;
}

export function terrain(islands) {
  const group = new T.Group();
  const rock = new T.MeshLambertMaterial({ vertexColors: true });
  const foliage = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const water = new T.MeshBasicMaterial({
    map: cascadeTexture(),
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  });
  water.forceSinglePass = true;
  for (const site of islands) group.add(island(site, rock, foliage, water));
  group.userData.animate = (t) => {
    water.map.offset.y = t * 1.43;
  };
  return group;
}
