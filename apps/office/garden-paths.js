import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { trails, basins, ground, curve, bridge, centres } from "./garden-plan.js";

// The same closed banks cut the lawn, contain the fish, and bound movement.
export const banks = basins.map(({ outline }) => curve(outline, true).getSpacedPoints(88).slice(0, -1));
export function polygon(points) {
  return new T.Shape(points.map((p) => new T.Vector2(p.x, -p.z)));
}

// Draw all paths on one mask so junctions can flare without mitres or
// competing layers. Tile fine shell grit independently at walking scale.
function paths(c, r) {
  c.scale(2048 / 88, 2048 / 78);
  c.translate(44, 39);
  c.lineCap = c.lineJoin = "round";
  const paths = [];
  for (const { points, cedar, width } of trails) {
    if (cedar) continue;
    const road = curve(points),
      n = Math.ceil(road.getLength() * 3);
    const path = new Path2D();
    const border = [];
    for (let i = 0; i <= n; i++) {
      const p = road.getPointAt(i / n),
        tangent = road.getTangentAt(i / n);
      path.lineTo(p.x, p.z);
      for (const s of [-1, 1]) {
        const offset = s * (width * 0.5 + r() * 0.075);
        border.push([p.x + tangent.z * offset, p.z - tangent.x * offset]);
      }
    }
    paths.push({ path, width, border });
  }
  for (const [extra, shade] of [
    [0.36, "#494949"],
    [0.18, "#888"],
    [0, "#fff"],
  ]) {
    c.strokeStyle = shade;
    for (const { path, width } of paths) {
      c.lineWidth = width + extra;
      c.stroke(path);
    }
  }
  for (const { border } of paths)
    for (const [x, z] of border) {
      c.fillStyle = r() > 0.6 ? "#fff" : "#999";
      c.beginPath();
      c.ellipse(x, z, 0.025 + r() * 0.15, 0.03 + r() * 0.07, r() * Math.PI, 0, 7);
      c.fill();
    }
}
export function earth(g, lawn, grit) {
  const shape = polygon([
    { x: -44, z: -39 },
    { x: 44, z: -39 },
    { x: 44, z: 39 },
    { x: -44, z: 39 },
  ]);
  shape.holes = banks.map(polygon);
  const geo = new T.ShapeGeometry(shape);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + uv.getX(i) / 88, 0.5 + uv.getY(i) / 78);
  geo.rotateX(-Math.PI / 2);
  const alphaMap = paint(2048, 2048, (c) => paths(c, g.r));
  for (const material of [
    new T.MeshLambertMaterial({ map: lawn }),
    new T.MeshLambertMaterial({ map: grit, alphaMap, alphaTest: 0.26 }),
  ]) {
    const mesh = new T.Mesh(geo, material);
    mesh.position.y = material.alphaMap ? -0.005 : -0.019;
    mesh.receiveShadow = true;
    g.group.add(mesh);
  }
}
function section(i, offset) {
  const p = centres[i].clone(),
    t = bridge.getTangentAt(i / (centres.length - 1));
  p.x += offset * t.z;
  p.z -= offset * t.x;
  p.y = ground(p.x, p.z) + (i > 99 ? 0.001 : 0.012);
  return p;
}
// Each plank spans one pair of surveyed sections; texture coordinates run
// with the grain around the turn. A continuous fascia closes off the rise.
export function causeway(g, boards) {
  const xyz = [],
    uv = [],
    index = [];
  for (let i = 0; i < centres.length; i++) {
    const n = 8 * i;
    for (const u of [-0.12, 0, 0.2, 0.4, 0.6, 0.8, 1, 1.12]) {
      const p = section(i, trails[0].width * (T.MathUtils.clamp(u, 0, 1) - 0.5));
      xyz.push(p.x, u < 0 || u > 1 ? -0.26 : p.y, p.z);
      uv.push(u, i / 28);
    }
    if (!i) continue;
    for (let j = n; j < n + 7; j++) index.push(j - 8, j, j - 7, j, j + 1, j - 7);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ map: boards, side: T.DoubleSide, flatShading: true }));
  mesh.receiveShadow = mesh.castShadow = true;
  g.group.add(mesh);
  for (const side of [-1, 1]) {
    railing(g, side, 8, 40);
    railing(g, side, 56, 84);
  }
}
function railing(g, side, start, end) {
  const timber = 0x9c3d24,
    black = 0x2f4241;
  let prev;
  for (let i = start; i <= end; i += 2) {
    const p = section(i, 1.12 * side),
      { x, y, z } = p;
    if ((i - start) % 8 === 0 || i === end) {
      g.box(x, y + 0.26, z, 0.139, 1.08, 0.139, timber);
      g.box(x, y + 0.8, z, 0.177, 0.081, 0.177, black);
      g.glow(x, y + 0.89, z, 0.117, 0.13, 0.117);
      g.rock(x, y + 0.986, z, 0.252, 0.119, 0.252, black);
      g.rock(x, y + 1.05, z, 0.073, 0.085, 0.073, 0xf0b852);
      const up = ground(x + 0.01, z) - ground(x - 0.01, z);
      const glow = g.shine(x, z, 1.8, y + 0.035);
      glow.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.atan2(up, 0.02)));
    }
    if (prev) {
      const dx = x - prev.x,
        dz = z - prev.z,
        dy = y - prev.y;
      const len = Math.hypot(dx, dz),
        yaw = Math.atan2(dx, dz);
      const mid = prev.clone().lerp(p, 0.5);
      g.block(mid.x, mid.z, 0.103, len, yaw, mid.y + 0.8);
      for (const h of [0.34, 0.72]) {
        const w = h > 0.5 ? 0.108 : 0.044;
        g.box(
          mid.x,
          mid.y + h,
          mid.z,
          w,
          w,
          Math.hypot(len, dy) + 0.017,
          h > 0.5 ? timber : black,
          yaw,
          -Math.atan2(dy, len),
        );
      }
    }
    prev = p;
  }
}
