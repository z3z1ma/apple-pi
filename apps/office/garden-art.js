import { nearDeck } from "./garden-plan.js";
import * as T from "./graphics.js";

export function paint(w, h, draw, repeat = 1) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"));
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  return tex;
}

function oval(c, x, y, w, h, a) {
  c.beginPath();
  c.ellipse(x, y, w, h, a, 0, 7);
  c.fill();
}

// Paint layered tufts from the shaded undergrowth up into the sun.
function spray(c, r, flower) {
  const colors = flower
    ? ["#bc677b", "#e6949b", "#ffaeb8", "#ffccd0", "#ffe0de", "#fff7eb"]
    : ["#194842", "#2c684b", "#568647", "#82ac50", "#b6cc64", "#e2e98a"];
  for (let i = 0; i < 77; i++) {
    const y = 215 - i * 2.24 + r() * 11,
      x = 128 + (r() - 0.5) * 196 * Math.sqrt(1 - ((y - 128) / 106) ** 2);
    const level = Math.max(0, Math.floor((220 - y) / 48 + r() * 1.1));
    for (let j = 0; j < 33; j++) {
      const a = r() * 6.28,
        d = Math.sqrt(r()) * 20;
      c.fillStyle = colors[Math.min(5, level + (Math.sin(a) < -0.25 ? 1 : 0))];
      oval(c, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, 2.8 + r() * 4.2, 1.2 + r() * 2.5, a + 0.4);
    }
  }
}
function maple(c) {
  const leaf = new Path2D(
    "M0 0 L-13 -2 L-7 -4 L-17 -11 L-6 -8 L-11 -20 L-3 -13 L0 -28 L3 -13 L11 -20 L6 -8 L17 -11 L7 -4 L13 -2 Z",
  );
  const colors = ["#742940", "#a53032", "#cf492d", "#ec6c35", "#ffad4f"];
  for (let i = 0; i < 154; i++) {
    const a = i * 2.4,
      r = 93 * Math.sqrt((i % 31) / 31),
      x = 128 + r * Math.cos(a),
      y = 124 + r * Math.sin(a) * 0.87;
    c.save();
    c.translate(x, y);
    c.rotate(a + 1.57);
    c.fillStyle = colors[Math.floor((246 - y) / 55)];
    c.fill(leaf);
    c.restore();
  }
}
function sedge(c, r) {
  for (let i = 0; i < 96; i++) {
    const a = r() - 0.5,
      x = 128 + a * 220,
      y = 12 + r() * 124 + a * a * 260,
      b = 128 + a * 49 + (r() - 0.5) * 38;
    c.fillStyle = ["#356448", "#538248", "#96bb59", "#c6d76e"][i % 4];
    c.beginPath();
    c.moveTo(b, 256);
    c.quadraticCurveTo(b + (x - b) * 0.23, y + 15, x, y);
    c.quadraticCurveTo(b + (x - b) * 0.32 + 8, y + 13, b + 7, 256);
    c.fill();
  }
}
function bark(c, r) {
  c.fillStyle = "#e1d2c4";
  c.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 430; i++) {
    c.fillStyle = ["#ffeed485", "#66464355", "#37233466", "#fffffff0"][i % 4];
    const x = r() * 256,
      y = r() * 256;
    oval(c, x, y, 0.33 + r() * 2, r() * 33, r() * 0.18 - 0.09);
  }
  for (let i = 0; i < 54; i++) {
    const x = r() * 256,
      y = r() * 256;
    c.fillStyle = "#6c435786";
    oval(c, x, y, 3 + r() * 9, 1.8, 0.12);
    c.fillStyle = "#fffaefaa";
    oval(c, x, y + 1.6, 7, 0.74, 0.12);
  }
}
function daisies(c, r) {
  for (let i = 0; i < 26; i++) {
    const x = r() * 220 + 18,
      y = r() * 113 + 36;
    c.strokeStyle = "#87aa52";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x * 0.68 + 41, 256);
    c.stroke();
    c.fillStyle = i % 3 ? "#fffbe6" : "#fff4a0";
    for (let j = 0; j < 6; j++) oval(c, x + Math.sin(j * 1.05) * 5, y + Math.cos(j * 1.05) * 5, 2.6, 5, -j * 1.05);
    c.fillStyle = "#ffa124";
    oval(c, x, y, 4, 4, 0);
  }
}
function pavers(c, r) {
  c.fillStyle = "#c8b596";
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 24000; i++) {
    c.fillStyle = ["#775c4938", "#fcf6d851", "#82584331", "#ffffff7a"][i % 4];
    oval(c, r() * 512, r() * 512, 0.3 + r() * 2.6, 0.45 + r(), r() * 3);
  }
}
function turf(c, r) {
  c.fillStyle = "#829855";
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14000; i++) {
    c.fillStyle = i % 2 ? "#28533257" : "#cbdb7950";
    oval(c, r() * 512, r() * 512, r() * 9, r() * 3, r() * 4);
  }
}
function shade(c) {
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "#21173e75");
  g.addColorStop(0.6, "#1a1a342e");
  g.addColorStop(1, "#28203800");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
}

// One draw per species; the same little paintings tint differently on each branch.
export function nursery(kit) {
  // Use a private stream so other zones can be generated in any order.
  let seed = 9256;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const shapes = new Map();
  function form(geometry, material, cast = true, receive = true) {
    const parts = [];
    shapes.set(parts, { geometry, material, cast, receive });
    return (x, y, z, w, h, d, color = 0xffffff, yaw = 0, pitch = 0, roll = 0) => {
      const pose = new T.Object3D();
      pose.position.set(x, y, z);
      pose.scale.set(w, h, d);
      pose.rotation.set(pitch, yaw, roll, "YXZ");
      parts.push([pose, color]);
      return pose;
    };
  }
  function plant(target = kit.group) {
    for (const [parts, { geometry, material, cast, receive }] of shapes) {
      if (parts.length === 0) continue;
      const mesh = new T.InstancedMesh(geometry, material, parts.length);
      parts.forEach(([pose, color], i) => {
        pose.updateMatrix();
        mesh.setMatrixAt(i, pose.matrix);
        mesh.setColorAt(i, new T.Color(color));
      });
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      target.add(mesh);
      parts.length = 0;
    }
  }
  const matte = new T.MeshLambertMaterial();
  const box = form(new T.BoxGeometry(), matte),
    facet = form(new T.IcosahedronGeometry(0.5), matte);
  function rock(x, y, z, w, h, d, ...finish) {
    if (!nearDeck(x, z, Math.max(w, h, d) * 0.5)) facet(x, y, z, w, h, d, ...finish);
  }
  const taper = new T.CylinderGeometry(0.34, 0.5, 1, 6);
  const branch = limb(form(taper, new T.MeshLambertMaterial({ map: paint(256, 256, (c) => bark(c, random)) })));
  const stem = limb(form(taper, matte, false));
  function limb(pole) {
    return (a, b, d, color) => {
      const v = b.clone().sub(a),
        p = a.clone().lerp(b, 0.5);
      pole(p.x, p.y, p.z, d, v.length() + d * 0.31, d, color).quaternion.setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        v.normalize(),
      );
    };
  }
  const plane = new T.PlaneGeometry();
  function card(draw, cast) {
    const map = paint(256, 256, draw);
    map.wrapS = map.wrapT = T.ClampToEdgeWrapping;
    const material = new T.MeshLambertMaterial({
      map,
      side: T.DoubleSide,
      alphaTest: 0.48,
      emissiveMap: map,
      emissive: 0x35363a,
    });
    const leaves = form(plane, material, cast, false);
    return (x, y, z, w, h, ...finish) => {
      if (y > 2 || !nearDeck(x, z, 0.5 * Math.hypot(w, h))) leaves(x, y, z, w, h, ...finish);
    };
  }
  const red = card(maple, true);
  const green = card((c) => spray(c, random, false), true),
    pink = card((c) => spray(c, random, true), true),
    grass = card((c) => sedge(c, random), false),
    flowers = card((c) => daisies(c, random), false);
  const lamp = new T.MeshBasicMaterial({
    map: paint(128, 128, (c) => {
      const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, "#ffb03fd9");
      grad.addColorStop(0.43, "#ff911459");
      grad.addColorStop(1, "#ff791100");
      c.fillStyle = grad;
      c.fillRect(0, 0, 128, 128);
    }),
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const pool = form(plane, lamp, false, false);
  const shine = (x, z, w, y = 0.018) => pool(x, y, z, w, w, 1, 0xffffff, 0, -Math.PI / 2);
  const shadow = form(
    plane,
    new T.MeshBasicMaterial({ map: paint(128, 128, shade), transparent: true, depthWrite: false }),
    false,
    false,
  );
  const ao = (x, z, w, d, y = 0.012) => shadow(x, y, z, w, d, 1, 0xffffff, 0, -Math.PI / 2);
  const grit = paint(512, 512, (c) => pavers(c, random), 26);
  const lawn = paint(512, 512, (c) => turf(c, random), 20);
  return {
    ...kit,
    plant,
    form,
    box,
    rock,
    facet,
    branch,
    stem,
    green,
    pink,
    red,
    grass,
    flowers,
    ao,
    shine,
    lamp,
    lawn,
    grit,
    r: random,
  };
}

// A woodcut on the back of each directory, facing the arrivals.
export function pondPrint(c) {
  c.fillStyle = "#245058";
  c.fillRect(0, 0, 512, 640);
  c.save();
  c.beginPath();
  c.rect(0, 0, 512, 492);
  c.clip();
  c.fillStyle = "#de6339";
  oval(c, 256, 247, 198, 198, 0);
  c.strokeStyle = "#fff3d277";
  c.lineWidth = 3;
  for (let i = 0; i < 16; i++) {
    c.beginPath();
    c.ellipse(98, 388, i * 42 + 7, i * 19 + 3, -0.2, 0, 7);
    c.stroke();
  }
  c.fillStyle = "#fef0d3";
  c.fill(
    new Path2D(
      "M80 373 Q27 315 112 251 Q176 151 327 175 Q379 192 399 89 Q407 37 490 36 Q448 68 449 123 Q434 114 420 84 Q389 251 286 233 Q169 234 151 372 Q115 411 80 373",
    ),
  );
  oval(c, 221, 246, 42, 14, 0.43);
  oval(c, 125, 200, 42, 17, 1.1);
  c.fillStyle = "#cc4c2a";
  oval(c, 113, 310, 36, 23, -0.9);
  oval(c, 227, 199, 29, 17, 2.7);
  oval(c, 266, 210, 25, 11, 0);
  c.fillStyle = "#15313a";
  oval(c, 85, 349, 9, 9, 0);
  oval(c, 140, 364, 9, 9, 0);
  oval(c, 180, 238, 28, 15, -0.59);
  c.restore();
  c.textAlign = "center";
  c.fillStyle = "#ffedc7";
  c.font = "600 44px system-ui";
  c.fillText("Water garden", 256, 555);
  c.font = "bold 22px system-ui";
  c.fillText("庭    /    CAMPUS MAP   →", 256, 603);
}
