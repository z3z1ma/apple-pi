import * as T from "./graphics.js";
import { batch } from "./batch.js";

export const ink = 0x1a2532,
  iron = 0x344653,
  brass = 0xdb9652,
  jade = 0x286868,
  paper = 0xffedcd,
  flame = 0xeb6141;
export function part(parent, x, y, z, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  parent.add(g);
  return g;
}
// Furniture, colliders and interaction volumes share the same local frame.
export function pose(g, x, y, z) {
  const p = new T.Vector3(x, y, z).applyQuaternion(g.quaternion).add(g.position);
  return { x: p.x, y: p.y, z: p.z, yaw: g.rotation.y };
}
export function paint(w, h, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d"), w, h);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return new T.MeshBasicMaterial({ map });
}
export function decal(g, material, x, y, z, w, h) {
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), material);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}
export function model(kit) {
  const root = part(kit.group, 0, 0, 0);
  const lit = new T.MeshLambertMaterial({ vertexColors: true }),
    glow = new T.MeshBasicMaterial({ vertexColors: true });
  function add(g, c, geo, x, y, z, basic = false) {
    const rgb = new Float32Array(3 * geo.attributes.position.count),
      color = new T.Color(c);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
    const mesh = new T.Mesh(geo, basic ? glow : lit);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = !basic;
    g.add(mesh);
    return mesh;
  }
  function box(g, c, x, y, z, w, h, d, r = 0, basic = false) {
    return add(g, c, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), x, y, z, basic);
  }
  function strip(g, c, x, y, z, w, h, d) {
    return box(g, c, x, y, z, w, h, d, 0, true);
  }
  function post(g, c, x, y, z, r, h, b = r) {
    return add(g, c, new T.CylinderGeometry(r, b, h, 12), x, y, z);
  }
  function orb(g, c, x, y, z, r, basic = false) {
    return add(g, c, new T.SphereGeometry(r, 12, 8), x, y, z, basic);
  }
  function path(g, c, points, r) {
    const curve = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    add(g, c, new T.TubeGeometry(curve, points.length * 3, r, 5), 0, 0, 0);
  }
  const shadow = paint(128, 128, (c) => {
    const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "#210f26a3");
    grad.addColorStop(0.48, "#251c305f");
    grad.addColorStop(1, "#52454300");
    c.fillStyle = grad;
    c.fillRect(0, 0, 128, 128);
  });
  shadow.transparent = true;
  shadow.depthWrite = false;
  function shade(g, x, z, w, d) {
    decal(g, shadow, x, 0.005, z, w, d).rotation.x = -Math.PI / 2;
  }
  function finish() {
    batch(root);
  }
  return { kit, root, add, box, strip, post, orb, path, shade, finish };
}
