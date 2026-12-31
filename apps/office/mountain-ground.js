import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { altitude, walks, mountainBounds } from "./highland.js";

const { west, east, north, south } = mountainBounds;
const size = 2048;

// The trail is part of the hillside, not a second ribbon suspended over it.
// Project individual stones on the survey; a second, fine grain in the shader
// keeps them tactile at walking distance without a billboard-size texture.
function floorStone(c, r, x, w) {
  const h = 0.216;
  c.fillStyle = ["#b9a78a", "#d5c8ad", "#e2cfac", "#c9b699", "#b5ab99"][Math.floor(r() * 5)];
  c.beginPath();
  c.moveTo(x + 0.08, -h);
  c.lineTo(x + w - 0.06, -h);
  c.lineTo(x + w, -h + 0.06);
  c.lineTo(x + w, h - 0.05);
  c.lineTo(x + w - 0.11, h);
  c.lineTo(x + 0.042, h);
  c.lineTo(x, h - 0.065);
  c.lineTo(x, -h + 0.12);
  c.closePath();
  c.fill();
  c.lineWidth = 0.032;
  c.strokeStyle = "#79594688";
  c.stroke();
  c.fillStyle = "#fff3cdad";
  c.fillRect(x + 0.06, -h + 0.014, w - 0.13, 0.034);
}
function paving(c, r, path) {
  for (let i = 1; i < path.length - 1; i++) {
    const [x, , z] = path[i];
    const [x0, , z0] = path[i - 1],
      [x1, , z1] = path[i + 1];
    c.save();
    c.translate(x, z);
    c.rotate(Math.atan2(x1 - x0, z0 - z1));
    const span = 0.86 + 0.12 * r(),
      seam = (r() - 0.5) * 0.73;
    if (i % 3 === 0) floorStone(c, r, -span, span * 2);
    else {
      floorStone(c, r, -span, span + seam - 0.024);
      floorStone(c, r, seam + 0.024, span - seam - 0.024);
    }
    for (let k = 0; k < 8; k++) {
      c.fillStyle = k % 2 ? "#8d695788" : "#eee2bb99";
      c.fillRect((k % 2 === 0 ? 1 : -1) * (1 + r() * 0.41), r() * 0.42 - 0.21, 0.04 + r() * 0.06, 0.046);
    }
    c.restore();
  }
}
function groundCover(c, r) {
  c.fillStyle = "#7b944e";
  c.fillRect(west, north, 100, 100);
  for (let k = 0; k < 9500; k++) {
    const x = west + 100 * r(),
      z = north + 100 * r(),
      s = r() ** 3 * 1.78 + 0.09;
    c.fillStyle = ["#28464145", "#47674347", "#d1ca682e", "#dfcc7e42", "#1e454428"][k % 5];
    c.beginPath();
    c.ellipse(x, z, s, s * (0.32 + 0.61 * r()), r() * 6, 0, 7);
    c.fill();
  }
}
function survey(c, r) {
  c.scale(size / 100, size / 100);
  c.translate(-west, -north);
  groundCover(c, r);
  const trail = new Path2D();
  for (const route of walks) {
    trail.moveTo(route[0][0], route[0][2]);
    for (const [x, , z] of route) trail.lineTo(x, z);
  }
  c.lineJoin = c.lineCap = "round";
  for (const [w, ink] of [
    [3.08, "#3d453b66"],
    [2.92, "#65703c"],
    [2.76, "#94824e"],
    [2.5, "#c59f72"],
    [2.04, "#8b7861"],
  ]) {
    c.strokeStyle = ink;
    c.lineWidth = w;
    c.stroke(trail);
  }
  for (const route of walks) paving(c, r, route);
}
function relief(x, z) {
  if (z > south) return 0;
  return altitude(x, z);
}
function reliefMesh() {
  const xyz = [],
    color = [],
    uv = [],
    index = [];
  const cliff = new T.Color(0x87919c),
    grass = new T.Color(0xffffff),
    tone = new T.Color();
  function vertex(x, y, z, tint) {
    xyz.push(x, y, z);
    uv.push((x - west) / 100, 1 - (z - north) / 100);
    color.push(tint.r, tint.g, tint.b);
  }
  function slope(x, z) {
    const dx = relief(x + 0.4, z) - relief(x - 0.4, z),
      dz = relief(x, z + 0.4) - relief(x, z - 0.4);
    return T.MathUtils.smoothstep(Math.hypot(dx, dz), 0.4, 1.08);
  }
  function cell(i, row) {
    // NW--SE diagonal is shared with the walker's interpolated height.
    index.push(i, i + row, i + row + 1, i, i + row + 1, i + 1);
  }
  function skin(l, r, back, front) {
    for (let z = back; z <= front; z++)
      for (let x = l; x <= r; x++) {
        const y = relief(x, z) - (z >= south ? 0.002 : 0.01);
        if (z < front && x < r) cell(xyz.length / 3, r - l + 1);
        vertex(x, y, z, tone.copy(grass).lerp(cliff, slope(x, z)));
      }
  }
  function skirt(x, z, dx, dz, n) {
    for (let k = 0; k <= n; k++) {
      const u = x + k * dx,
        v = z + k * dz;
      if (k < n) cell(xyz.length / 3, 2);
      vertex(u, relief(u, v) - 0.01, v, cliff);
      vertex(u, -8, v, cliff);
    }
  }
  skin(west, east, north, south);
  for (let z = south; z <= -31; z++) {
    if (z < -31) cell(xyz.length / 3, 2);
    for (const x of [-1.25, 1.25]) vertex(x, -0.002, z, grass);
  }
  skirt(west, north, 0, 1, south - north);
  skirt(east, south, 0, -1, south - north);
  skirt(east, north, -1, 0, east - west);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
export function mountainside(g) {
  const map = paint(size, size, (c) => survey(c, g.r));
  const surface = new T.MeshLambertMaterial({ map, vertexColors: true, side: T.DoubleSide });
  surface.onBeforeCompile = (shader) => {
    shader.uniforms.grit = { value: g.grit };
    shader.fragmentShader =
      "uniform sampler2D grit;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
 vec3 grain=texture2D(grit,vMapUv*30.).rgb;
 diffuseColor.rgb*=.42+grain*vec3(1.04,1.31,1.8);
 `,
      );
  };
  const mesh = new T.Mesh(reliefMesh(), surface);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  g.group.add(mesh);
}
