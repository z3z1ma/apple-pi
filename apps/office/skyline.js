import * as T from "./graphics.js";

// Distant shapes painted once on the inside of a globe; closer silhouettes
// have real depth so the view changes as you cross the room.
const width = 4096;
const horizon = 1030;
const sunX = 3420;

function gradient(ctx, stops) {
  const g = ctx.createLinearGradient(0, 0, 0, horizon);
  for (const [t, color] of stops) g.addColorStop(t, color);
  return g;
}
function oval(ctx, x, y, w, h) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, 2 * Math.PI);
  if (x - w < 0 || x + w > width) {
    const wrap = x < width / 2 ? x + width : x - width;
    ctx.moveTo(wrap + w, y);
    ctx.ellipse(wrap, y, w, h, 0, 0, 2 * Math.PI);
  }
  ctx.fill();
}
function clouds(ctx, rand) {
  for (let i = 0; i < 64; i++) {
    const x = rand() * width,
      y = 545 + rand() * 460,
      size = 25 + rand() * 150;
    const puffs = Array.from({ length: 21 }, () => {
      const t = rand() * 2 - 1,
        r = size * (0.03 + rand() * 0.17) * (1 - 0.6 * Math.abs(t));
      return [x + t * size, y - r - 20 * (1 - t * t) * rand(), r];
    });
    ctx.globalAlpha = 0.68;
    for (const [tone, dy] of [
      ["#fff2d3", -4],
      ["#ffe4cd", 0],
      ["#efbfd0", 9],
    ]) {
      ctx.fillStyle = tone;
      oval(ctx, x, y + dy, size * 1.12, 3);
      for (const [cx, cy, r] of puffs) oval(ctx, cx, cy + dy, r * 1.6, r);
    }
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = "#ffeacb";
    oval(ctx, x + size * 0.3, y + 10, size * 0.8, 1.5);
  }
  ctx.globalAlpha = 1;
}
function panorama(rand) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = gradient(ctx, [
    [0, "#40679d"],
    [0.56, "#80b9dc"],
    [0.77, "#f7bfba"],
    [0.92, "#ffd19f"],
    [1, "#ffedc4"],
  ]);
  ctx.fillRect(0, 0, width, width);
  clouds(ctx, rand);
  const glow = ctx.createRadialGradient(sunX, 888, 20, sunX, 888, 420);
  glow.addColorStop(0, "#fff1b9");
  glow.addColorStop(0.35, "#ffd78e88");
  glow.addColorStop(1, "#ffac8100");
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 420, 468, 840, 840);
  ctx.fillStyle = "#fffbe0";
  oval(ctx, sunX, 888, 33, 33);
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = ["#efbaa9", "#d3a8b0", "#b59bb0"][i];
    let noise = 0;
    for (let x = 0; x < width; x += 2) {
      noise = noise * 0.93 + rand() * 4 - 2;
      const y =
        963 + i * 35 + noise + Math.sin(x * 0.013 + i) * 18 + Math.cos(x * 0.037) * 6 + Math.cos(x * 0.004) * 14;
      const fade = Math.min(1, (width - x) / 150, x / 150);
      ctx.fillRect(x, y * fade + (1 - fade) * (963 + i * 35), 2, 1300);
    }
  }
  for (let x = 0; x < width; x += 4) {
    ctx.fillStyle = rand() < 0.5 ? "#c19dab" : "#b495aa";
    ctx.fillRect(x, 1008 - rand() ** 4 * 60, 5 + rand() * 13, 500);
  }
  return new T.CanvasTexture(canvas);
}
function dome(scene, rain, rand) {
  const sky = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: { rain, paint: { value: panorama(rand) } },
    vertexShader: `varying vec2 vUv;
      void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 vUv; uniform sampler2D paint; uniform float rain;
    void main(){
      vec3 c=texture2D(paint,vUv).rgb;
      float light=dot(c,vec3(.5,.3,.2));
      vec3 dusk=mix(vec3(.07,.14,.27),vec3(.53,.62,.77),pow(light,2.));
      gl_FragColor=vec4(mix(c,dusk,rain),1.);
    }`,
  });
  const globe = new T.Mesh(new T.SphereGeometry(196, 96, 48), sky);
  globe.renderOrder = 100;
  globe.raycast = () => {};
  scene.add(globe);
}

// Painted in display colours, independent of the interior shadow map.
function paint(rain) {
  return new T.ShaderMaterial({
    uniforms: { rain },
    vertexShader: `
    uniform float rain;
    varying vec3 ink;
    void main(){
      vec4 world=modelMatrix*instanceMatrix*vec4(position,1.);
      vec3 n=normalize(mat3(instanceMatrix)*normal);
      float sun=max(0.,dot(n,normalize(vec3(-.6,1.,-1.))));
      float light=dot(instanceColor,vec3(.29,.55,.16));
      bool lamp=instanceColor.r>.99 && instanceColor.g>.68;
      vec3 day=instanceColor + vec3(.19,.13,.03)*sun - vec3(.09,.065,.015)*n.z;
      vec3 dusk=vec3(.05,.08,.18)+light*vec3(.36,.45,.55)+n.y*.045;
      if(lamp) dusk=instanceColor;
      if(instanceColor.r>.84 && instanceColor.g<.23) dusk=vec3(.96,.4,.26);
      float distanceToBlock=length((modelMatrix*instanceMatrix[3]).xz);
      float mist=clamp(distanceToBlock/115.+max(0.,-world.y)*.008,0.,.86);
      if(instanceColor.r>.82 && instanceColor.g<.28)mist*=.68;
      day=mix(day,vec3(1.,.765,.706),mist);
      dusk=mix(dusk,vec3(.45,.5,.68),mist*(lamp?.5:1.));
      ink=mix(day,dusk,rain);
      gl_Position=projectionMatrix*viewMatrix*world;
    }`,
    fragmentShader: `varying vec3 ink;void main(){gl_FragColor=vec4(ink,1.);}`,
  });
}
function blocks(scene, material, build) {
  const obj = new T.Object3D(),
    matrices = [],
    colors = [];
  function box(x, y, z, w, h, d, hex, lean = 0) {
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    obj.rotation.z = lean;
    obj.updateMatrix();
    matrices.push(...obj.matrix.elements);
    colors.push(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
  }
  build(box);
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), material, colors.length / 3);
  mesh.instanceMatrix.array.set(matrices);
  mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(colors), 3);
  mesh.raycast = () => {};
  scene.add(mesh);
  return mesh;
}
const shadow = 0x485375,
  cream = 0xe9c7ac,
  amber = 0xffda84;
function tower(box) {
  const x = -26,
    z = -56;
  const red = 0xd93820;
  let r = 5.7;
  for (let i = 0; i < 10; i++) {
    const y = -9 + i * 2.7,
      next = r * 0.74;
    const tone = i === 5 || i === 8 ? cream : red;
    for (const side of [-1, 1]) {
      box(x + side * (r + next) * 0.5, y, z, 0.37, 3.3, 0.65, tone, side * Math.atan((r - next) / 2.7));
      box(x, y, z, 0.17, Math.hypot(r + next, 2.7), 0.25, tone, side * Math.atan((r + next) / 2.7));
    }
    box(x, y + 1.3, z, 2 * next + 0.22, 0.23, 0.6, tone);
    r = next;
  }
  for (const [y, w] of [
    [6, 5],
    [16, 2.9],
  ]) {
    box(x, y, z, w, 1.5, w * 0.55, cream);
    box(x, y, z, w + 0.12, 0.7, w * 0.55 + 0.15, shadow);
    box(x, y + 0.85, z, w + 0.4, 0.28, w * 0.7, red);
  }
  for (let i = 0; i < 8; i++) box(x, 18 + i * 1.3, z, 0.64 - i * 0.054, 1.31, 0.55, i % 2 ? cream : red);
  box(x, 28, z, 0.29, 0.34, 0.3, amber);
}
function facades(box, rand, x, y, z, w, d) {
  const horizontal = rand() < 0.46;
  const lamp = () => (rand() < 0.13 ? amber : rand() < 0.5 ? 0x475474 : 0x797fa0);
  for (let level = y - 1.6; level > -18; level -= 2.4) {
    if (horizontal) {
      box(x, level, z, w + 0.08, 1.28, d + 0.08, lamp());
      box(x, level + 0.73, z, w + 0.45, 0.23, d + 0.45, cream);
    } else {
      const sx = x < 0 ? 1 : -1,
        sz = z < 0 ? 1 : -1;
      for (let i = -w / 2 + 1; i < w / 2 - 0.6; i += 1.7) box(x + i, level, z + (sz * d) / 2, 1.18, 1.32, 0.1, lamp());
      for (let i = -d / 2 + 1; i < d / 2 - 0.6; i += 1.7) box(x + (sx * w) / 2, level, z + i, 0.1, 1.28, 1.12, lamp());
    }
  }
}
function building(box, rand, x, z) {
  const distance = Math.hypot(x, z);
  if (distance < 15 || distance > 90 || Math.abs(z + 17) < 5 || Math.hypot(x + 26, z + 56) < 7) return;
  const w = 5 + rand() * 4,
    d = 5 + rand() * 4;
  const height = -13 + rand() * 9 + Math.min(1, Math.max(0, (distance - 24) / 24)) * rand() ** 2 * 22;
  const y = z > -56 && z < 0 && Math.abs(x - z * 0.48) < 7 ? Math.min(height, -5) : height;
  const color = [0xcab4ba, 0x7b90aa, 0x8b82a0, 0xe2c6ac, 0x8799a0, 0xb49599][Math.floor(rand() * 6)];
  box(x, (y - 20) / 2, z, w, y + 20, d, color);
  box(x, y, z, w + 0.36, 0.35, d + 0.36, cream);
  box(x, y + 0.18, z, w - 0.5, 0.08, d - 0.5, 0x887d90);
  box(x + w * 0.21, y + 1, z, 2, 2, d * 0.42, color);
  if (rand() < 0.55) {
    box(x + w * 0.21, y + 3.4, z, 0.1, 3.2, 0.12, shadow);
    box(x + w * 0.21, y + 4.4, z, 1.54, 0.09, 0.11, shadow);
    box(x + w * 0.21, y + 5, z, 0.16, 0.16, 0.16, amber);
  }
  if (distance < 63) {
    facades(box, rand, x, y, z, w, d);
    rooftops(box, x, y, z, w, d);
  }
}
function rooftops(box, x, y, z, w, d) {
  const left = x - w * 0.26;
  box(x + w * 0.21, y + 2, z, 2.15, 0.17, d * 0.44, cream);
  box(x + w * 0.21, y + 1, z + d * 0.21, 0.85, 1.6, 0.09, shadow);
  box(x + w * 0.21, y + 1.9, z + d * 0.22, 1.12, 0.09, 0.32, cream);
  box(x + w * 0.23 + 0.4, y + 0.245, z + 0.32, 2.3, 0.04, d * 0.56, 0x665f7c);
  const n = Math.abs(x + z) % 3;
  for (let i = 0; i < n; i++) {
    const front = z + d * 0.24 - i * 1.37;
    box(left, y + 0.52, front, 1.33, 0.61, 1.08, 0xc5b4b2);
    box(left, y + 0.85, front, 0.93, 0.07, 0.62, shadow);
    box(left, y + 0.55, front + 0.55, 1.14, 0.32, 0.045, 0x75687f);
  }
  if (!n) {
    box(left, y + 1.25, z, 1, 0.2, d * 0.57, 0x716b85);
    for (const a of [-1, 1]) box(left, y + 0.73, z + a * d * 0.19, 0.19, 1, 0.19, shadow);
    box(left, y + 1.96, z, 1.23, 1.29, d * 0.54, 0xb9c5ba);
    for (const a of [-1, 1]) box(left, y + 1.95 + a * 0.47, z, 1.31, 0.09, d * 0.55, shadow);
  }
}
function streets(box) {
  box(0, -20, 0, 210, 0.5, 210, 0x454b70);
  for (let i = -5; i <= 5; i++) {
    const p = i * 10;
    box(p, -19.71, -17, 9.98, 0.12, 12, 0x383e58);
    box(p, -19.7, -12, 10, 0.14, 0.15, cream);
    box(p, -19.7, -22, 10, 0.14, 0.15, cream);
    box(p, -19.7, -6, 10, 0.14, 0.12, 0x9c9ca8);
    for (const lane of [-14.8, -19.2]) box(p, -19.61, lane, 3, 0.12, 0.14, cream);
    const z = i % 2 ? -13.42 : -20.6;
    box(p + 2, -19.12, z, 3.5, 0.88, 1.53, i % 3 ? cream : 0xa03738);
    box(p + 2, -19.6, z, 3.64, 0.06, 1.63, 0x252740);
    for (const offset of [-1.1, 1.1]) box(p + 2 + offset, -19.38, z, 0.55, 0.55, 1.62, 0x29273b);
    box(p + 2, -18.47, z, 2.46, 0.52, 1.4, shadow);
    box(p + 2, -18.16, z, 2.1, 0.15, 1.45, 0xbaa7a3);
    for (const sign of [-1, 1]) box(p + 2 + (i % 2 ? 1.76 : -1.76), -19.17, z + sign * 0.52, 0.05, 0.2, 0.35, amber);
  }
}
const deckRise = 2.7;
function railway(base) {
  const box = (x, y, ...args) => base(x, y + deckRise, ...args);
  box(0, -7, -17, 234, 1.3, 4, 0x787087);
  for (const r of [-1, 1]) box(0, -6.24, -17 + r * 0.83, 234, 0.24, 0.14, shadow);
  for (let i = -78; i < 78; i++) box(i, -6.31, -17, 0.29, 0.11, 2.5, 0x60556e);
  box(0, -6.55, -14.95, 164, 0.25, 0.15, cream);
  for (let x = -80; x <= 80; x += 10) {
    box(x, -13 - deckRise * 0.5, -17, 1.7, 13.7 + deckRise, 2.7, 0x777392);
    box(x, -8, -17, 3, 0.8, 3.76, 0x79778c);
    box(x, -8.44, -17, 2.5, 0.22, 3.1, 0x564c70);
    box(x, -7.5, -15, 9.94, 0.26, 0.09, shadow);
    box(x, -6.89, -15, 9.94, 0.32, 0.16, 0xcdb59f);
    box(x, -4, -18.8, 0.16, 5, 0.2, shadow);
    box(x, -1.5, -17, 0.15, 0.15, 3.7, shadow);
  }
  box(0, -1.6, -17, 160, 0.05, 0.05, shadow);
}
function train(box) {
  for (let i = 0; i < 5; i++) {
    const x = i * 12;
    box(x, -5, -17, 11.8, 2.34, 2.3, 0xf4d5ac);
    box(x, -5.48, -17, 11.82, 0.46, 2.36, 0xdb4233);
    box(x, -3.88, -17, 11.8, 0.19, 2.39, cream);
    box(x, -4.63, -15.82, 11.71, 1.15, 0.11, shadow);
    box(x, -4.02, -15.8, 11.64, 0.13, 0.14, 0xdc4331);
    for (const offset of [-3, 3]) {
      box(x + offset, -3.61, -17, 3.5, 0.36, 1.63, 0xaca2a6);
      for (let k = -1; k <= 1; k++) box(x + offset + k, -3.42, -17, 0.76, 0.06, 1.29, shadow);
    }
    box(x, -6.22, -17, 10, 0.34, 2.1, shadow);
    for (const offset of [-3.9, 3.9]) {
      box(x + offset, -4.97, -15.76, 1.36, 2.12, 0.07, 0xada5a7);
      box(x + offset, -4.97, -15.69, 0.055, 2.13, 0.05, shadow);
      box(x + offset, -6, -15.74, 1.46, 0.08, 0.24, shadow);
    }
    for (let j = 0; j < 9; j++) {
      const wx = x - 5.2 + j * 1.3;
      box(wx, -4.61, -15.72, 1.04, 0.82, 0.08, (i + j) % 6 ? amber : 0x879299);
      if ((i + j) % 3 === 1) {
        box(wx + 0.16, -4.75, -15.65, 0.24, 0.29, 0.12, shadow);
        box(wx + 0.15, -4.94, -15.64, 0.46, 0.2, 0.1, shadow);
      }
    }
  }
  box(53.96, -4.58, -17, 0.16, 1.1, 2.2, shadow);
  for (const z of [-17.8, -16.2]) box(54, -5.48, z, 0.2, 0.32, 0.34, amber);
}
// Keep the rain beyond the two glazed walls. Both ends of each streak
// share a phase so wrapping never draws a line across the whole sky.
function shower(scene, rand) {
  const points = [];
  for (let i = 0; i < 3600; i++) {
    const x = rand() * 40 - 20,
      z = rand() * 40 - 20,
      y = rand() * 24;
    if (x < -10 || z < -7) points.push(x, y, z, x, y, z);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  const time = { value: 0 };
  const streaks = new T.LineSegments(
    g,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time },
      vertexShader: `uniform float time;
   void main(){
    float speed=7.+fract(position.x*3.)*4.;
    float y=mod(position.y-time*speed,24.)-9.+float(gl_VertexID%2)*.16;
    gl_Position=projectionMatrix*viewMatrix*vec4(position.x-y*.13,y,position.z,1.);
   }`,
      fragmentShader: `void main(){gl_FragColor=vec4(.85,.92,1.,.24);}`,
    }),
  );
  streaks.frustumCulled = false;
  streaks.raycast = () => {};
  scene.add(streaks);
  return (seconds, wet) => {
    time.value = seconds;
    streaks.visible = wet;
  };
}
export function skyline(scene) {
  let seed = 731;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rain = { value: 0 };
  dome(scene, rain, rand);
  const material = paint(rain);
  blocks(scene, material, (box) => {
    streets(box);
    for (let x = -80; x <= 80; x += 10) {
      for (let z = -80; z <= 80; z += 10) building(box, rand, x, z);
    }
    tower(box);
    railway(box);
  });
  const express = blocks(scene, material, train);
  express.position.y = deckRise;
  const fall = shower(scene, rand);
  return (seconds, wet) => {
    rain.value = wet ? 1 : 0;
    fall(seconds, wet);
    express.position.x = ((seconds * 6 + 118) % 266) - 160;
  };
}
