import * as T from "./graphics.js";
import { batch } from "./batch.js";

export const ink = 0x302f37,
  dark = 0x633b30,
  wood = 0xab6641,
  oak = 0xd09965,
  brass = 0xe5ae60,
  jade = 0x336565,
  linen = 0xf2e0bb,
  red = 0xc24e2e;
const up = new T.Vector3(0, 1, 0);
export function part(g, x = 0, y = 0, z = 0, yaw = 0) {
  const p = new T.Group();
  g.add(p);
  p.position.set(x, y, z);
  p.rotation.y = yaw;
  return p;
}
export function craft(kit) {
  let seed = 1851;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const root = part(kit.group),
    solid = new T.MeshLambertMaterial({ vertexColors: true });
  const glass = new T.MeshPhongMaterial({
    color: 0x9bc9c0,
    specular: 0xffeace,
    shininess: 45,
    transparent: true,
    opacity: 0.19,
    depthWrite: false,
    side: T.DoubleSide,
  });
  glass.forceSinglePass = true;
  const glow = new T.MeshBasicMaterial({ color: 0xffedb3 });
  const stamp = document.createElement("canvas");
  stamp.width = 64;
  stamp.height = 64;
  const ctx = stamp.getContext("2d"),
    shade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  shade.addColorStop(0, "#ffffff");
  shade.addColorStop(0.5, "#ffffff90");
  shade.addColorStop(1, "#ffffff00");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 64, 64);
  const occlusion = new T.MeshBasicMaterial({
    color: 0x1d1119,
    transparent: true,
    opacity: 0.49,
    map: new T.CanvasTexture(stamp),
    depthWrite: false,
  });
  function shadow(g, x, y, z, w, d) {
    const geo = new T.PlaneGeometry(w, d);
    const plane = shape(g, occlusion, x, y + 0.001, z, geo);
    plane.rotation.x = -Math.PI / 2;
    plane.renderOrder = -1;
  }
  function shape(g, c, x, y, z, geo) {
    const m = new T.Mesh(geo, c.isMaterial ? c : solid);
    if (m.material === solid) {
      const n = geo.attributes.position.count,
        color = new T.Color(c),
        rgb = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) color.toArray(rgb, i * 3);
      geo.setAttribute("color", new T.BufferAttribute(rgb, 3));
      m.castShadow = m.receiveShadow = true;
    }
    m.position.set(x, y, z);
    g.add(m);
    return m;
  }
  function box(g, c, x, y, z, w, h, d, r) {
    return shape(g, c, x, y, z, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d));
  }
  function drum(g, c, x, y, z, r, h, b = r, n = 16) {
    return shape(g, c, x, y, z, new T.CylinderGeometry(r, b, h, n));
  }
  function ball(g, c, x, y, z, w, h, d) {
    const m = shape(g, c, x, y, z, new T.SphereGeometry(1, 10, 6));
    m.scale.set(w, h, d);
    return m;
  }
  function rod(g, c, a, b, r) {
    const v = new T.Vector3(...b).sub(new T.Vector3(...a));
    const m = drum(g, c, ...a, r, v.length(), r, 6);
    m.position.addScaledVector(v, 0.5);
    m.quaternion.setFromUnitVectors(up, v.normalize());
    return m;
  }
  // Rounded in plan rather than beveling every edge: thick laminated slabs,
  // acoustic clouds and brass inlays can all share the same silhouette.
  function slab(g, c, x, y, z, w, h, d, r) {
    const path = new T.Shape(),
      a = w / 2 - r,
      b = d / 2 - r;
    path.moveTo(-a, -d / 2);
    path.lineTo(a, -d / 2);
    path.absarc(a, -b, r, -Math.PI / 2, 0, false);
    path.lineTo(w / 2, b);
    path.absarc(a, b, r, 0, Math.PI / 2, false);
    path.lineTo(-a, d / 2);
    path.absarc(-a, b, r, Math.PI / 2, Math.PI, false);
    path.lineTo(-w / 2, -b);
    path.absarc(-a, -b, r, Math.PI, 1.5 * Math.PI, false);
    const geo = new T.ExtrudeGeometry(path, { depth: h, bevelEnabled: false, curveSegments: 4 });
    geo.rotateX(-Math.PI / 2);
    return shape(g, c, x, y - h / 2, z, geo);
  }
  return { ...kit, root, shadow, random, shape, glass, glow, box, drum, ball, rod, slab, finish: () => batch(root) };
}

export function planter(k, g, x, y, z, scale = 1) {
  const { drum, rod, random, shape } = k,
    p = part(g, x, y, z);
  p.scale.setScalar(scale);
  k.shadow(p, 0, 0, 0, 1.03, 1.03);
  drum(p, ink, 0, 0.024, 0, 0.23, 0.048);
  drum(p, linen, 0, 0.258, 0, 0.34, 0.44, 0.234, 24);
  drum(p, wood, 0, 0.427, 0, 0.334, 0.024, 0.329, 24);
  drum(p, dark, 0, 0.478, 0, 0.314, 0.016);
  for (let i = 0; i < 29; i++) {
    const a = i * 2.4,
      h = 0.48 + random() * 1.1,
      r = 0.08 + random() * 0.17;
    const stem = [Math.sin(a) * r, h, Math.cos(a) * r];
    rod(p, 0x425431, [0, 0.47, 0], stem, 0.009);
    const blade = new T.BufferGeometry();
    const w = 0.056 + random() * 0.072;
    blade.setAttribute(
      "position",
      new T.Float32BufferAttribute(
        [0, 0, 0, -w, 0.18, 0.18, 0, 0.23, 0.19, w, 0.18, 0.18, 0, 0.34, 0.39, 0, 0.27, 0.57],
        3,
      ),
    );
    const face = [0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3, 1, 5, 4, 3, 4, 5];
    blade.setIndex([...face, ...face.toReversed()]);
    // Two faces need distinct normals.
    const geo = blade.toNonIndexed();
    geo.computeVertexNormals();
    const leaf = shape(p, [0x426748, 0x748c4b, 0x89a25f, 0x326854][i % 4], ...stem, geo);
    leaf.rotation.set((1.05 - h) * 0.84, a, random() * 0.34, "YXZ");
  }
}
export function cup(k, g, x, y, z, c) {
  const { drum } = k;
  k.shadow(g, x, y, z, 0.334, 0.334);
  drum(g, dark, x, y + 0.005, z, 0.092, 0.01, 0.09);
  drum(g, c, x, y + 0.065, z, 0.061, 0.11, 0.042);
  drum(g, brass, x, y + 0.116, z, 0.062, 0.01);
  drum(g, 0x686941, x, y + 0.121, z, 0.055, 0.002);
}
