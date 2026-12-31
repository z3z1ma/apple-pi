import * as T from "./graphics.js";
import { place as pavilion } from "./places.js";
import { batch } from "./batch.js";

const ink = 0x303a40,
  bronze = 0x664939,
  brass = 0xefbd76,
  plaster = 0xffefd6,
  oak = 0xe6a468,
  walnut = 0x985737;
const designs = {
  atelier: ["工房", "#d84c2a", oak, 0x37545a],
  library: ["書庫", "#406579", walnut, 0x434852],
  ops: ["観測", "#387770", 0x6a8883, 0x3b515a],
  cafe: ["喫茶", "#a44026", 0xc47743, 0x584043],
  forum: ["対話", "#905036", 0xe39a5d, 0x82604b],
  gallery: ["展示", "#37587c", plaster, 0x767c80],
};
const sides = [-1, 1];
function paint(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"));
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}
function grain(c) {
  c.fillStyle = "#fff";
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 800; i++) {
    const x = Math.random() * 600 - 140,
      y = Math.random() * 256;
    c.fillStyle = i % 7 ? "#79422a0e" : "#69351c1e";
    c.fillRect(x, y, Math.random() * 196, 1 + Math.random());
  }
}
function paving(stone) {
  const chip = stone ? 4 : 98;
  const map = paint(1024, 1024, (c) => {
    c.fillStyle = stone ? "#e0d8c9" : "#deab7d";
    c.fillRect(0, 0, 1024, 1024);
    const h = stone ? 256 : 64,
      w = stone ? 256 : 512;
    for (let y = 0; y < 1024; y += h) {
      const start = stone ? 0 : -Math.floor(Math.random() * w);
      for (let x = start; x < 1024; x += w) {
        c.fillStyle = `rgba(255,245,219,${Math.random() * 0.3})`;
        c.fillRect(x, y, w, h);
        c.strokeStyle = "#623e2a5a";
        c.strokeRect(x, y, w, h);
        c.strokeStyle = "#fff6c352";
        c.strokeRect(x + 1, y + 1, w - 2, h - 2);
      }
    }
    for (let i = 0; i < 18000; i++) {
      c.fillStyle = i % 2 ? "#69462b19" : "#fff9e633";
      c.fillRect(Math.random() * 1024, Math.random() * 1024, Math.random() * chip, Math.random() * (stone ? 4 : 2));
    }
  });
  map.repeat.set(5, 4);
  return new T.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffb56b, emissiveIntensity: 0 });
}

// Fresnel tint with a pale horizon and streaks of skylight. Keep the far
// wall visible: most panes are viewed through a second pane across the room.
function glazing() {
  return new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { night: { value: 0 }, rain: { value: 0 } },
    vertexShader: `varying vec3 eye, n;
    void main(){
      mat4 m=modelMatrix;
      #ifdef USE_INSTANCING
      m*=instanceMatrix;
      #endif
      vec4 p=m*vec4(position,1.); eye=cameraPosition-p.xyz;
      n=mat3(m)*normal; gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader: `varying vec3 eye,n;
    uniform float night,rain;
    void main(){
      vec3 v=normalize(eye), normalDir=normalize(n);
      float edge=pow(1.-abs(dot(v,normalDir)),3.);
      vec3 r=reflect(-v,normalDir);
      float sky=smoothstep(-.14,.17,r.y);
      float streak=smoothstep(.985,1.,cos(25.*r.y-10.*(r.x+r.z)));
      vec3 color=mix(vec3(.055,.24,.23),vec3(.47,.79,.93),sky);
      color+=vec3(.35,.22,.08)*(1.-smoothstep(0.,.19,abs(r.y)));
      color=mix(color,vec3(.16,.24,.33),rain*.62);
      color=mix(color,vec3(.03,.07,.14),night);
      gl_FragColor=vec4(color,.105+.36*edge+.07*sky+.075*streak+.05*rain);
      #include <colorspace_fragment>
    }`,
  });
}
let shared;
function materials() {
  return (shared ??= {
    shell: new T.MeshLambertMaterial({ vertexColors: true, map: paint(512, 256, grain), side: T.DoubleSide }),
    glow: new T.MeshBasicMaterial({ color: 0xffdf9c }),
    glass: glazing(),
    wood: paving(false),
    stone: paving(true),
  });
}
function place(group, x, y, z, yaw = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  group.add(g);
  return g;
}
function mesh(g, geometry, finish, x, y, z) {
  const { shell } = materials();
  if (typeof finish === "number") {
    const color = new T.Color(finish),
      n = geometry.attributes.position.count;
    const values = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) color.toArray(values, i * 3);
    geometry.setAttribute("color", new T.BufferAttribute(values, 3));
    finish = shell;
  }
  const m = new T.Mesh(geometry, finish);
  m.position.set(x, y, z);
  m.castShadow = finish === shell;
  m.receiveShadow = !!finish.isMeshLambertMaterial;
  g.add(m);
  return m;
}
function box(g, c, x, y, z, w, h, d) {
  return mesh(g, new T.BoxGeometry(w, h, d), c, x, y, z);
}
function pane(g, x, y, z, w, h) {
  return mesh(g, new T.PlaneGeometry(w, h), materials().glass, x, y, z);
}
function beam(g, c, a, b, w, h = w) {
  const p = new T.Vector3(...a),
    q = new T.Vector3(...b),
    mid = p.clone().lerp(q, 0.5);
  const m = box(g, c, mid.x, mid.y, mid.z, w, h, p.distanceTo(q));
  m.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), q.sub(p).normalize());
  return m;
}
function crest(c, x, y, r, color) {
  c.save();
  c.translate(x, y);
  c.fillStyle = color;
  for (let i = 0; i < 6; i++) {
    c.rotate(Math.PI / 3);
    c.beginPath();
    c.ellipse(0, -r * 0.58, r * 0.181, r * 0.42, 0.22, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
function placard(g, { name, kanji, tint }) {
  const map = paint(1536, 256, (c) => {
    c.fillStyle = "#252e30";
    c.fillRect(0, 0, 1536, 256);
    const cream = "#ffefd0";
    c.fillStyle = tint;
    c.beginPath();
    c.arc(151, 128, 96, 0, Math.PI * 2);
    c.fill();
    crest(c, 151, 128, 76, cream);
    c.textBaseline = "middle";
    c.textAlign = "center";
    c.fillStyle = cream;
    c.font = "500 170px Georgia,serif";
    c.letterSpacing = "9px";
    c.fillText(name, 745, 139, 903);
    c.font = "500 96px serif";
    c.fillText(kanji, 1364, 133);
  });
  const enamel = new T.MeshBasicMaterial({ map });
  mesh(g, new T.PlaneGeometry(4.5, 0.75), enamel, 0, 3.31, 9.377);
  for (const s of sides) {
    const entrance = place(g, s * 9, 0, 0, (s * Math.PI) / 2);
    box(entrance, bronze, 0, 3.025, 0.21, 2.5, 0.46, 0.105);
    mesh(entrance, new T.PlaneGeometry(2.4, 0.4), enamel, 0, 3.025, 0.267);
  }
}
function awning(g, style) {
  const timber = style.timber;
  box(g, ink, 0, 3.52, 8.08, 6.65, 0.19, 2.48);
  box(g, brass, 0, 3.61, 8.08, 6.68, 0.034, 2.5);
  box(g, bronze, 0, 3.3, 9.261, 4.64, 0.82, 0.21);
  box(g, timber, 0, 2.89, 9.261, 4.66, 0.044, 0.24);
  for (let i = -9; i <= 9; i++) box(g, timber, i * 0.34, 3.32, 8.04, 0.112, 0.25, 2.24);
  for (const s of sides) {
    beam(g, ink, [s * 2.89, 4.37, 7.05], [s * 2.89, 3.57, 9.12], 0.046);
    box(g, materials().glow, s * 1.53, 3.405, 8.04, 0.095, 0.055, 1.92);
    box(g, brass, s * 2.277, 3.31, 9.37, 0.018, 0.72, 0.018);
    for (const y of [2.96, 3.65]) mesh(g, new T.SphereGeometry(0.025, 8, 6), brass, s * 2.277, y, 9.384);
  }
  placard(g, style);
}
// The six leaves share two draws per pavilion, even while doors move
// independently. A half turn reverses a leaf without mirroring its normals.
function doorRail(group) {
  const slider = new T.Group();
  const w = 2;
  pane(slider, 0, 1.41, 0, w, 2.8);
  box(slider, ink, 0, 0.084, 0, w, 0.158, 0.065);
  box(slider, ink, 0, 2.75, 0, w, 0.134, 0.068);
  box(slider, bronze, -(w / 2 - 0.036), 1.42, 0, 0.067, 2.76, 0.074);
  box(slider, brass, -(w / 2 - 0.063), 1.17, 0, 0.025, 0.73, 0.088);
  box(slider, plaster, 0, 1.15, 0, w - 0.16, 0.024, 0.008);
  for (let i = 0; i < 3; i++) box(slider, plaster, w / 2 - 0.216 - 0.072 * i, 1.245, 0, 0.036, 0.036, 0.009);
  const layers = batch(slider).children.map(({ geometry, material }) => {
    const layer = new T.InstancedMesh(geometry, material, 6);
    layer.receiveShadow = !!material.isMeshLambertMaterial;
    layer.boundingSphere = new T.Sphere(new T.Vector3(0, 1.4, 0), 12);
    group.add(layer);
    return layer;
  });
  const leaf = new T.Object3D();
  return (side, width, offset) => {
    const yaw = (side * Math.PI) / 2;
    leaf.scale.x = width / w;
    for (const s of sides) {
      leaf.position.set(side ? side * 9.145 : s * offset, 0, side ? -side * s * offset : 7.145);
      leaf.rotation.y = yaw + (s < 0 ? Math.PI : 0);
      leaf.updateMatrix();
      for (const layer of layers) {
        layer.setMatrixAt(2 * (side + 1) + (s + 1) / 2, leaf.matrix);
        layer.instanceMatrix.needsUpdate = true;
      }
    }
  };
}
function automatic(g, w, d, side, slide) {
  box(g, ink, 0, 2.88, 0.085, w * 4 + 0.24, 0.175, 0.29);
  box(g, ink, 0, 2.822, 0.255, 0.28, 0.14, 0.12);
  box(g, materials().glow, 0, 2.811, 0.317, 0.095, 0.018, 0.01);
  box(g, bronze, 0, 0.003, 0.085, w * 2, 0.006, 0.24);
  slide(side, w, w / 2);
  function nearby(p) {
    const along = side ? p.z : p.x,
      across = side ? p.x : p.z;
    return Math.abs(along) < w + 1.1 && Math.abs(across - d) < 3.25;
  }
  let open = 0;
  return ({ dt, eye, people }) => {
    const enter = nearby(eye) || people.some(nearby);
    const next = T.MathUtils.clamp(open + dt * (enter ? 3.25 : -1.35), 0, 1);
    if (next === open) return;
    open = next;
    const offset = w * (0.5 + T.MathUtils.smoothstep(open, 0, 1));
    slide(side, w, offset);
  };
}
function facade(g, style, front, w, span) {
  const timber = style.timber;
  box(g, ink, 0, 3.015, 0, span * 2, 0.12, 0.175);
  box(g, timber, 0, 4.27, 0, span * 2, 0.29, 0.24);
  pane(g, 0, 3.6, 0, span * 2, 1.18);
  for (const s of sides) {
    const x = (s * (span + w)) / 2;
    pane(g, x, 1.51, 0, span - w, 2.97);
    box(g, ink, x, 0.105, 0, span - w, 0.21, 0.18);
    box(g, brass, x, 0.226, 0, span - w, 0.039, 0.185);
    for (let i = 0; i <= 3; i++) {
      const post = s * (w + ((span - w) * i) / 3);
      box(g, ink, post, 2.17, 0, 0.083, 4.34, 0.24);
    }
    if (!front) box(g, plaster, s * (span - 1), 2.2, 0, 2, 4.4, 0.19);
    const count = front ? 9 : 5;
    for (let i = 0; i < count; i++) {
      const post = s * (span - 0.21 - i * 0.275);
      box(g, timber, post, 2.17, 0.19, 0.098, 4.34, 0.24).rotation.y = s * 0.12;
    }
    box(g, timber, s * (w + 0.11), 2.2, 0, 0.22, 4.4, 0.25);
    box(g, timber, s * span, 2.19, 0, 0.3, 4.38, 0.3);
    box(g, bronze, s * span, 0.215, 0, 0.323, 0.43, 0.323);
  }
}
function shopfront(g, kit, style) {
  const { zone } = kit;
  for (const s of sides) {
    const x = s * 5.54;
    if (zone === "cafe") {
      // Scalloped end panels, sewn in alternating coffee and flax stripes.
      for (let i = -6; i <= 6; i++) {
        const tone = i % 2 ? 0xc64d2d : plaster,
          dx = x + i * 0.33;
        box(g, tone, dx, 3.33, 7.68, 0.331, 0.06, 1.47).rotation.x = 0.43;
        box(g, tone, dx, 2.86, 8.34, 0.331, 0.37, 0.046);
        mesh(g, new T.CircleGeometry(0.166, 12), tone, dx, 2.68, 8.34);
      }
    } else if (zone === "library") {
      box(g, walnut, x, 2.31, 7.19, 4.11, 0.116, 0.214);
      for (let i = -6; i <= 6; i++) box(g, style.timber, x + i * 0.32, 3.34, 7.13, 0.046, 1.97, 0.088);
      for (let i = 0; i < 5; i++) box(g, oak, x, 2.65 + i * 0.321, 7.156, 4.09, 0.037, 0.076);
    } else if (zone === "gallery") {
      for (let i = -2; i <= 2; i++)
        box(g, plaster, x + i * 0.48, 2.205, 7.3, 0.089, 4.41, 0.626).rotation.y = -s * 0.43;
    }
    intercom(g, s);
    kit.action({
      id: `intercom${s}`,
      kind: "people",
      label: "Campus directory",
      x: s * 2.13,
      y: 1.41,
      z: 7.263,
      w: 0.28,
      h: 0.52,
      d: 0.16,
    });
  }
}
function intercom(g, s) {
  box(g, bronze, s * 2.13, 1.41, 7.166, 0.152, 0.36, 0.082);
  const stile = place(g, s * 2.13, 0, 7.248);
  box(stile, ink, 0, 1.41, 0, 0.18, 0.42, 0.084);
  box(stile, brass, 0, 1.44, 0.045, 0.14, 0.24, 0.009);
  for (let i = 0; i < 5; i++) box(stile, bronze, 0, 1.366 + i * 0.034, 0.052, 0.1, 0.011, 0.008);
  box(stile, materials().glow, 0, 1.265, 0.044, 0.096, 0.018, 0.014);
}
function walls(g, moving, kit, style) {
  const ticks = [],
    slide = doorRail(moving);
  for (const side of [0, -1, 1]) {
    const span = side ? 7 : 9,
      w = side ? 1.6 : 2,
      x = 9 * side,
      z = side ? 0 : 7,
      yaw = (side * Math.PI) / 2;
    const wall = place(g, x, 0, z, yaw);
    facade(wall, style, !side, w, span);
    ticks.push(automatic(wall, w, side ? x : z, side, slide));
    for (const s of sides) {
      const offset = (s * (span + w)) / 2;
      kit.block(side ? x : offset, side ? offset : z, span - w, 0.28, yaw, 4.4);
    }
  }
  kit.block(0, -7, 18, 0.22, 0, 4.4);
  box(g, plaster, 0, 1.7, -7, 18, 3.4, 0.18);
  box(g, bronze, 0, 0.09, -6.9, 18, 0.18, 0.06);
  box(g, style.timber, 0, 3.41, -7, 18, 0.14, 0.24);
  pane(g, 0, 3.9, -7, 18, 1);
  for (let i = -3; i <= 3; i++) box(g, ink, i * 2.25, 3.94, -7, 0.08, 1, 0.14);
  awning(g, style);
  shopfront(g, kit, style);
  return ticks;
}
function ceiling(g, style) {
  const timber = style.timber;
  box(g, bronze, 0, 4.63, 0, 20.82, 0.14, 16.82);
  box(g, ink, 0, 4.765, 0, 21, 0.13, 17);
  box(g, timber, 0, 4.698, 0, 20.92, 0.04, 16.92);
  for (let i = -25; i <= 25; i++) box(g, timber, i * 0.4, 4.49, 0, 0.119, 0.17, 16.72);
  for (const s of sides) {
    box(g, materials().glow, 0, 4.401, s * 7.35, 19.8, 0.045, 0.082);
    box(g, timber, s * 9, 4.42, 0, 0.25, 0.2, 16.41);
    box(g, timber, 0, 4.42, s * 7, 20.4, 0.2, 0.25);
    for (let i = 1; i <= 4; i++) {
      box(g, ink, s * (i * 2 - 0.2), 4.545, 0, 0.19, 0.08, 13);
      box(g, materials().glow, s * (i * 2 - 0.2), 4.49, 0, 0.105, 0.04, 12.94);
    }
  }
}
function panel(g, c, a, b, d, e) {
  const geo = new T.PlaneGeometry(1, 1);
  [a, b, d, e].forEach((v, i) => geo.attributes.position.setXYZ(i, ...v));
  geo.computeVertexNormals();
  mesh(g, geo, c, 0, 0, 0);
}
// A continuous folded skin. Each course pulls in towards the ridge by a
// different amount; downturned shadow lips and copper caps outline the hips.
function hip(g, c, y, x, z, ridge, rise) {
  function corner(i, t) {
    const a = 1 - t,
      b = a * a;
    return [
      (i % 4 === 0 || i % 4 === 3 ? -1 : 1) * (ridge + (x - ridge) * a),
      y + rise * (1 - b) * 0.15 + rise * t * t * 0.85,
      (i % 4 < 2 ? 1 : -1) * z * a,
    ];
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const t = j / 4,
        u = (j + 1) / 4,
        a = corner(i, t),
        b = corner(i + 1, t),
        d = corner(i, u),
        e = corner(i + 1, u);
      panel(g, c, d, e, a, b);
      beam(g, ink, a, d, 0.17, 0.14);
      const n = i % 2 ? 16 : 22;
      for (let k = 1; k < n; k++) {
        const p = a.map((v, l) => T.MathUtils.lerp(v, b[l], k / n));
        const q = d.map((v, l) => T.MathUtils.lerp(v, e[l], k / n));
        beam(g, c, p, q, 0.039, 0.059);
      }
    }
    beam(g, ink, corner(i, 0), corner(i + 1, 0), 0.146, 0.16);
  }
  box(g, ink, 0, y + rise, 0, 2 * ridge + 0.6, 0.21, 0.29);
  box(g, c, 0, y + rise + 0.112, 0, 2 * ridge + 0.74, 0.087, 0.35);
}
function lantern(g, style) {
  const { slate } = style;
  hip(g, slate, 4.88, 10.44, 8.42, 3.1, 1.45);
  const screen = paint(1024, 256, (c) => {
    const paper = c.createLinearGradient(0, 0, 0, 256);
    paper.addColorStop(0, "#a44f27");
    paper.addColorStop(0.34, "#ffe9a6");
    paper.addColorStop(1, "#ffa942");
    c.fillStyle = paper;
    c.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 3; i++) {
      c.fillStyle = ["#d46c34a4", "#bf4b2aa4", "#85311d9e"][i];
      c.beginPath();
      c.moveTo(0, 256);
      for (let j = 0; j <= 1024; j += 4) {
        const y = 118 + i * 36 + Math.sin(j * 0.013 + i * 4) * 27 + Math.sin(j * 0.047) * 9 + Math.random() * 4;
        c.lineTo(j, y);
      }
      c.lineTo(1024, 256);
      c.fill();
    }
  });
  const light = new T.MeshBasicMaterial({ map: screen });
  box(g, light, 0, 6.22, 0, 13.42, 2.48, 9.38);
  for (const s of sides) {
    for (let i = -12; i <= 12; i++) box(g, style.timber, i * 0.554, 6.31, s * 4.74, 0.122, 2.26, 0.33);
    for (let i = -8; i <= 8; i++) box(g, style.timber, s * 6.73, 6.31, i * 0.554, 0.32, 2.26, 0.122);
    for (let i = 0; i < 3; i++) {
      box(g, bronze, 0, 5.41 + i * 0.83, s * 4.705, 13.5, 0.073, 0.12);
      box(g, bronze, s * 6.74, 5.41 + i * 0.83, 0, 0.12, 0.073, 9.42);
    }
  }
  box(g, bronze, 0, 7.34, 0, 16.87, 0.24, 12.52);
  for (let i = -17; i <= 17; i++) box(g, oak, i * 0.47, 7.189, 0, 0.112, 0.17, 12.35);
  box(g, brass, 0, 7.46, 0, 17, 0.055, 12.64);
  hip(g, slate, 7.56, 8.56, 6.39, 3.8, 3.85);
}
function moon(g) {
  const oculus = place(g, 0, 6.35, 8.52);
  mesh(oculus, new T.CircleGeometry(1.16, 48), materials().glow, 0, 0, 0);
  mesh(oculus, new T.TorusGeometry(1.17, 0.11, 8, 48), ink, 0, 0, 0.021);
  mesh(oculus, new T.TorusGeometry(1.08, 0.022, 6, 48), brass, 0, 0, 0.09);
  for (let i = -3; i <= 3; i++) {
    const x = i * 0.29,
      h = 2 * Math.sqrt(1.18 - x * x);
    box(oculus, bronze, x, 0, 0.042, 0.046, h, 0.07);
    box(oculus, bronze, 0, x, 0.066, h, 0.04, 0.051);
  }
}
function turret(g, style) {
  const tower = place(g, 1.8, 0, -0.67);
  for (const [r, y, h, c] of [
    [5.25, 6.06, 2.54, 0x47848a],
    [5.31, 5.18, 0.52, plaster],
    [5.59, 7.34, 0.28, ink],
    [5.63, 7.52, 0.11, brass],
    [5.27, 7.72, 0.34, style.timber],
    [4.54, 8.04, 0.41, ink],
  ]) {
    mesh(tower, new T.CylinderGeometry(r, r, h, 48), c, 0, y, 0);
  }
  for (let i = 0; i < 48; i++) {
    const frame = place(tower, 0, 0, 0, (i * Math.PI) / 24);
    box(frame, ink, 0, 6.27, 5.23, 0.087, 1.85, 0.16);
    if (i % 3 === 0) box(frame, plaster, 0, 6.27, 5.44, 0.139, 1.85, 0.5);
  }
  mesh(tower, new T.SphereGeometry(3.21, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), plaster, 0, 8.24, 0);
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    const seam = mesh(tower, new T.TorusGeometry(3.221, 0.031, 4, 16, Math.PI / 2), brass, 0, 8.24, 0);
    seam.rotation.y = angle;
  }
  const lens = place(tower, 0, 8.24, 0, -0.34);
  lens.rotation.order = "YXZ";
  lens.rotation.x = -0.54;
  for (const [z, r, h, c] of [
    [3.14, 0.91, 0.33, ink],
    [3.72, 0.68, 1.3, style.timber],
    [4.34, 0.75, 0.32, ink],
    [4.5, 0.71, 0.072, brass],
    [4.55, 0.62, 0.06, 0x263844],
    [4.585, 0.48, 0.025, 0x419892],
  ]) {
    mesh(lens, new T.CylinderGeometry(r, r, h, 28), c, 0, 0, z).rotation.x = Math.PI / 2;
  }
  mesh(lens, new T.CircleGeometry(0.12, 12), materials().glow, -0.19, 0.17, 4.601);
}
function gable(g, style, width, depth, h) {
  const y = 4.86;
  for (const s of sides) {
    const a = [s * width, y, depth],
      b = [s * width, y, -depth],
      c = [0, y + h, depth],
      d = [0, y + h, -depth];
    panel(g, style.slate, a, b, c, d);
    for (let i = -11; i <= 11; i++)
      beam(g, style.slate, [s * width, y, (i * depth) / 12], [0, y + h, (i * depth) / 12], 0.08, 0.065);
    for (const z of [depth, -depth]) {
      panel(g, style.timber, [0, y, z * 0.97], [s * width, y, z * 0.97], [0, y + h, z * 0.97], [0, y + h, z * 0.97]);
      beam(g, ink, [0, y + h, z], [s * width, y, z], 0.22, 0.22);
      for (let i = 0; i < 18; i++)
        box(g, bronze, (s * width * i) / 18, y + ((1 - i / 18) * h) / 2, z * 0.98, 0.092, h * (1 - i / 18), 0.15);
    }
  }
  box(g, ink, 0, y + h, 0, 0.28, 0.26, depth * 2 + 0.4);
}
function skyline(g, style, zone) {
  switch (zone) {
    case "atelier":
      lantern(g, style);
      break;
    case "ops":
      turret(g, style);
      break;
    case "forum":
      gable(g, style, 10.5, 8.49, 3.87);
      moon(g);
      break;
    case "library":
      gable(place(g, 0, 0, 0, Math.PI / 2), style, 8.5, 10.5, 4.72);
      break;
    case "gallery":
      for (const x of [-6.54, 0, 6.54]) gable(place(g, x, 0, 0), style, 3.26, 7.6, 1.91);
      break;
    case "cafe":
      hip(g, style.slate, 4.89, 10.5, 8.5, 3.93, 2.57);
      break;
  }
}
export function architecture(kit) {
  const [kanji, tint, timber, slate] = designs[kit.zone];
  const style = { kanji, tint, timber, slate, name: pavilion(kit.zone).name },
    g = place(kit.group, 0, 0, 0),
    roof = place(kit.roof, 0, 0, 0);
  const { wood, stone, glass } = materials();
  const floor = kit.zone === "gallery" || kit.zone === "ops" ? stone : wood;
  box(g, floor, 0, -0.072, 0, 18.14, 0.144, 14.14);
  const ticks = walls(g, kit.group, kit, style);
  ceiling(roof, style);
  skyline(roof, style, kit.zone);
  batch(g);
  batch(roof);
  return (frame) => {
    floor.emissiveIntensity = frame.night * 0.39 + frame.rain * 0.085;
    glass.uniforms.night.value = frame.night;
    glass.uniforms.rain.value = frame.rain;
    for (const tick of ticks) tick(frame);
  };
}
