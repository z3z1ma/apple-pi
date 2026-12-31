import { curvature } from "./voyage-sky.js";
import * as T from "./graphics.js";

// Beyond the climb, a second summit and the forest on the far bank of
// the canal. The pagoda shares one sheet of geometry with the hills.
const templeX = -57,
  templeZ = -189,
  terrace = 42;
const { smoothstep, lerp } = T.MathUtils;
function hill(x, z) {
  if (x > 68 && z > 32) {
    const bluff = Math.hypot((x - 86) * 0.83, z - 64);
    return (26 + 2 * Math.cos(x * 0.38)) * (1 - smoothstep(bluff, 7, 23)) - 1.5;
  }
  const west = smoothstep(-x, 86, 158);
  const north = smoothstep(-z, 133, 197);
  const basin = smoothstep(-z, 81, 114) * smoothstep(-x, 48, 115);
  const east = 1 - smoothstep(x, 16, 71);
  const ripple =
    7 * Math.sin(0.059 * x + 0.064 * z) + 4 * Math.sin(0.13 * z - 0.031 * x) + 2 * Math.cos(0.16 * x + 0.17 * z);
  const ridge = Math.max(Math.max(west, basin, north) * east, smoothstep(-z, 196, 243));
  // A saddle on the axis of the promenade's moon gate frames the snowcap
  // from the water as well as from the lookout.
  const saddle = smoothstep(Math.abs(z), 9, 79);
  const crest = lerp(5, 17 + 14 * west + 17 * north + ripple, saddle);
  const summit = Math.hypot(x - templeX, z - templeZ);
  return lerp(terrace - 1, ridge * crest * (1 - smoothstep(z, 64, 83)) - 1.5, smoothstep(summit, 13, 40));
}
function forest(quad, bush, rand) {
  const knot = (x, z) => [x, hill(x, z), z];
  for (let z = -256; z < 96; z += 8) {
    for (let x = -208; x < 200; x += 8) {
      const a = knot(x, z),
        b = knot(x + 8, z),
        c = knot(x + 8, z + 8),
        d = knot(x, z + 8);
      if (Math.max(a[1], b[1], c[1], d[1]) < 0) continue;
      quad(a, b, c, d, rand() < 0.5 ? 0x366060 : 0x335b53);
      const count = x < -160 || z < -219 ? 1 : 3;
      understory(a, b, c, d, bush, rand, count);
    }
  }
}
function crossesQuay(x, z, size) {
  // Leave whole tree cards, not just their roots, beyond the quayside rail.
  return z > 36 && x > 0 && x - size * 0.75 < 60.5;
}
function understory(a, b, c, d, bush, rand, count) {
  for (let j = 0; j < count; j++) {
    const u = rand(),
      v = rand(),
      x = a[0] + 8 * u,
      z = a[2] + 8 * v;
    const y = a[1] * (1 - Math.max(u, v)) + (u > v ? b : d)[1] * Math.abs(u - v) + c[1] * Math.min(u, v);
    if (y < 0 || Math.max(Math.abs(x - templeX), Math.abs(z - templeZ)) < 10) continue;
    const clearing = smoothstep(Math.hypot(x - templeX, z - templeZ), 9, 25);
    const size = (5.8 + rand() * 5.2) * (0.39 + 0.61 * clearing);
    const kind = rand() < 0.45 ? 1 : rand() < 0.12 ? 3 : 2;
    if (crossesQuay(x, z, size)) continue;
    bush(
      x,
      y + size * 0.41,
      z,
      size * (kind === 1 ? 0.78 : 1.5),
      size * 1.47,
      kind,
      rand() < 0.49 ? 0x669eb8 : 0x96b1bf,
    );
  }
}
const tile = 0x233747,
  rim = 0x556372,
  vermilion = 0xc93621,
  gold = 0xffb52c,
  paper = 0xfff0aa;
function roof(quad, r, y, top) {
  // Sweep the eaves up at the hips. The last roof comes to a point;
  // the others die into the square gallery of the storey above.
  for (let i = 0; i < 4; i++) {
    const facing = i % 2 === 0 ? 1 : -1;
    const corner = (t, w, h) => {
      const u = t * w,
        v = w * (i < 2 ? 1 : -1);
      const lift = 0.83 * t ** 4 * (w / r) ** 2;
      return facing > 0 ? [u, y + h + lift, v] : [v, y + h + lift, u];
    };
    for (let k = -5; k < 5; k++) {
      const strip = (u, h, v, q, color) =>
        quad(corner(k / 5, u, h), corner((k + 1) / 5, u, h), corner((k + 1) / 5, v, q), corner(k / 5, v, q), color);
      strip(0.5 * r, -0.46, r, -0.18, 0x7f1920);
      strip(r, -0.18, r, 0.14, rim);
      strip(r, 0.14, r * 0.72, 0.6, tile);
      strip(r * 0.72, 0.6, top ? 0.04 : r * 0.4, top ? 3.68 : 1.91, tile);
    }
  }
}
function gallery(box, quad, r, y) {
  box(0, y, 0, r * 1.42, 0.33, r * 1.42, vermilion);
  box(0, y + 1.85, 0, r, 3.8, r, vermilion);
  for (const s of [-1, 1]) {
    box(0, y + 0.86, s * r * 0.68, r * 1.4, 0.16, 0.12, vermilion);
    box(s * r * 0.68, y + 0.86, 0, 0.12, 0.16, r * 1.4, vermilion);
    for (let i = -2; i <= 2; i++) {
      const a = (i * 0.19 - 0.067) * r,
        b = (i * 0.19 + 0.067) * r,
        z = s * (r * 0.5 + 0.13);
      quad([a, y + 0.93, z], [b, y + 0.93, z], [b, y + 2.32, z], [a, y + 2.32, z], paper);
      quad([z, y + 0.93, a], [z, y + 0.93, b], [z, y + 2.32, b], [z, y + 2.32, a], paper);
      box(i * r * 0.34, y + 0.53, s * r * 0.68, 0.17, 1.07, 0.17, gold);
      if (Math.abs(i) < 2) box(s * r * 0.68, y + 0.53, i * r * 0.34, 0.17, 1.07, 0.17, gold);
    }
  }
}
function pagoda(quad) {
  const local = (a, b, c, d, tone) => {
    const world = ([x, y, z]) => [x + templeX, y + terrace, z + templeZ];
    quad(world(a), world(b), world(c), world(d), tone);
  };
  function box(x, y, z, w, h, d, tone) {
    const edge = (i, j, k) => [x + i * w * 0.5, y + j * h * 0.5, z + k * d * 0.5];
    for (const s of [-1, 1]) {
      local(edge(-1, -1, s), edge(1, -1, s), edge(1, 1, s), edge(-1, 1, s), tone);
      local(edge(s, -1, -1), edge(s, -1, 1), edge(s, 1, 1), edge(s, 1, -1), tone);
      local(edge(-1, s, -1), edge(1, s, -1), edge(1, s, 1), edge(-1, s, 1), tone);
    }
  }
  box(0, -2.41, 0, 18, 4.72, 18, 0x62565e);
  box(0, -0.2, 0, 18.5, 0.4, 18.5, 0xb19d88);
  for (let i = 0; i < 5; i++) {
    const y = i * 4.9,
      r = 9 - i * 0.79;
    gallery(box, local, r, y);
    roof(local, r, y + 3.52, i === 4);
  }
  box(0, 29.45, 0, 0.41, 7.9, 0.41, gold);
  for (let i = 0; i < 9; i++) {
    const w = 1.76 - 0.118 * i;
    box(0, 27.3 + i * 0.53, 0, w, 0.19, w, gold);
  }
  box(0, 33.5, 0, 0.68, 0.86, 0.68, gold);
}
// Columns taper at the water line, with a hard shelf of stone below
// the pine crowns. Only the outer rocks rise above the sea routes.
function island(quad, bush, rand, x, z, r, h) {
  const rim = Array.from({ length: 21 }, (_, i) => {
    const a = (i * Math.PI * 2) / 21,
      w = r * (0.77 + 0.26 * rand());
    return [w * Math.cos(a), w * Math.sin(a) * 0.68, 0.88 + 0.17 * Math.sin(3 * a) + 0.15 * rand(), rand()];
  });
  const ring = (scale, t, y) => rim.map(([u, v, l]) => [x + u * scale + t * r * 0.25, y + h * t * l, z + v * scale]);
  let previous = ring(1, 0, -3);
  for (const [scale, level, tone] of [
    [0.91, 0.12, 0x353951],
    [0.77, 0.24, 0x454456],
    [0.64, 0.78, 0x344256],
    [0.55, 0.82, 0x242f44],
    [0.43, 0.94, 0x184250],
    [0, 1, 0x20535b],
  ]) {
    const current = ring(scale, level, 0);
    for (let i = 0; i < 21; i++) {
      const n = (i + 1) % 21;
      const shade = Math.floor(16 * rim[i][3]);
      quad(previous[i], previous[n], current[n], current[i], tone + shade * 0x020201);
      if (scale !== 0.43) continue;
      const [u, y, v] = current[i],
        s = 1.4 + rand() * Math.min(4.4, r * 0.35);
      bush(u, y + s * 0.27, v, s * 1.36, s * 1.64, rand() < 0.6 ? 1 : 2, 0x528092);
    }
    previous = current;
  }
}
// Weather the ruler-straight edges of the city foundations. Render both
// banks in the existing terrain and tree passes, not one mesh per rock.
function bluffs(quad, bush, rand, sign) {
  let last;
  for (let i = 0; i <= 82; i++) {
    const x = (78 + i * 2.7) * sign,
      z = 84 + 2 * Math.cos(i * 0.51) + rand() * 2.7;
    const end = 1 - smoothstep(i, 70, 82);
    const h = (2.5 + 2 * Math.sin(i * 0.34) + 1.86 * rand()) * (1 + smoothstep(i, 24, 72)) * end - 2 * (1 - end);
    const section = [
      [x, -2.1, z + 3],
      [x, h * 0.23, z + 1.5],
      [x, h * 0.93, z - 0.2],
      [x, h, z - 1.38],
      [x, -1, 68],
    ];
    if (last)
      for (let j = 0; j < 4; j++) {
        const ink = [0x303447, 0x4c4953, 0x656458, 0x39504c][j] + Math.floor(rand() * 10) * 0x020201;
        quad(last[j], section[j], section[j + 1], last[j + 1], ink);
      }
    const s = (2.8 + rand() * 4.8) * end;
    bush(x, h + s * 0.31, z - 2.5, s * 1.16, s * 1.64, rand() < 0.63 ? 1 : 2, 0x74a8a5);
    last = section;
  }
}
const vertexShader = `${curvature}
attribute vec3 ink;
varying vec3 color;
uniform float dusk,rain,night;
void main(){
 float d=distance(position,cameraPosition);
 float dark=smoothstep(.44,.99,night);
 float warm=dusk*(1.-rain);
 bool lamp=ink.r>.99;
 bool building=ink.r>.5;
 vec3 fog=mix(vec3(.93,.77,.76),vec3(.76,.388,.54),warm);
 fog=mix(fog,vec3(.62,.68,.76),rain);
 fog=mix(fog,vec3(.15,.214,.386),dark);
 vec3 day=ink*mix(vec3(1.),vec3(1.12,.7,.65),warm);
 vec3 nightInk=ink*vec3(.26,.23,.31)+vec3(.012,.014,.078);
 if(lamp)nightInk=vec3(1.,.64,.18);
 float mist=smoothstep(10.,183.,d)*(building?.48:.74);
 if(!building)mist+=(1.-mist)*.34*(1.-smoothstep(3.,28.,position.y));
 mist+=(1.-mist)*rain*smoothstep(.0,177.,d)*.86;
 color=mix(mix(day,nightInk,dark),fog,mist);
 vec3 p=position;
 p.y-=horizonDrop(distance(p.xz,cameraPosition.xz));
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;
export function foothills(group, weather, bush, rand) {
  const points = [],
    ink = [];
  function quad(a, b, c, d, col) {
    points.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) ink.push((col >> 16) & 255, (col >> 8) & 255, col & 255);
  }
  forest(quad, bush, rand);
  pagoda(quad);
  for (const s of [-1, 1]) bluffs(quad, bush, rand, s);
  for (const [x, z, r, h] of [
    [-371, 133, 54, 32],
    [-349, 151, 26, 48],
    [-336, 180, 17, 17],
    [-431, 315, 91, 68],
    [-398, 374, 51, 27],
    [-379, 391, 32, 42],
    [391, 212, 54, 48],
    [372, 244, 25, 29],
    [352, 262, 13, 11],
    [424, 461, 85, 28],
    [380, 448, 48, 56],
    [352, 416, 27, 13],
    [-195, 666, 80, 38],
    [-164, 642, 41, 52],
    [-121, 631, 20, 17],
    [252, 730, 118, 112],
    [188, 691, 65, 53],
    [149, 675, 24, 18],
    [85, 683, 14, 15],
  ])
    island(quad, bush, rand, x, z, r, h);
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geo.setAttribute("ink", new T.Uint8BufferAttribute(ink, 3, true));
  const mesh = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      uniforms: weather,
      side: T.DoubleSide,
      vertexShader,
      fragmentShader: `varying vec3 color;void main(){ gl_FragColor=vec4(color,1.);}`,
    }),
  );
  mesh.raycast = () => {};
  group.add(mesh);
}
