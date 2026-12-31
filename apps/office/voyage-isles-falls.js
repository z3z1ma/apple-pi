import * as T from "./graphics.js";
import { paint } from "./garden-art.js";
import { seaY } from "./shore-plan.js";

function rapids(c, r) {
  c.fillStyle = "#71dde4";
  c.fillRect(0, 0, 512, 512);
  for (let j = 0; j < 850; j++) {
    c.fillStyle = ["#4996b88f", "#a6f6fd84", "#e9ffff57", "#ffffffac"][j % 4];
    const x = r() * 512,
      y = r() * 512,
      w = 0.7 + r() ** 4 * 10,
      h = 3 + r() ** 3 * 95;
    for (const offset of [0, -512, 512]) {
      c.beginPath();
      c.ellipse(x, y + offset, w, h, 0, 0, 7);
      c.fill();
    }
  }
}
// Water accelerates over the lip. Use time of flight for the vertical
// texture coordinate so a streak grows longer as it falls, not wider.
function sheets(g, point) {
  const {
    isle: { h },
    random,
    group,
  } = g;
  const map = paint(512, 512, (c) => rapids(c, random));
  const positions = [],
    uv = [],
    colors = [],
    indices = [];
  function fall(x, width, out, sweep, tone) {
    const start = positions.length / 3;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24,
        y = h + 0.19 - (h + 2.4) * t * t;
      const w = width * (0.89 + 0.45 * t * t),
        d = 19.5 + (out - 19.5) * t;
      const light = tone * (0.69 + 0.31 * Math.cos(6 * t));
      for (const side of [-1, 1]) {
        positions.push(...point(x + sweep * t + side * w * 0.5, y, d));
        colors.push(light, light, light);
        uv.push(x * 0.1 + side * w * 0.074, -t * 3.7);
      }
      const j = start + 2 * i;
      if (i > 0) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
    }
  }
  fall(-3.3, 5, 36, 0.8, 0.98);
  fall(1.2, 3.4, 35.5, 1.8, 1.13);
  fall(5.2, 1.27, 34.4, 0.71, 1.2);
  for (let i = 0; i < 19; i++)
    fall(-6 + random() * 12, 0.08 + random() * 0.44, 36.4 + random() * 1.06, random() * 1.68, 0.97 + random() * 0.78);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  const material = new T.MeshBasicMaterial({ map, vertexColors: true, side: T.DoubleSide });
  group.add(new T.Mesh(geo, material));
  return ({ time, night, rain }) => {
    map.offset.y = (time * 1.74) % 1;
    material.color.setScalar(1 - 0.75 * night - 0.19 * rain);
  };
}
// A moving cluster of smaller droplets inside a halo of windblown mist.
// Soft edges merge where particles cross rather than sorting every drop.
function cloud(c, random) {
  const halo = c.createRadialGradient(128, 128, 0, 128, 128, 115);
  halo.addColorStop(0, "#e4ffffbf");
  halo.addColorStop(0.57, "#c3faff66");
  halo.addColorStop(1, "#d9fff900");
  c.fillStyle = halo;
  c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 300; i++) {
    const a = 6.28 * random(),
      d = 116 * Math.sqrt(random()),
      x = 128 + Math.cos(a) * d,
      y = 128 + Math.sin(a) * d;
    c.fillStyle = i % 6 ? "#eeffff57" : "#ffffffed";
    c.beginPath();
    c.ellipse(x, y, 1 + random(), 0.9 + random() * 2, a, 0, 7);
    c.fill();
  }
}
function spray(g, point) {
  const { group, random, isle } = g;
  const map = paint(256, 256, (c) => cloud(c, random));
  const material = new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
  const mist = new T.InstancedMesh(new T.PlaneGeometry(), material, 180);
  mist.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const pose = new T.Object3D();
  group.add(mist);
  const drops = Array.from({ length: mist.count }, (_, i) => ({
    x: random() * 13 - 5.7,
    d: 34 + 2.8 * random(),
    lift: 0.52 + random() ** 3 * 3.94,
    speed: 0.41 + 0.78 * random(),
    phase: random(),
    width: i < 68 ? 1.6 + 3.8 * random() : 0.13 + 0.42 * random(),
  }));
  mist.boundingSphere = new T.Sphere(new T.Vector3(...point(0, 1, 36)), 15);
  return ({ time, eye, night, rain }) => {
    const distance = mist.boundingSphere.center.distanceTo(eye);
    mist.visible = distance < 230;
    if (!mist.visible) return;
    material.opacity = 0.8 * (1 - T.MathUtils.smoothstep(distance, 155, 230));
    material.color.setRGB(1 - 0.74 * night, 1 - 0.68 * night, 1 - 0.53 * night).multiplyScalar(1 - 0.27 * rain);
    pose.rotation.y = Math.atan2(eye.x - mist.boundingSphere.center.x, eye.z - mist.boundingSphere.center.z);
    drops.forEach(({ x, d, lift, speed, phase, width }, i) => {
      const t = (phase + time * speed) % 1,
        u = 4 * t * (1 - t),
        s = width * u;
      const side = x + t * 1.8,
        reach = d + 3.6 * t;
      pose.position.set(isle.x + 0.8 * side + 0.6 * reach, seaY + u * lift - 0.46, isle.z + 0.6 * side - 0.8 * reach);
      pose.scale.set(s, s * 0.89, 1);
      pose.updateMatrix();
      mist.setMatrixAt(i, pose.matrix);
    });
    mist.instanceMatrix.needsUpdate = true;
  };
}
export function cascade(g) {
  const { x, z } = g.isle;
  const point = (u, y, d) => [x + 0.8 * u + 0.6 * d, seaY + y, z + 0.6 * u - 0.8 * d];
  const flow = sheets(g, point),
    boil = spray(g, point);
  return (frame) => {
    flow(frame);
    boil(frame);
  };
}
