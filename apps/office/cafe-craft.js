import * as T from "./graphics.js";
import { batch } from "./batch.js";

export const ink = 0x24353a,
  jade = 0x226360,
  leaf = 0x609759,
  oak = 0xd28a4c,
  honey = 0xe9b16f,
  walnut = 0x7f462e,
  brass = 0xf6b558,
  paper = 0xffedce,
  red = 0xe55532;
const up = new T.Vector3(0, 1, 0);
export function part(parent, x = 0, y = 0, z = 0, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  parent.add(g);
  return g;
}
function shade() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d"),
    gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, "rgba(54,21,41,0.78)");
  gradient.addColorStop(0.59, "rgba(49,22,40,0.48)");
  gradient.addColorStop(1, "rgba(49,22,40,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
}
export function workshop(kit) {
  const room = part(kit.group),
    animated = [],
    timers = [];
  const paint = new T.MeshLambertMaterial({ vertexColors: true });
  const shadow = shade(),
    glow = new T.MeshBasicMaterial({ color: 0xffe3a5 });
  let seed = 721;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function mesh(parent, color, geom, x, y, z) {
    const m = new T.Mesh(geom, color === glow ? glow : paint);
    m.position.set(x, y, z);
    if (color !== glow) {
      const rgb = new T.Color(color),
        pos = geom.attributes.position,
        colors = new Float32Array(pos.count * 3);
      // Warm light from above, violet bounce along the lower contour.
      geom.computeBoundingBox();
      const { min, max } = geom.boundingBox;
      for (let i = 0; i < pos.count; i++) {
        const height = (pos.getY(i) - min.y) / Math.max(0.001, max.y - min.y);
        colors[i * 3] = rgb.r * (0.62 + 0.51 * height);
        colors[i * 3 + 1] = rgb.g * (0.58 + 0.52 * height);
        colors[i * 3 + 2] = rgb.b * (0.78 + 0.26 * height);
      }
      geom.setAttribute("color", new T.BufferAttribute(colors, 3));
      // Only furniture-scale pieces need a silhouette in the campus sun map.
      // Small contours already have the painted gradient and contact shadow.
      m.castShadow = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) > 0.45 && geom.type !== "SphereGeometry";
      m.receiveShadow = true;
    }
    parent.add(m);
    return m;
  }
  function box(g, c, x, y, z, w, h, d, r) {
    return mesh(g, c, r ? new T.RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), x, y, z);
  }
  function round(g, c, x, y, z, top, h, bottom = top, n = 16) {
    return mesh(g, c, new T.CylinderGeometry(top, bottom, h, n), x, y, z);
  }
  function oval(g, c, x, y, z, w, h, d, n = 8) {
    const m = mesh(g, c, new T.SphereGeometry(1, n, Math.ceil(n * 0.6)), x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  function hoop(g, c, x, y, z, r, tube) {
    return mesh(g, c, new T.TorusGeometry(r, tube, 5, 18), x, y, z);
  }
  function rod(g, c, a, b, r) {
    const axis = new T.Vector3(...b).sub(new T.Vector3(...a));
    const m = round(g, c, ...a, r, axis.length(), r, 6);
    m.position.addScaledVector(axis, 0.5);
    m.quaternion.setFromUnitVectors(up, axis.normalize());
    return m;
  }
  function occlusion(g, x, y, z, w, d) {
    const m = new T.Mesh(new T.PlaneGeometry(w, d), shadow);
    m.position.set(x, y + 0.003, z);
    m.rotation.x = -Math.PI / 2;
    g.add(m);
  }
  function mobile(...coords) {
    const g = part(kit.group, ...coords);
    animated.push(g);
    return g;
  }
  function prune(parent) {
    for (let i = parent.children.length - 1; i >= 0; i--) {
      const child = parent.children[i];
      if (!child.isGroup) continue;
      prune(child);
      if (!child.children.length) parent.remove(child);
    }
  }
  function finish() {
    for (const g of [room, ...animated]) {
      if (g !== room)
        g.traverse((child) => {
          child.castShadow = false;
        });
      batch(g);
      prune(g);
    }
    return (frame) => {
      for (const tick of timers) tick(frame);
    };
  }
  function take(id, title, body) {
    kit.carry({ ref: `cafe:${id}`, kind: "treat", local: true, title, subtitle: "Koharu · Café", body, agents: [] });
  }
  return { kit, room, random, box, round, oval, hoop, rod, occlusion, glow, mobile, timers, take, finish };
}
