import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

import { basins, waterfall, nearWalk } from "./garden-plan.js";
import { banks, polygon } from "./garden-paths.js";

const waterline = -0.066;
const tau = 2 * Math.PI;
function underwater(c, r) {
  const cove = c.createRadialGradient(500, 256, 10, 500, 256, 497);
  cove.addColorStop(0, "#257578");
  cove.addColorStop(0.55, "#308780");
  cove.addColorStop(1, "#174143");
  c.fillStyle = cove;
  c.fillRect(0, 0, 1024, 512);
  for (let n = 0; n < 950; n++) {
    const x = r() * 1024,
      y = r() * 512,
      w = 2 + r() * 15;
    c.fillStyle = n % 2 ? "#0826392d" : "#b4dcc728";
    c.beginPath();
    c.ellipse(x, y, w, w * r(), r(), 0, tau);
    c.fill();
  }
}
function floats(c, r) {
  c.fillStyle = "#4e8ebb";
  c.fillRect(0, 0, 512, 512);
  for (let n = 0; n < 330; n++) {
    const x = r() * 512,
      y = r() * 512;
    c.fillStyle = n % 3 ? "#fcfff9" : "#27375e";
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + r() * 15, y - 2);
    c.lineTo(x + r() * 26, y + 1);
    c.closePath();
    c.fill();
  }
}
// Section the wet footprint at walking precision, omitting the swept
// width of the bridge. Landings stay open all the way across the bank.
function contain(g, bank) {
  const xs = bank.map((p) => p.x);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  for (let x = left + 0.09; x < right; x += 0.18) {
    const cuts = [];
    bank.forEach((a, i) => {
      const b = bank[(i + 1) % bank.length];
      if (a.x > x === b.x > x) return;
      cuts.push(a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x));
    });
    cuts.sort((a, b) => a - b);
    for (let j = 0; j < cuts.length; j += 2) column(g, x, cuts[j], cuts[j + 1]);
  }
}
function column(g, x, lo, hi) {
  let start;
  for (let z = lo; z < hi + 0.095; z += 0.09) {
    if (z < hi && !nearWalk(x, z, 0.08)) start ??= z;
    else if (start !== undefined) {
      g.block(x, (start + z) / 2, 0.18, z - start, 0, 0.03);
      start = undefined;
    }
  }
}
function shore(g, bank) {
  contain(g, bank);
  bank.forEach(({ x, z }, i) => {
    if (nearWalk(x, z, 0.2)) return;
    const a = bank[(i + 1) % bank.length],
      yaw = Math.atan2(z - a.z, a.x - x);
    const size = 0.24 + g.r() * 0.54;
    const c = [0x796f5e, 0x686760, 0x4c5454, 0x505756, 0x918773][i % 5];
    g.rock(x, 0.015, z, 0.48 + size * 0.65, size * 0.56, size, c, yaw, g.r() * 0.4, g.r() * 0.2);
    g.ao(x, z, size * 1.85, size * 1.45);
    if (i % 7 < 3) {
      g.grass(x, size * 0.35, z, size, size * 0.89, 1, 0xe1f0bc, yaw);
      g.grass(x, size * 0.28, z, size * 0.91, size * 0.76, 1, 0xeef7af, yaw + 1.7);
    }
  });
}
function lilies(g, lily, x, z) {
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4,
      r = Math.sqrt(i) * 0.221,
      s = 0.17 + g.r() * 0.26;
    const px = x + Math.cos(a) * r,
      pz = z + Math.sin(a) * r * 0.65;
    lily(px, waterline + 0.012 + g.r() * 0.007, pz, s, s, 1, i % 3 ? 0x83ab54 : 0x4b894c, a, -Math.PI / 2 + 0.09);
    if (i % 7 === 0) lotus(g, px, pz);
  }
}
function lotus(g, x, z) {
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    g.rock(
      x + Math.sin(a) * 0.051,
      waterline + 0.063,
      z + Math.cos(a) * 0.051,
      0.072,
      0.072,
      0.14,
      i % 2 ? 0xf8c5ca : 0xffece2,
      a,
      -0.52,
    );
  }
  g.rock(x, waterline + 0.08, z, 0.08, 0.075, 0.08, 0xffb731);
}
function shoal(g, { x, z }, id) {
  const pool = {
    x,
    z,
    feeding: 0,
    tx: 0,
    tz: 0,
    dx: 0,
    dz: 0,
    attraction: 0,
    width: id === 1 ? 1.82 : 2.32,
    depth: id === 1 ? 0.58 : 1.04,
  };
  const spots =
    id === 1
      ? [[0, 0.94, 3, 1.68]]
      : [
          [-Math.sign(x) * (Math.abs(x) - 2.65), 0, 1.55, 2.35],
          [0, -Math.sign(z) * 1.38, 4.6, 1.57],
        ];
  if (!id) spots.push([-0.29, -1.54, 4.5, 1.53]);
  for (const [dx, dz, w, d] of spots) {
    g.action({
      id: `koi${id}_${dx}_${dz}`,
      label: "Feed the koi",
      kind: "inspect",
      x: x + dx,
      y: 0.103,
      z: z + dz,
      w,
      h: 0.36,
      d,
      run() {
        pool.feeding = 1;
        pool.dx = dx * 0.79;
        pool.dz = dz * 0.75;
        g.sound("koi");
      },
    });
  }
  return pool;
}
function swim(p, t, i, draw) {
  const a = t * 0.31 + (i * tau) / 6 + Math.sin(t * 0.43 + i) * 0.18;
  const b = i * 2.4 + t * 0.92;
  const s = 0.85 + Math.sin(i * 6) * 0.17;
  const k = p.attraction;
  const w = p.width * (1 - k) + 0.43 * k,
    h = p.depth * (1 - k) + 0.33 * k;
  const x = p.x + k * p.tx + Math.cos(a) * w + Math.sin(b) * 0.13,
    z = p.z + k * p.tz + Math.sin(a) * h;
  const yaw = Math.atan2(-Math.sin(a) * w, Math.cos(a) * h);
  const sx = Math.sin(yaw),
    sz = Math.cos(yaw);
  const y = waterline - 0.075 + Math.sin(b) * 0.018;
  draw(x, y, z, 0.136 * s, 0.106 * s, 0.46 * s, i % 3 ? 0xffedd0 : 0xffae23, yaw);
  draw(x + sx * 0.08 * s, y + 0.025, z + sz * 0.08 * s, 0.133 * s, 0.095 * s, 0.154 * s, 0xff511b, yaw);
  draw(
    x - sx * 0.07 * s,
    y + 0.018,
    z - sz * 0.07 * s,
    0.107 * s,
    0.086 * s,
    0.104 * s,
    i % 2 ? 0x423d38 : 0xf9510d,
    yaw,
  );
  const tail = yaw + Math.sin(6 * t + i) * 0.69;
  draw(
    x - (sx * 0.19 + Math.sin(tail) * 0.064) * s,
    y,
    z - (sz * 0.19 + Math.cos(tail) * 0.064) * s,
    0.091 * s,
    0.027 * s,
    0.175 * s,
    0xffaf60,
    tail,
  );
}
function school(g, pools) {
  const mesh = new T.InstancedMesh(
    new T.IcosahedronGeometry(0.5, 1),
    new T.MeshLambertMaterial({ emissive: 0x442014 }),
    pools.length * 24,
  );
  mesh.frustumCulled = false;
  g.group.add(mesh);
  const pose = new T.Object3D(),
    tint = new T.Color();
  let n = 0;
  function draw(x, y, z, w, h, d, color, a) {
    pose.position.set(x, y, z);
    pose.rotation.y = a;
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    mesh.setMatrixAt(n, pose.matrix);
    mesh.setColorAt(n, tint.set(color));
    n++;
  }
  return ({ time, dt }) => {
    n = 0;
    pools.forEach((p, id) => {
      p.feeding = Math.max(0, p.feeding - dt * 0.13);
      p.tx = T.MathUtils.damp(p.tx, p.dx, 2.5, dt);
      p.tz = T.MathUtils.damp(p.tz, p.dz, 2.5, dt);
      p.attraction = T.MathUtils.damp(p.attraction, T.MathUtils.smoothstep(p.feeding, 0, 0.55), 1.4, dt);
      for (let i = 0; i < 6; i++) swim(p, time + id * 4, i, draw);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}
function ripples(g, pools) {
  const mesh = new T.InstancedMesh(
    new T.RingGeometry(0.91, 1, 22),
    new T.MeshBasicMaterial({ color: 0xc3fff7, transparent: true, opacity: 0.45, depthWrite: false }),
    128,
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  g.group.add(mesh);
  const pose = new T.Object3D();
  pose.rotation.x = -Math.PI / 2;
  const spots = Array.from({ length: 128 }, (_, i) => {
    const p = pools[i % pools.length];
    return { p, x: (g.r() - 0.5) * p.width * 2.15, z: (g.r() - 0.5) * p.depth * 2.35 };
  });
  return ({ time, rain }) => {
    mesh.count = Math.round(8 + 120 * rain);
    for (let i = 0; i < mesh.count; i++) {
      const { p, x, z } = spots[i],
        a = (i * 0.73 + time * (0.41 + rain)) % 1;
      const f = i < 8 ? p.attraction : 0;
      pose.position.set(p.x + x * (1 - f) + p.tx * f, waterline + 0.01, p.z + z * (1 - f) + p.tz * f);
      pose.scale.setScalar(0.014 + a * (i < 8 ? 0.36 : 0.135));
      pose.updateMatrix();
      mesh.setMatrixAt(i, pose.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}
// The sky sheen fades at steep angles so the approaching shoal stays visible.
function reflection(surface) {
  return new T.ShaderMaterial({
    uniforms: { surface: { value: surface }, time: { value: 0 }, night: { value: 0 } },
    transparent: true,
    depthWrite: false,
    vertexShader: `varying vec2 water;
 varying vec3 view;
 void main(){
   water = uv;
   vec4 world=modelMatrix*vec4(position,1.);
   view=cameraPosition-world.xyz;
   gl_Position=projectionMatrix*viewMatrix*world;
 }`,
    fragmentShader: `uniform float time,night;
 uniform sampler2D surface;
 varying vec2 water;
 varying vec3 view;
 void main(){
   vec3 eye=normalize(view);
   vec2 uv=water*vec2(1.9,2.4);
   float warp=sin(uv.y*41.+time*1.16)*.012;
   vec3 a=texture2D(surface,uv+vec2(warp+time*.019,0.)).rgb;
   vec3 b=texture2D(surface,uv*1.4+vec2(-time*.034,warp*.6)).rgb;
   float edge=pow(1.-abs(eye.y),3.);
   vec3 color=mix(a*.84+b*.46,vec3(1.,.88,.7),edge*.45);
   color*=mix(vec3(1.),vec3(.22,.28,.56),night);
   gl_FragColor=vec4(color,.19+.52*edge+.14*smoothstep(.36,.7,a.g));
   #include <colorspace_fragment>
 }`,
  });
}
function hollow(bank, id) {
  const { x, z } = basins[id];
  const floor = new T.ShapeGeometry(polygon(bank));
  const uv = floor.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - x) / 9, 0.5 + (uv.getY(i) + z) / 6);
  floor.rotateX(-Math.PI / 2);
  const wall = [];
  bank.forEach((a, i) => {
    const b = bank[(i + 1) % bank.length];
    const top = (p) => [p.x, -0.019, p.z],
      base = (p) => [p.x, -0.257, p.z];
    wall.push(...top(a), ...top(b), ...base(a), ...top(b), ...base(b), ...base(a));
  });
  return { floor, wall };
}
function channels(g, bed, sheen) {
  const cuts = banks.map(hollow);
  const floor = T.mergeGeometries(cuts.map((c) => c.floor)),
    wall = cuts.flatMap((c) => c.wall);
  const basin = new T.Mesh(floor, bed),
    water = new T.Mesh(floor, sheen);
  water.position.y = waterline;
  basin.position.y = -0.257;
  basin.receiveShadow = true;
  g.group.add(basin, water);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(wall, 3));
  const rim = new T.Mesh(geometry, new T.MeshBasicMaterial({ side: T.DoubleSide, color: 0x32464a }));
  g.group.add(rim);
}
export function ponds(g) {
  const surface = paint(512, 512, (c) => floats(c, g.r));
  const bed = new T.MeshLambertMaterial({ map: paint(1024, 512, (c) => underwater(c, g.r)), emissive: 0x063133 });
  const sheen = reflection(surface);
  channels(g, bed, sheen);
  const lily = g.form(new T.CircleGeometry(0.5, 15, 0, 5.85), new T.MeshLambertMaterial({ side: T.DoubleSide }), false);
  const pools = basins.map((p, i) => {
    const bank = banks[i];

    shore(g, bank);
    return shoal(g, p, i);
  });
  for (const [x, z] of [
    [-8.17, -3],
    [-4.25, -5.17],
    [-14.93, -6.18],
    [8.24, -3.35],
    [6.8, 2.76],
    [-7.63, 4.93],
  ])
    lilies(g, lily, x, z);
  const fish = school(g, pools),
    rain = ripples(g, pools),
    falls = cascade(g);
  return (frame) => {
    sheen.uniforms.time.value = frame.time;
    sheen.uniforms.night.value = frame.night;
    fish(frame);
    rain(frame);
    falls(frame.time);
  };
}

// An undercut shelf of basalt. Several curtains of different thickness
// break over its lip and throw little flashes of spray into the pool.
function cascade(g) {
  const { x, z } = waterfall;
  for (const [u, v, w, h] of [
    [0, -0.69, 2.32, 1.8],
    [-1, -0.4, 0.94, 2.28],
    [0.92, -0.39, 0.86, 1.65],
    [-1.3, 0.07, 1, 0.83],
    [1.44, -0.18, 1.2, 0.59],
  ]) {
    g.block(x + u, z + v, w * 0.74, 0.78, 0, h);
    g.rock(x + u, h * 0.42, z + v, w * 1.18, h * 1.4, 1.58, 0x515555, 0.4, 0.08, 0.08);
    for (let j = 0; j < 7; j++)
      g.green(x + u + (g.r() - 0.5) * w * 0.62, h * 0.93 + g.r() * 0.29, z + v, 0.95, 0.55, 1, 0xb8da9d, j, 0.73);
  }
  g.rock(x, 1.02, z - 0.23, 2.18, 0.34, 1.13, 0x61635a, 0.12, 0.05);
  const map = paint(256, 512, (c) => {
    c.fillStyle = "#70c8c7";
    c.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 244; i++) {
      c.fillStyle = i % 3 ? "#e4ffff66" : "#3f9eab44";
      c.fillRect(g.r() * 256, g.r() * 642 - 130, 1 + g.r() * 6, 12 + g.r() * 123);
    }
  });
  const sheet = new T.PlaneGeometry(1, 1, 1, 10);
  const pos = sheet.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const time = 0.5 - pos.getY(i);
    pos.setXYZ(i, pos.getX(i) * (1 - time * 0.13), 1 - time * time, time);
  }
  sheet.computeVertexNormals();
  const curtain = g.form(sheet, new T.MeshLambertMaterial({ map, side: T.DoubleSide, emissive: 0x3b696d }), false);
  for (let i = 0; i < 20; i++) {
    const px = x - 0.67 + i * 0.071,
      pz = z - 0.12 + g.r() * 0.08;
    const span = 0.74 + g.r() * 0.18;
    curtain(px, -0.085, pz, 0.047 + g.r() * 0.085, 1.36 + g.r() * 0.04, span, i % 3 ? 0xffffff : 0xc1f3f5);
    for (let j = 0; j < 4; j++)
      g.rock(px, g.r() * 0.05, pz + span + g.r() * 0.23, 0.166, 0.123, 0.19, j % 2 ? 0xf3fffc : 0x82d4d9, g.r() * 4);
  }
  const mist = new T.InstancedMesh(
    new T.OctahedronGeometry(),
    new T.MeshLambertMaterial({ color: 0xf8fffd, emissive: 0x52868d }),
    54,
  );
  g.group.add(mist);
  const pose = new T.Object3D();
  return (t) => {
    map.offset.y = t * 1.52;
    for (let i = 0; i < mist.count; i++) {
      const f = (i * 0.767 + t * (1.4 + 0.36 * Math.sin(i))) % 1;
      const h = (0.48 + 0.29 * Math.sin(i * 2.39)) * f * (1 - f);
      pose.position.set(x + 0.69 * Math.sin(i * 1.3) + f * 0.08, h, z + 0.64 + f * (0.43 + 0.24 * Math.cos(i)));
      pose.scale.setScalar(0.008 + 0.025 * (1 - f));
      pose.updateMatrix();
      mist.setMatrixAt(i, pose.matrix);
    }
    mist.instanceMatrix.needsUpdate = true;
  };
}
