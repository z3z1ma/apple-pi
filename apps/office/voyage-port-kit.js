import * as T from "./graphics.js";

export const pi = Math.PI,
  tau = 2 * pi,
  sides = [-1, 1];
export const gold = 0xffb336,
  pearl = 0xfff2ca,
  ink = 0x242d41,
  bronze = 0xa95c33,
  verdigris = 0x13887d;
// Overbright in linear light so the small glazed panels still read at dusk.
export const fire = new T.Color(6.8, 2.65, 0.35);
const cube = new T.BoxGeometry(),
  gem = new T.IcosahedronGeometry(0.5),
  column = new T.CylinderGeometry(0.5, 0.5, 1, 12);
const material = new T.MeshLambertMaterial({ vertexColors: true });
const up = new T.Vector3(0, 1, 0);
export function lathe(profile, steps = 16) {
  return new T.LatheGeometry(
    profile.map(([r, y]) => new T.Vector2(r, y)),
    steps,
  );
}
// Bake rigid parts into one indexed draw per silhouette. Keep separate pivots
// only for things that actually move, like the bell and its yoke.
export function assembly() {
  const vertices = [],
    normals = [],
    colors = [],
    indices = [];
  const pose = new T.Object3D(),
    normal = new T.Matrix3(),
    point = new T.Vector3(),
    tint = new T.Color();
  function add(geo, color) {
    pose.updateMatrix();
    normal.getNormalMatrix(pose.matrix);
    tint.set(color);
    const { position, normal: n } = geo.attributes,
      offset = vertices.length / 3;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(pose.matrix).toArray(vertices, vertices.length);
      point.fromBufferAttribute(n, i).applyNormalMatrix(normal).toArray(normals, normals.length);
      // Paint in the cool ground bounce on the lower edge of each wall.
      const base = (geo === cube || geo === column) && pose.scale.y > 1.24 && position.getY(i) < 0;
      if (base) colors.push(tint.r * 0.52, tint.g * 0.61, tint.b * 0.79);
      else tint.toArray(colors, colors.length);
    }
    if (geo.index) for (const index of geo.index.array) indices.push(offset + index);
    else for (let i = 0; i < position.count; i++) indices.push(offset + i);
  }
  function form(geo) {
    return (x, y, z, w, h, d, c, yaw = 0, pitch = 0, roll = 0) => {
      pose.position.set(x, y, z);
      pose.rotation.set(pitch, yaw, roll, "YXZ");
      pose.scale.set(w, h, d);
      add(geo, c);
    };
  }
  function beam(a, b, w, c) {
    const p = new T.Vector3(...a),
      q = new T.Vector3(...b);
    pose.position.lerpVectors(p, q, 0.5);
    pose.scale.set(w, p.distanceTo(q) + w * 0.28, w);
    pose.quaternion.setFromUnitVectors(up, q.sub(p).normalize());
    add(cube, c);
  }
  function mount(parent, x = 0, y = 0, z = 0) {
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    const mesh = new T.Mesh(geo, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  return { form, box: form(cube), facet: form(gem), round: form(column), beam, mount };
}

// Position a run of detailing on the local +Z face, before revolving it
// around the tower. Also useful for the four elevations of a square building.
export function facade(g, yaw, x = 0, z = 0) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw);
  return (u, y, v, w, h, d, tint, roll = 0) =>
    g.box(x + u * c + v * s, y, z + v * c - u * s, w, h, d, tint, yaw, 0, roll);
}
