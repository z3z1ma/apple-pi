import * as T from "./graphics.js";

export const oak = 0xc58852,
  honey = 0xf0b775,
  walnut = 0x693c2b,
  brass = 0xe1a751,
  ink = 0x243336,
  paper = 0xffedc5,
  jade = 0x316864,
  vermilion = 0xce5634;

export function canvas(width, height) {
  const sheet = document.createElement("canvas");
  sheet.width = width;
  sheet.height = height;
  const texture = new T.CanvasTexture(sheet);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new T.MeshBasicMaterial({ map: texture });
  return { ctx: sheet.getContext("2d"), texture, material };
}

function leaf() {
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    "position",
    new T.Float32BufferAttribute([0, 0, -0.5, -0.5, 0, 0, 0, 0.26, 0, 0.5, 0, 0, 0, -0.24, 0.5], 3),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3]);
  geo.computeVertexNormals();
  return geo;
}
function finishFor(type, solid) {
  if (type === "leaf") return new T.MeshLambertMaterial({ side: T.DoubleSide });
  if (type === "silk") {
    const { ctx, material } = canvas(64, 256);
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, "#df9044");
    g.addColorStop(0.44, "#ffffff");
    g.addColorStop(0.88, "#ffdb96");
    g.addColorStop(1, "#d87347");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    ctx.fillStyle = "#ae542951";
    for (let y = 0; y < 256; y += 8) ctx.fillRect(0, y, 64, 1.5);
    return material;
  }
  if (type === "shade") {
    const { ctx, material } = canvas(96, 96);
    const g = ctx.createRadialGradient(48, 48, 5, 48, 48, 47);
    g.addColorStop(0, "#2c120c85");
    g.addColorStop(0.52, "#370e0b47");
    g.addColorStop(1, "#431b1800");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 96, 96);
    material.transparent = true;
    material.depthWrite = false;
    return material;
  }
  return solid;
}
// Compose in metres in a furniture-local frame. Only the instance matrices and
// colours survive construction, even for the bindings on the upper galleries.
export function workshop(kit) {
  let seed = 1643;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const solid = new T.MeshLambertMaterial();
  const shapes = {
    leaf: leaf(),
    shade: new T.PlaneGeometry(),
    silk: new T.SphereGeometry(0.5, 20, 14),
    box: new T.BoxGeometry(),
    soft: new T.RoundedBoxGeometry(1, 1, 1, 1, 0.18),
    drum: new T.CylinderGeometry(0.5, 0.5, 1, 20),
    oval: new T.SphereGeometry(0.5, 12, 8),
  };
  const lists = new Map();
  function frame(x = 0, y = 0, z = 0, yaw = 0) {
    const pos = (a, b, c) => ({
      x: x + a * Math.cos(yaw) + c * Math.sin(yaw),
      y: y + b,
      z: z + c * Math.cos(yaw) - a * Math.sin(yaw),
      yaw,
    });
    const point = (...args) => Object.values(pos(...args)).slice(0, 3);
    const child = (a, b, c, turn = 0) => frame(...point(a, b, c), yaw + turn);
    function place(mesh, a, b, c, rx = 0, ry = 0, rz = 0) {
      mesh.position.set(...point(a, b, c));
      mesh.rotation.set(rx, ry, rz);
      mesh.rotateOnWorldAxis(new T.Vector3(0, 1, 0), yaw);
      kit.group.add(mesh);
      return mesh;
    }
    function shape(type, color, a, b, c, w, h, d, rx = 0, ry = 0, rz = 0) {
      const m = new T.Matrix4()
        .makeRotationY(yaw)
        .multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz)));
      m.scale(new T.Vector3(w, h, d)).setPosition(...point(a, b, c));
      if (!lists.has(type)) lists.set(type, []);
      lists.get(type).push([m, color]);
    }
    const box = (...args) => shape("box", ...args),
      drum = (...args) => shape("drum", ...args),
      oval = (...args) => shape("oval", ...args),
      soft = (...args) => shape("soft", ...args);
    function shade(a, b, c, w, d) {
      shape("shade", 0xffffff, a, b, c, w, d, 1, -Math.PI / 2);
    }
    function block(a, c, w, d, height) {
      shade(a, 0.004, c, w * 1.34 + 0.54, d * 1.34 + 0.54);
      const p = pos(a, 0, c);
      kit.block(p.x, p.z, w, d, yaw, height);
    }
    function seat(id, a, b, c, angle = 0, reserved = false) {
      kit.seat(id, ...point(a, b, c), yaw + angle, reserved);
    }
    function action(id, label, kind, a, b, c, w, h, d, options = {}) {
      return kit.action({ id, label, kind, ...pos(a, b, c), w, h, d, ...options });
    }
    return { pos, child, place, shape, box, drum, oval, soft, shade, block, seat, action, random };
  }
  function finish() {
    for (const [type, items] of lists) {
      const mesh = new T.InstancedMesh(shapes[type], finishFor(type, solid), items.length);
      items.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, new T.Color(color));
      });
      mesh.receiveShadow = true;
      mesh.castShadow = type !== "box" && type !== "shade";
      kit.group.add(mesh);
    }
    lists.clear();
  }
  return { frame, finish };
}
