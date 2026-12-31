import * as T from "./graphics.js";
import { coast, seaY } from "./shore-plan.js";
import { breaker } from "./ocean-wave.js";
import { pier, breakwater, harborLights } from "./harbor-plan.js";

// R: distance from a hard edge. G: cover cast by the timber deck.
// B: distance from the nearest lantern, to sample on the reflected ray.
const width = 512,
  height = 256,
  step = 160 / width;
function encode(d) {
  return Math.max(0, Math.min(255, 32 * d));
}
function stamp(data, channel, x, z, w, h, distance) {
  const u = (x + 72) / step - 0.5,
    v = (z - 52) / step - 0.5;
  const m = (w + 8) / step,
    n = (h + 8) / step;
  for (let j = Math.max(0, Math.floor(v - n)); j <= Math.min(height - 1, v + n); j++) {
    for (let i = Math.max(0, Math.floor(u - m)); i <= Math.min(width - 1, u + m); i++) {
      const k = 4 * (j * width + i) + channel;
      const d = distance(step * (i - u), step * (j - v));
      data[k] = Math.min(data[k], encode(d));
    }
  }
}
function shoal(data, x, z, r, channel = 0) {
  stamp(data, channel, x, z, r, r, (u, v) => Math.sqrt(u * u + v * v) - r);
}
function footprint(data, boxes, timber) {
  const pad = timber ? 0 : 0.75;
  for (const [a, b, c, d] of boxes) {
    const w = (b - a) / 2 + pad,
      h = (d - c) / 2 + pad;
    stamp(data, timber ? 1 : 0, (a + b) / 2, (c + d) / 2, w, h, (u, v) => Math.max(Math.abs(u) - w, Math.abs(v) - h));
    // Only the piles turn the sea to foam.
    if (!timber) continue;
    const n = Math.max(1, Math.round((d - c - 1) / 3));
    for (const x of [a + 0.25, b - 0.25])
      for (let i = 0; i <= n; i++) shoal(data, x, c + 0.5 + ((d - c - 1) * i) / n, 0.16);
  }
}
function chart() {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width; i++) {
    const z0 = coast((i + 0.5) * step - 72);
    for (let j = 0; j < height; j++) data[4 * (j * width + i)] = encode((j + 0.5) * step + 52 - z0);
  }
  footprint(data, breakwater, false);
  footprint(data, pier, true);
  for (const [x, z] of harborLights) shoal(data, x, z, 0, 2);
  const tex = new T.DataTexture(data, width, height);
  tex.magFilter = tex.minFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Slanted bedding planes, wet dark bases, bleached upper faces.
function schist() {
  const geo = new T.IcosahedronGeometry(0.5, 1);
  const p = geo.attributes.position,
    colors = [];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const a = Math.min(0.29, y) + x * 0.19 + 0.048 * Math.cos(9 * z + 5 * x);
    p.setXYZ(i, x + z * 0.24 - y * 0.16, a, z + x * 0.12);
    const t = 0.62 + 0.36 * Math.tanh(a * 7);
    colors.push(t * 0.96, t, Math.min(1, t + 0.07));
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}
export const reefs = [
  [-45, 89, 3.5],
  [-43, 103, 2.5],
  [-20, 94, 2.9],
  [-16, 96, 1.9],
  [-10, 86, 1.5],
  [5, 89, 2.8],
  [8, 90, 2],
  [34, 96, 3.25],
  [36, 94, 1.6],
  [52, 91, 2.4],
  [58, 94, 4.2],
  [59, 109, 2.8],
];
export function reef(g, random) {
  const map = chart();
  const stone = g.form(schist(), new T.MeshLambertMaterial({ vertexColors: true, flatShading: true }), false);
  const slate = [0x627480, 0x776558, 0x536370, 0x867b6d, 0x727c7f];
  for (const [x, z, w] of reefs) {
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4,
        s = w * (i === 0 ? 1 : 0.16 + 0.48 * random()),
        r = i === 0 ? 0 : w * (0.3 + random() * 0.61);
      const u = x + Math.cos(a) * r,
        v = z + Math.sin(a) * r * 0.74;
      stone(
        u,
        seaY - 0.03,
        v,
        s * 1.45,
        s * (0.88 + random() * 0.89),
        s,
        slate[Math.floor(random() * slate.length)],
        0.38 * random(),
        random() * 0.42 - 0.21,
        0.21 * random(),
      );
      shoal(map.image.data, u, v, s * 0.49);
    }
  }
  return map;
}

// A fan of spindrift on the seaward faces as the leading swell hits.
// Each droplet travels a ballistic arc, then rests under the surface.
export function breakers(group, uniforms, r) {
  const geo = new T.InstancedBufferGeometry();
  const card = new T.PlaneGeometry();
  geo.index = card.index;
  geo.setAttribute("position", card.attributes.position);
  const src = [],
    speed = [];
  for (const [x, z, w] of reefs) {
    for (let i = 0; i < 72; i++) {
      const a = 4.1 * (r() - 0.5),
        s = Math.sin(a),
        c = Math.cos(a);
      const u = x + w * 0.77 * s,
        v = z + w * 0.53 * c;
      src.push(u, seaY, v, 0.06 + 0.12 * r());
      speed.push(s * (0.6 + 1.2 * r()), 1.6 + 3.4 * r(), c * (0.4 + r()) - 0.4, r() * 0.9);
    }
  }
  geo.setAttribute("src", new T.InstancedBufferAttribute(new Float32Array(src), 4));
  geo.setAttribute("speed", new T.InstancedBufferAttribute(new Float32Array(speed), 4));
  geo.instanceCount = src.length / 4;
  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `uniform float time,rain;
 ${breaker}
 attribute vec4 speed,src;
 varying vec2 at;
 void main(){
 float age=mod(phaseAt(src.xz)-.57-speed.w,6.283185)/rate;
 vec3 p=src.xyz+age*speed.xyz*(1.+.24*rain);
 p.y-=4.905*age*age;
 vec4 v=modelViewMatrix*vec4(p,1.);
 v.xy+=position.xy*src.w*(1.-smoothstep(.05,1.4,age));
 at=position.xy;
 gl_Position=projectionMatrix*v;
 }`,
    fragmentShader: `varying vec2 at;uniform float night,rain;
 void main(){
 vec3 ink=mix(vec3(.9,1.,1.),vec3(.4,.71,.84),night);
 gl_FragColor=vec4(ink*(1.-.21*rain),.9*(1.-smoothstep(.035,.25,dot(at,at))));
 }`,
  });
  const mist = new T.Mesh(geo, mat);
  mist.raycast = () => {};
  geo.boundingSphere = new T.Sphere(new T.Vector3(6, 0, 100), 66);
  group.add(mist);
}
