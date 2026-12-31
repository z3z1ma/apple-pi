import { foot, crest, east, ridge } from "./garden-ridge.js";
import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { trails, basins, ground, curve, bridge, centres, landing, rampCentres, rampFoot } from "./garden-plan.js";

// The same closed banks cut the lawn, contain the fish, and bound movement.
export const banks = basins.map(({ outline }) => curve(outline, true).getSpacedPoints(88).slice(0, -1));
export function polygon(points) {
  return new T.Shape(points.map((p) => new T.Vector2(p.x, -p.z)));
}

function gatePaths(paths) {
  // Flare the ends of the perimeter loop and main walk at the market gates.
  for (const z of rampCentres) {
    const path = new Path2D();
    path.lineTo(z ? -37 : -35, z);
    path.lineTo(rampFoot - 0.2, z);
    paths.push({ path, width: 3.3, border: [] });
  }
}
// Draw all paths on one mask so junctions can flare without mitres or
// competing layers. Tile fine shell grit independently at walking scale.
const span = east + 1 + 44,
  maskWidth = 3072,
  maskHeight = 2048;
function paths(c, r) {
  c.scale(maskWidth / span, maskHeight / 78);
  c.translate(44, 39);
  c.lineCap = c.lineJoin = "round";
  const paths = [];
  for (const { points, cedar, width, edged } of trails) {
    if (cedar) continue;
    const road = curve(points),
      n = Math.ceil(road.getLength() * 3);
    const path = new Path2D();
    const border = [];
    for (let i = 0; i <= n; i++) {
      const p = road.getPointAt(i / n),
        tangent = road.getTangentAt(i / n);
      path.lineTo(p.x, p.z);
      if (edged) continue;
      for (const s of [-1, 1]) {
        const offset = s * (width * 0.5 + r() * 0.075);
        border.push([p.x + tangent.z * offset, p.z - tangent.x * offset]);
      }
    }
    paths.push({ path, width, border });
  }
  gatePaths(paths);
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
  scatter(c, paths, r);
}
function scatter(c, paths, r) {
  for (const { border } of paths)
    for (const [x, z] of border) {
      c.fillStyle = r() > 0.6 ? "#fff" : "#999";
      c.beginPath();
      c.ellipse(x, z, 0.025 + r() * 0.15, 0.03 + r() * 0.07, r() * Math.PI, 0, 7);
      c.fill();
    }
}
export function earth(g, lawn, grit) {
  function strip(a, b, holes = []) {
    const shape = polygon([
      { x: a, z: -39 },
      { x: b, z: -39 },
      { x: b, z: 39 },
      { x: a, z: 39 },
    ]);
    shape.holes = holes;
    const geo = new T.ShapeGeometry(shape);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (44 + uv.getX(i)) / span, 0.5 + uv.getY(i) / 78);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, ridge(pos.getX(i)));
    geo.computeVertexNormals();
    return geo;
  }
  const geo = T.mergeGeometries([strip(-44, foot, banks.map(polygon)), strip(foot, crest), strip(crest, east + 1)]);
  const alphaMap = paint(maskWidth, maskHeight, (c) => paths(c, g.r));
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
// Both arms terminate on the same butt line. The north-west newel is
// shared: two rails enter adjacent faces, never two posts in one place.
const { half, start, end } = landing;
const inset = 0.09,
  railX = half - inset,
  y = 0,
  junction = -7.35,
  radius = trails[0].width / 2;
const cornerZ = junction + radius - inset;
function section(i, offset) {
  const p = centres[i].clone(),
    t = bridge.getTangentAt(i / (centres.length - 1));
  p.x += offset * t.z;
  p.z -= offset * t.x;
  // Ease off the skew at the landing to keep both end cuts square.
  if (i < 12) {
    const mix = (12 - i) / 4;
    p.x = T.MathUtils.lerp(p.x, -half - (i - 8) * 0.25, mix);
    p.z = T.MathUtils.lerp(p.z, junction + offset, mix);
  }
  if (i > 91) {
    const mix = (i - 91) / 13;
    p.x -= offset * (1 + t.z) * mix;
    p.z += offset * t.x * mix;
  }
  p.y = ground(p.x, p.z) + y;
  return p;
}
function boardsMesh(g, boards) {
  const xyz = [],
    uv = [],
    index = [];
  function row(at, v, first) {
    const n = xyz.length / 3;
    for (const u of [-0.12, 0, 0.2, 0.4, 0.6, 0.8, 1, 1.12]) {
      const p = at(T.MathUtils.clamp(u, 0, 1));
      xyz.push(p.x, u < 0 || u > 1 ? -0.26 : p.y, p.z);
      uv.push(u, v / 28);
    }
    if (!first) for (let j = n; j < n + 7; j++) index.push(j - 8, j, j - 7, j, j + 1, j - 7);
  }
  for (let i = 8; i < centres.length; i++) row((u) => section(i, radius * (2 * u - 1)), i, i === 8);
  for (const s of [-1, 1]) {
    const a = s < 0 ? -end : start,
      b = s < 0 ? -start : end;
    row((u) => new T.Vector3(half * (2 * u - 1), y, a), 0, true);
    row((u) => new T.Vector3(half * (2 * u - 1), y, b), 28, false);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ map: boards, side: T.DoubleSide, flatShading: true }));
  mesh.receiveShadow = mesh.castShadow = true;
  g.group.add(mesh);
}
const wood = 0x9e4528,
  iron = 0x2a3a3a,
  brass = 0xd7a55b;
function newel(g, { x, y, z }) {
  // Mortised collar, brass ferrule and a paper lantern above the handrail.
  g.box(x, y + 0.398, z, 0.158, 0.796, 0.158, wood);
  g.box(x, y + 0.034, z, 0.178, 0.14, 0.178, iron);
  g.box(x, y + 0.115, z, 0.174, 0.022, 0.174, brass);
  g.box(x, y + 0.827, z, 0.198, 0.062, 0.198, iron);
  g.glow(x, y + 0.938, z, 0.128, 0.16, 0.128);
  g.box(x, y + 1.037, z, 0.194, 0.038, 0.194, iron);
  g.facet(x, y + 1.079, z, 0.176, 0.081, 0.176, iron);
  g.facet(x, y + 1.136, z, 0.063, 0.077, 0.063, brass);
  const glow = g.shine(x, z, 1.8, y + 0.035);
  const rise = ground(x + 0.01, z) - ground(x - 0.01, z);
  glow.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.atan2(rise, 0.02)));
  g.block(x, z, 0.174, 0.174, 0, y + 1.1);
}
// Shared cross sections instead of overlapping boxes: a continuous arris
// even looking along the rail at grazing incidence.
function extrusion(g, color, h, w, d) {
  const xyz = [],
    index = [];
  function run(line) {
    line.forEach((p, i) => {
      const dir = (line[i + 1] ?? p).clone().sub(line[i - 1] ?? p);
      dir.y = 0;
      dir.normalize();
      const n = xyz.length / 3;
      for (const [u, v] of [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ])
        xyz.push(p.x + (u * dir.z * w) / 2, p.y + h + (v * d) / 2, p.z - (u * dir.x * w) / 2);
      if (!i) return;
      for (let k = 0; k < 4; k++) {
        const j = n + k,
          l = n + ((k + 1) % 4);
        index.push(j - 4, j, l - 4, j, l, l - 4);
      }
    });
  }
  function finish() {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ color, flatShading: true, side: T.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true;
    g.group.add(mesh);
  }
  return { run, finish };
}
function curvedPosts(g, side, start, end) {
  const line = [];
  for (let i = start; i <= end; i++) {
    const p = section(i, (radius - inset) * side);
    if (i === 8) p.x = -railX;
    const shared = i === 8 && side === 1;
    if (!shared && ((i - start) % 8 === 0 || i === end)) newel(g, p);
    line.push(p);
  }
  return line;
}
function balustrade(g) {
  const rails = [extrusion(g, wood, 0.714, 0.114, 0.094), extrusion(g, iron, 0.357, 0.046, 0.044)];
  function run(line) {
    for (const rail of rails) rail.run(line);
    for (let i = 1; i < line.length; i++) {
      const p = line[i],
        a = line[i - 1],
        mid = a.clone().lerp(p, 0.5),
        dx = p.x - a.x,
        dz = p.z - a.z;
      g.block(mid.x, mid.z, 0.114, Math.hypot(dx, dz), Math.atan2(dx, dz), mid.y + 0.77);
    }
  }
  for (const s of [-1, 1])
    for (const j of [-1, 1]) {
      const line = [2.18, 4.215, -cornerZ].map((v) => new T.Vector3(s * railX, y, j * v));
      line.forEach((p) => newel(g, p));
      run(line);
    }
  for (const side of [-1, 1])
    for (const [start, end] of [
      [8, 40],
      [56, 84],
    ]) {
      run(curvedPosts(g, side, start, end));
    }
  for (const rail of rails) rail.finish();
}
export function causeway(g, boards) {
  boardsMesh(g, boards);
  balustrade(g);
}
