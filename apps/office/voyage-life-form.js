import * as T from "./graphics.js";

// Stations run from tail to rostrum. The blade of a fin is the same
// construction turned on its side: sweep an ellipse out to the tip.
function sculpture() {
  const positions = [],
    colors = [],
    indices = [],
    paint = new T.Color();
  function loft(rows, count, section, ink) {
    for (const [i, row] of rows.entries()) {
      const start = positions.length / 3;
      for (let j = 0; j < count; j++) {
        const a = (j * Math.PI * 2) / count,
          u = Math.cos(a),
          v = Math.sin(a);
        positions.push(...section(row, u, v));
        paint.set(ink(row, u, v, j)).toArray(colors, colors.length);
        if (!i) continue;
        const k = start + j,
          l = start + ((j + 1) % count);
        indices.push(k - count, l - count, l, l, k, k - count);
      }
    }
  }
  function body(rows, ink) {
    loft(rows, 24, ([z, y, w, h], u, v) => [u * w, y + v * h, z], ink);
  }
  function fin(rows, s, ink) {
    loft(rows, 10, ([x, y, z, h, d], u, v) => [s * x, y + u * h, z + s * v * d], ink);
  }
  function dorsal(rows, ink) {
    loft(
      rows,
      10,
      ([y, z, d, w], u, v) => [w * v, y, z + u * d],
      () => ink,
    );
  }
  function spot(x, y, z, r, ink) {
    const rows = [-1, -0.65, 0, 0.65, 1].map((t) => [z + t * r, Math.sqrt(1 - t * t) * r]);
    loft(
      rows,
      8,
      ([a, w], u, v) => [x + u * w, y + v * w, a],
      () => ink,
    );
  }
  function finish() {
    const g = new T.BufferGeometry();
    g.setIndex(indices);
    g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }
  return { body, fin, dorsal, spot, finish };
}
const ink = 0x17213a,
  blue = 0x274368,
  slate = 0x465a76,
  pearl = 0xfdf7e4,
  silver = 0xadc8d4;
function baleen([z], u, v, j) {
  if (v < -0.27 && z > -0.5) return j % 2 ? 0xb6cfda : pearl;
  if (v < -0.62) return silver;
  if (v < -0.21) return ink;
  if (v < 0.24) return blue;
  return v > 0.94 ? 0x394d69 : 0x263a5a;
}
function humpback({ body, fin, dorsal, spot }) {
  body(
    [
      [-6, -0.18, 0, 0],
      [-5.6, -0.14, 0.34, 0.22],
      [-4.8, -0.14, 0.36, 0.42],
      [-3.6, -0.1, 0.45, 0.67],
      [-2.1, 0.07, 0.84, 0.89],
      [-1.2, 0.06, 1.08, 1.08],
      [-0.2, 0, 1.31, 1.3],
      [1.35, -0.04, 1.52, 1.46],
      [2.65, -0.06, 1.55, 1.49],
      [3.55, -0.11, 1.52, 1.43],
      [4.44, -0.17, 1.33, 1.19],
      [5.65, -0.2, 0.91, 0.8],
      [6.45, -0.18, 0.49, 0.46],
      [6.72, -0.15, 0, 0],
    ],
    baleen,
  );
  dorsal(
    [
      [0.55, -2.19, 1.37, 0.36],
      [1, -2.39, 0.77, 0.22],
      [1.38, -2.66, 0.31, 0.13],
      [1.62, -3.05, 0, 0],
    ],
    blue,
  );
  for (const s of [-1, 1]) {
    // White flashes under the scalloped, notched flukes.
    fin(
      [
        [0, -0.16, -5.62, 0.19, 0.36],
        [0.46, -0.12, -5.93, 0.2, 0.83],
        [0.9, -0.06, -5.96, 0.2, 0.76],
        [1.5, 0.07, -6.07, 0.17, 0.86],
        [1.98, 0.2, -6.18, 0.15, 0.72],
        [2.43, 0.25, -6.37, 0.11, 0.64],
        [2.85, 0.23, -6.58, 0.07, 0.4],
        [3.36, 0.11, -7.13, 0, 0],
      ],
      s,
      ([x], u, v) => (u < -0.22 && Math.abs(v) < 0.91 && x > 0.5 ? pearl : blue),
    );
    fin(
      [
        [1, -0.36, 1.57, 0.32, 0.85],
        [1.73, -0.53, 1.13, 0.24, 0.69],
        [2.8, -0.85, 0.4, 0.2, 0.71],
        [3.6, -1.03, -0.11, 0.16, 0.6],
        [4.25, -1.12, -0.69, 0.13, 0.38],
        [4.73, -1.18, -1.48, 0, 0],
      ],
      s,
      ([x], u) => (x > 2 || u < 0 ? pearl : slate),
    );
    spot(1.51 * s, -0.13, 3.42, 0.125, 0x090c18);
    spot(1.617 * s, -0.095, 3.43, 0.023, pearl);
    for (const [x, y, z, r] of [
      [1.05, 0.76, 3.94, 0.11],
      [0.98, 0.57, 4.73, 0.11],
      [0.78, 0.36, 5.29, 0.09],
      [0.54, 0.24, 5.98, 0.1],
      [0.22, 0.22, 6.38, 0.076],
    ])
      spot(x * s, y, z, r, slate);
    spot(0.135 * s, 1.374, 2.39, 0.112, ink);
  }
}
function countershade([z], u, v) {
  if (v < -0.3) return pearl;
  if (v < 0.08) return z > 3.3 ? blue : silver;
  if (v < 0.38) return 0x6e9ead;
  return v > 0.79 ? 0x44678a : blue;
}
function dolphin({ body, fin, dorsal, spot }) {
  body(
    [
      [-6, -0.23, 0, 0],
      [-5.08, -0.12, 0.32, 0.36],
      [-4.04, 0.04, 0.43, 0.58],
      [-2.8, 0.19, 0.68, 0.77],
      [-1.15, 0.23, 0.9, 0.98],
      [0.72, 0.19, 1.12, 1.22],
      [2.18, 0.07, 1.18, 1.25],
      [3.55, 0.01, 1.02, 1.1],
      [4.62, 0, 0.87, 0.94],
      [5.22, -0.06, 0.64, 0.64],
      [5.46, -0.27, 0.44, 0.31],
      [6.54, -0.24, 0.32, 0.23],
      [6.8, -0.21, 0, 0],
    ],
    countershade,
  );
  dorsal(
    [
      [0.75, -0.86, 1.66, 0.33],
      [1.45, -1.14, 0.96, 0.23],
      [2.06, -1.26, 0.56, 0.16],
      [2.52, -1.68, 0.3, 0.1],
      [2.83, -2.42, 0, 0],
    ],
    blue,
  );
  for (const s of [-1, 1]) {
    fin(
      [
        [0, -0.17, -5.7, 0.14, 0.41],
        [0.61, -0.15, -5.97, 0.18, 0.76],
        [1.32, -0.06, -6.19, 0.14, 0.62],
        [1.88, 0.05, -6.52, 0.09, 0.43],
        [2.47, -0.05, -7.16, 0, 0],
      ],
      s,
      (_, u) => (u < 0 ? silver : blue),
    );
    fin(
      [
        [0.75, -0.21, 2.03, 0.24, 0.73],
        [1.47, -0.61, 1.47, 0.22, 0.59],
        [2.02, -0.89, 0.97, 0.15, 0.46],
        [2.58, -1.15, -0.09, 0, 0],
      ],
      s,
      () => blue,
    );
    spot(1.006 * s, 0.055, 3.67, 0.18, 0x090c18);
    spot(1.145 * s, 0.124, 3.71, 0.044, pearl);
  }
}
function wetSkin() {
  const material = new T.MeshPhongMaterial({ vertexColors: true, specular: 0x8598a9, shininess: 38 });
  // Continuous bend along the peduncle; the shoulder and head stay rigid.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float stroke;\n${shader.vertexShader}`
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
     float d=max(0.,-position.z-1.);
     float bend=d*stroke/6.;
     float s=sin(bend), c=cos(bend);
     objectNormal.yz=mat2(c,s,-s,c)*objectNormal.yz;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
     transformed.yz+=vec2(.5*bend*d+(c-1.)*position.y,bend*bend*d/6.+s*position.y);`,
      );
  };
  return material;
}
export function pod(group, isWhale, count) {
  const art = sculpture();
  if (isWhale) humpback(art);
  else dolphin(art);
  const geo = art.finish(),
    stroke = new T.InstancedBufferAttribute(new Float32Array(count), 1);
  geo.setAttribute("stroke", stroke);
  const mesh = new T.InstancedMesh(geo, wetSkin(), count),
    pose = new T.Object3D();
  mesh.name = isWhale ? "Humpbacks" : "Bow riders";
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  group.add(mesh);
  function place(x, y, z, yaw, pitch, roll, scale, bend) {
    pose.position.set(x, y, z);
    pose.rotation.set(-pitch, yaw, roll, "YXZ");
    pose.scale.setScalar(scale);
    pose.updateMatrix();
    stroke.setX(mesh.count, bend);
    mesh.setMatrixAt(mesh.count++, pose.matrix);
  }
  function begin() {
    mesh.count = 0;
  }
  function finish() {
    mesh.visible = mesh.count > 0;
    mesh.instanceMatrix.needsUpdate = stroke.needsUpdate = true;
  }
  return { place, begin, finish };
}
