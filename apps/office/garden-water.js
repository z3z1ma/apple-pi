import * as T from "./graphics.js";
import { paint } from "./garden-art.js";

const waterline = 0.202;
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
function shore(g, x, z) {
  for (const i of [-1, 1]) {
    g.box(x, 0.133, z + 2 * i, 7.14, 0.266, 0.17, 0x76776a);
    g.box(x + 3.5 * i, 0.133, z, 0.17, 0.266, 4, 0x76776a);
  }
  for (let i = 0; i < 22; i++) {
    const s = 0.23 + g.r() * 0.52,
      dx = x + (g.r() * 5 - 2.4),
      dz = z + Math.sign(z) * (1.5 + g.r() * 0.59);
    g.rock(dx, 0.23, dz, s * 1.8, s, s, i % 2 ? 0x7d7d68 : 0x534e4c, g.r() * 3, g.r() * 0.41);
    g.grass(dx, 0.47, dz, s * 1.3, s * 1.33, 1, 0xe6f9b8, g.r() * 4);
  }
  for (let i = 0; i < 22; i++) {
    const a = g.r() * tau,
      dx = x + Math.sign(x) * (1.99 + Math.cos(a) * g.r() * 1.2),
      dz = z + Math.sin(a) * g.r() * 1.3,
      s = 0.14 + g.r() * 0.42;
    g.rock(dx, waterline + 0.01, dz, s, 0.036, s, i % 2 ? 0x80a64e : 0x538959, a);
    if (i % 5 === 0) lotus(g, dx, dz);
  }
}
function lotus(g, x, z) {
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    g.rock(
      x + Math.sin(a) * 0.051,
      0.259,
      z + Math.cos(a) * 0.051,
      0.072,
      0.072,
      0.14,
      i % 2 ? 0xf8c5ca : 0xffece2,
      a,
      -0.52,
    );
  }
  g.rock(x, 0.28, z, 0.08, 0.075, 0.08, 0xffb731);
}
function shoal(g, x, z) {
  const pool = { x, z, feeding: 0, tx: 0, tz: 0, dx: 0, dz: 0, attraction: 0 };
  g.block(x, z, 7.22, 4.26, 0, 0.66);
  shore(g, x, z);
  for (const [dx, dz, w, d] of [
    [-Math.sign(x) * 3, 0, 1.25, 3.95],
    [0, -Math.sign(z) * 1.51, 4.5, 1.12],
  ]) {
    g.action({
      id: `koi${x}_${z}_${dx}`,
      label: "Feed the koi",
      kind: "inspect",
      x: x + dx,
      y: 0.31,
      z: z + dz,
      w,
      h: 0.58,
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
  const w = 2.4 - 1.97 * k,
    h = 1.07 - 0.74 * k;
  const x = p.x + k * p.tx + Math.cos(a) * w + Math.sin(b) * 0.13,
    z = p.z + k * p.tz + Math.sin(a) * h;
  const yaw = Math.atan2(-Math.sin(a) * w, Math.cos(a) * h);
  const sx = Math.sin(yaw),
    sz = Math.cos(yaw);
  const y = 0.126 + Math.sin(b) * 0.018;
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
  const spots = Array.from({ length: 128 }, (_, i) => ({ p: pools[i % 4], x: g.r() * 6 - 3, z: g.r() * 3 - 1.5 }));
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
   vec4 world=modelMatrix*instanceMatrix*vec4(position,1.);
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
export function ponds(g) {
  const surface = paint(512, 512, (c) => floats(c, g.r));
  const bed = g.form(
    new T.PlaneGeometry(),
    new T.MeshLambertMaterial({ map: paint(1024, 512, (c) => underwater(c, g.r)), emissive: 0x063133 }),
    false,
  );
  const sheen = reflection(surface);
  const water = g.form(new T.PlaneGeometry(), sheen, false, false);
  const pools = [];
  for (const x of [-5.5, 5.5])
    for (const z of [-4.35, 4.35]) {
      pools.push(shoal(g, x, z));
      water(x, waterline, z, 7, 4, 1, 0xffffff, 0, -Math.PI / 2);
      bed(x, 0.03, z, 7, 4, 1, 0xffffff, 0, -Math.PI / 2);
    }
  const fish = school(g, pools),
    rain = ripples(g, pools);
  return (frame) => {
    sheen.uniforms.time.value = frame.time;
    sheen.uniforms.night.value = frame.night;
    fish(frame);
    rain(frame);
  };
}
