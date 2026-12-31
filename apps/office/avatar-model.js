import * as T from "./graphics.js";

// A pen for surfaces of revolution and curved, tapering locks. One indexed
// mesh per moving joint, including the little details on clothing and hair.
const tau = Math.PI * 2;
const { sin, cos } = Math;
export function tint(hex, factor) {
  return new T.Color(hex).multiplyScalar(factor);
}
export class Model {
  constructor(fine = false) {
    this.fine = fine;
  }
  vertices = [];
  colors = [];
  uv = [];
  indices = [];
  seams = [];
  surface(n, m, point) {
    for (let j = 0; j <= m; j++) {
      this.seams.push([this.vertices.length / 3, this.vertices.length / 3 + n]);
      for (let i = 0; i <= n; i++) {
        const [x, y, z, color, u = 0, v = 0] = point((i / n - 0.5) * tau, j / m, j);
        const index = this.vertices.length / 3;
        this.vertices.push(x, y, z);
        this.colors.push(...new T.Color(color).toArray());
        this.uv.push(u, v);
        if (i && j) {
          const a = index - n - 2;
          this.indices.push(a, index - 1, index, a, index, a + 1);
        }
      }
    }
  }
  // Sections from bottom to top: y, width and depth radii, optional z and tint.
  loft(color, rows, x = 0, n = 12, fabric) {
    this.surface(n, rows.length - 1, (a, t, j) => {
      const [y, w, d, z = 0, f = 1] = rows[j];
      const point = [x + w * sin(a), y, z - d * cos(a), tint(fabric ? "#ffffff" : color, f)];
      if (fabric) point.push(...fabric(a, y));
      return point;
    });
  }
  ball(color, x, y, z, w, h, d, n = 10) {
    this.surface(n, Math.ceil(n * 0.65), (a, t) => {
      const r = sin(Math.PI * t);
      return [x + w * sin(a) * r, y - h * cos(t * Math.PI), z - d * cos(a) * r, color];
    });
  }
  // Circular or flattened cross-section, framed relative to a fixed axis.
  stroke(color, points, width, depth = width, axis = [0, 0, 1], n = 6) {
    const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    const guide = new T.Vector3(...axis);
    const steps = points.length * (this.fine ? 4 : 2);
    let center, side, normal;
    this.surface(n, steps, (a, t) => {
      if (a === -Math.PI) {
        center = curve.getPoint(t);
        const along = curve.getTangent(t);
        side = new T.Vector3().crossVectors(along, guide).normalize();
        normal = new T.Vector3().crossVectors(side, along);
      }
      const taper = typeof width === "function" ? width(t) : width;
      const radius = typeof depth === "function" ? depth(t) : depth;
      const p = center
        .clone()
        .addScaledVector(side, sin(a) * taper)
        .addScaledVector(normal, -cos(a) * radius);
      return [p.x, p.y, p.z, color];
    });
  }
  mesh(parent, map) {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(this.vertices, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(this.colors, 3));
    if (map) geo.setAttribute("uv", new T.Float32BufferAttribute(this.uv, 2));
    geo.setIndex(this.indices);
    geo.computeVertexNormals();
    const normals = geo.attributes.normal;
    const a = new T.Vector3(),
      b = new T.Vector3();
    for (const [first, last] of this.seams) {
      a.fromBufferAttribute(normals, first).add(b.fromBufferAttribute(normals, last)).normalize();
      normals.setXYZ(first, a.x, a.y, a.z);
      normals.setXYZ(last, a.x, a.y, a.z);
    }
    const mesh = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true, map: map ?? null }));
    parent.add(mesh);
    mesh.castShadow = true;
    return mesh;
  }
}
