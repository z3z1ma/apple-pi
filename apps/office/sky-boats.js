import { ferryDeck, steeringWheel } from "./ferry-deck.js";
import * as T from "./graphics.js";
import { place, mesh, box, beam, panel } from "./architecture-kit.js";
import { batch } from "./batch.js";
const phases = [0.86, 0.5, 0.02, 1.405];
const pi = Math.PI,
  water = -0.186;
export function scullPhase(time) {
  return (time * 1.26 + 8) * 1.61;
}
// Average a short length of rail around the keel. Integrate straight
// and circular portions separately. The tangent is the chord between
// the endpoints: steering eases in with no kick entering a hairpin.
function bend(q) {
  const half = 1.32,
    span = half * 2;
  if (q <= -half) return { width: 4, run: q, angle: 0, rate: 1, turn: 0 };
  const a = Math.max(0, q - half) / 4,
    b = (q + half) / 4,
    straight = Math.max(0, half - q),
    dx = 4 * (Math.cos(a) - Math.cos(b)),
    dz = 4 * (Math.sin(b) - Math.sin(a)) + straight;
  return {
    width: (4 * dz) / span,
    run: (4 * dx - (straight * straight) / 2) / span,
    angle: Math.atan2(dx, dz),
    turn: 1 - straight / span,
    rate: Math.hypot(dx, dz) / span,
  };
}
export const ferryPeriod = 98;
export function boatPosition(time, index = 0) {
  const cycle = (time * 2) / ferryPeriod + phases[index],
    lap = Math.floor(cycle),
    side = lap % 2 === 0 ? 1 : -1,
    phase = cycle - lap,
    length = 88 + pi * 4,
    t = 2 * pi * phase,
    s = (phase - 0.5 - (0.36 * Math.sin(t)) / (2 * pi)) * length,
    { width, run, angle, rate, turn } = bend(Math.abs(s) - 44);
  return {
    x: -58.7 + side * width,
    z: side * Math.sign(s) * (44 + run),
    yaw: -lap * pi - Math.sign(s) * angle,
    turn,
    speed: ((1 - 0.36 * Math.cos(t)) * length * rate * 2) / ferryPeriod,
  };
}
// A passenger's eye follows the deck, but not its pitch or roll. Keep
// this launch heavier than the little market boats even when unoccupied.
export function ferryMotion(time) {
  const boat = boatPosition(time),
    u = time * 1.26;
  return {
    ...boat,
    y: water + 0.014 * Math.sin(1.81 * u),
    trim: 0.005 * Math.cos(u * 0.93) - boat.speed * 0.002,
    roll: 0.009 * Math.sin(u) + 0.004 * Math.cos(u * 1.89),
  };
}
// Line work stays crisp after merging. A full red channel is reserved for
// illuminated paper and glass; the rest takes its colour from the same
// sun path as the water. Pennants use a full blue channel, free at the tip.
const paint = `uniform vec3 solar;
uniform float time,night,dusk,rain;
varying vec3 pigment;
varying vec3 grain;
void main(){
  vec3 p=position;
  if(color.b>.999) p.x+=.093*sin(13.*p.z+time*4.4)*smoothstep(2.84,3.45,-p.z);
  vec4 world=modelMatrix*vec4(p,1.);
  vec3 n=normalize(mat3(modelMatrix)*normal);
  vec3 dye=pow(color,vec3(.455));
  if(color.b>.999){
    dye=mix(vec3(.096,.238,.319),vec3(.795,.186,.124),step(.15,color.r));
    if(color.g>.9)dye=vec3(1.,.854,.576);
  }
  if(color.b>.999)n=vec3(0.,1.,0.);
  float sun=max(dot(n,solar),0.)*(1.-rain);
  float dark=smoothstep(.46,.97,night);
  vec3 light=vec3(.836,.791,.841)+n.y*.136+sun*vec3(.38,.32,.21);
  light=mix(light,light*vec3(1.17,.78,.72),dusk*(1.-rain));
  vec3 tone=dye*mix(light,vec3(.337,.405,.594)+.09*n.y,dark);
  vec3 viewDir=normalize(cameraPosition-world.xyz);
  // Narrow glints down the spun brass fittings. A green channel at
  // full intensity is reserved for the starboard running light.
  float metal=step(.68,dye.r)*step(.53,dye.g)*(1.-step(.55,dye.b))*(1.-step(.999,color.r));
  float glint=pow(max(0.,dot(n,normalize(viewDir+solar))),14.);
  tone+=metal*vec3(.46,.36,.20)*(glint*(1.-dark)+.14);
  float timber=step(.31,dye.r)*(1.-step(.52,dye.g))*step(1.37*dye.g,dye.r)*(1.-step(.97,color.r));
  grain=vec3(p.x+p.z,p.y+p.z*.31,timber*(1.-smoothstep(2.,6.,distance(cameraPosition,world.xyz))));
  float lamps=.16+.84*smoothstep(0.,.58,night)+.16*rain;
  if(color.r>.999 || (color.g>.981 && color.b<.8)) tone=mix(tone,dye*vec3(1.13,1.,.97),min(1.,lamps));
  float reflected=.37*lamps*max(0.,1.-abs(position.y-.81)*1.6);
  tone+=reflected*vec3(.39,.113,.026)*abs(n.x);
  // Warm bounce under the awning and across the caulked foredeck.
  float lamp=min(length(p-vec3(0.,1.66,.49)),length(p-vec3(0.,1.35,3.81)));
  tone+=vec3(.26,.113,.046)*(1.-smoothstep(.39,1.79,lamp))*lamps;
  float cabin=1.-smoothstep(.0,.84,abs(p.z)-1.18);
  tone+=vec3(.205,.095,.024)*cabin*lamps*smoothstep(.67,1.54,p.y);
  float dist=distance(cameraPosition,world.xyz);
  vec3 mist=mix(vec3(.98,.814-.3*dusk,.741-.3*dusk),vec3(.119,.17,.27),dark);
  pigment=mix(tone,mist,smoothstep(14.,123.,dist)*.85);
  gl_Position=projectionMatrix*viewMatrix*world;
}`;
const ink = 0x282034,
  pine = 0x24655f,
  navy = 0x193d59,
  lacquer = 0xbe3626,
  gold = 0xe9a14f,
  milk = 0xf7e8ca,
  oak = 0xb87344,
  dark = 0x623626,
  amber = 0xffad50,
  silk = 0xffe19c,
  red = 0xff5324;
const sides = [-1, 1];
function ball(g, c, x, y, z, w, h = w, d = w) {
  const sphere = new T.SphereGeometry(1, w < 0.12 ? 6 : 8, w < 0.12 ? 4 : 5);
  sphere.scale(w, h, d);
  mesh(g, sphere, c, x, y, z);
}
function drum(g, c, x, y, z, top, bottom, h) {
  return mesh(g, new T.CylinderGeometry(top, bottom, h, top > 0.22 ? 10 : 7), c, x, y, z);
}
// Loft the rub rail, strakes and deck over the same flared stations.
const stations = [
  [-4, 0.31, 0.224],
  [-3.54, 0.674, 0.12],
  [-2.75, 0.945, 0.037],
  [-1.82, 1, 0],
  [1.82, 1, 0],
  [2.72, 0.938, 0.047],
  [3.58, 0.649, 0.167],
  [4.33, 0.046, 0.416],
];
function hull(g, color, trim) {
  const bands = [
    [ink, -0.24, 0.68],
    [color, 0.065, 0.919],
    [trim, 0.13, 0.94],
    [color, 0.39, 1],
    [gold, 0.435, 1.014],
    [dark, 0.483, 1.024],
    [oak, 0.526, 0.998],
  ];
  for (let i = 1; i < stations.length; i++) {
    const a = stations[i - 1],
      b = stations[i];
    function at([z, w, r], j, s) {
      const [, y, spread] = bands[j];
      return [w * s * spread, y + r * (0.57 + y), z];
    }
    for (const s of sides) {
      const [left, right] = s === 1 ? [b, a] : [a, b];
      for (let j = 1; j < bands.length; j++)
        panel(g, bands[j][0], at(left, j, s), at(right, j, s), at(left, j - 1, s), at(right, j - 1, s));
    }
    panel(g, oak, at(a, 6, 1), at(b, 6, 1), at(a, 6, -1), at(b, 6, -1));
  }
  fittings(g);
  for (const station of [stations[0], stations.at(-1)]) {
    const [z, w, r] = station;
    box(g, dark, 0, 0.25 + r * 0.72, z, w * 2, 0.633 + r * 0.8, 0.062);
    box(g, gold, 0, 0.52 + r * 1.1, z, w * 2 + 0.036, 0.073, 0.08);
  }
  for (const s of sides) {
    for (const z of [-2.22, 2.22]) {
      beam(g, milk, [s * 0.94, 0.6, z], [s * 1.074, 0.333, z], 0.033);
      mesh(g, new T.TorusGeometry(0.172, 0.057, 4, 12), ink, s * 1.026, 0.224, z).rotation.y = pi / 2;
    }
  }
}
// Caulked seams follow the sheer, with paired brass cleats and a coil of
// mooring line tucked behind the cabin where the deck is most exposed.
function fittings(g) {
  for (const i of [0, 1, 5, 6]) {
    const [z, w, r] = stations[i],
      [end, width, rise] = stations[i + 1];
    for (let j = 1; j < 4; j++) {
      const t = j / 4;
      const d = z + (end - z) * t,
        b = (w + (width - w) * t) * 1.96;
      const y = 0.53 + 1.096 * (r + (rise - r) * t);
      mesh(g, new T.PlaneGeometry(b, 0.016), dark, 0, y, d).rotation.x = -pi / 2;
    }
  }
  for (const s of sides) {
    for (const z of [-3.13, 3.16]) {
      box(g, dark, s * 0.581, 0.718, z, 0.092, 0.178, 0.094);
      box(g, gold, s * 0.581, 0.799, z, 0.062, 0.054, 0.238);
    }
  }
  for (const r of [0.132, 0.185, 0.238]) {
    const coil = mesh(g, new T.TorusGeometry(r, 0.027, 4, 14), milk, 0, 0.684, -3.352);
    coil.rotation.x = pi / 2 - 0.135;
  }
}
function lantern(g, x, y, z, color) {
  ball(g, color, x, y, z, 0.149, 0.209, 0.149);
  for (const s of sides) {
    drum(g, ink, x, y + s * 0.197, z, 0.081, 0.081, 0.039);
    mesh(g, new T.CylinderGeometry(0.147, 0.147, 0.011, 8, 1, true), dark, x, y + s * 0.061, z);
  }
  box(g, dark, x, y + 0.288, z, 0.019, 0.177, 0.019);
}
function pennant(g, color) {
  box(g, ink, 0, 1.522, -2.84, 0.047, 1.96, 0.045);
  ball(g, gold, 0, 2.504, -2.84, 0.052);
  // Piece the lozenge into the cloth. Matching vertices at each seam
  // keep the motif intact on both faces as the flag folds in the wind.
  for (let i = 0; i < 10; i++) {
    const z = -2.84 - i * 0.073,
      next = z - 0.073;
    for (const side of sides) {
      const hem = 2.259 + 0.176 * side;
      const join = (j) => 2.259 + side * (0.044 * Math.max(0, j - 7) + 0.053 * Math.max(0, 2 - Math.abs(j - 4)));
      panel(g, i === 1 ? 0x33ffff : color, [0, hem, z], [0, hem, next], [0, join(i), z], [0, join(i + 1), next]);
      if (i >= 2 && i < 6) panel(g, 0x33ffff, [0, join(i), z], [0, join(i + 1), next], [0, 2.259, z], [0, 2.259, next]);
    }
  }
}
function cabin(g, index) {
  const trim = index === 1 ? lacquer : pine;
  hull(g, index === 1 ? dark : navy, trim);
  box(g, dark, 0, 0.88, 0, 1.758, 0.718, 5.016);
  box(g, amber, 0, 1.521, 0, 1.68, 0.746, 4.98);
  box(g, oak, 0, 1.171, 0, 1.87, 0.107, 5.094);
  for (const s of sides) shutters(g, s, index, trim);
  canopy(g, index === 1 ? pine : 0x583649);
  for (const s of sides) {
    for (let i = -3; i <= 3; i++) box(g, dark, i * 0.205, 1.542, s * 2.5, 0.034, 0.742, 0.052);
    box(g, trim, 0, 1.467, s * 2.487, 1.779, 0.074, 0.102);
  }
  pennant(g, index === 1 ? 0x355aff : 0x972aff);
  bowLight(g);
}
function bowLight(g) {
  lantern(g, 0, 1.35, 3.81, silk);
  box(g, ink, 0, 1.306, 3.625, 0.072, 1.073, 0.077);
  box(g, dark, 0, 1.746, 3.757, 0.079, 0.08, 0.374);
}
function shutters(g, s, index, trim) {
  const x = 0.857 * s;
  for (let i = -3; i <= 3; i++) {
    const z = i * 0.8;
    box(g, dark, x, 1.493, z, 0.098, 0.85, 0.069);
    if (i === 3) continue;
    shoji(g, s, z + 0.4, i);
  }
  for (const z of [-2.486, 2.486]) {
    box(g, trim, x, 1.254, z, 0.126, 1.526, 0.121);
    box(g, gold, x, 1.102, z, 0.151, 0.066, 0.14);
  }
  for (let j = -4; j <= 4; j++) lantern(g, s * 0.999, 1.62, j * 0.591, (j + index) % 3 ? red : silk);
  box(g, trim, s * 0.902, 0.826, 0, 0.046, 0.49, 4.951);
  box(g, gold, s * 0.934, 0.958, 0, 0.041, 0.046, 4.98);
  box(g, ink, s * 0.933, 0.684, 0, 0.042, 0.061, 4.98);
  for (let i = -6; i <= 6; i++) box(g, oak, s * 0.951, 0.8, i * 0.386, 0.041, 0.537, 0.041);
}
function shoji(g, s, z, i) {
  const x = 0.851 * s;
  box(g, silk, x, 1.481, z, 0.018, 0.51, 0.739);
  box(g, dark, x, 1.72, z, 0.059, 0.039, 0.785);
  if (i % 3 === 0) {
    for (let j = -2; j <= 2; j++) box(g, oak, s * 0.87, 1.476, z + j * 0.139, 0.036, 0.565, 0.023);
    return;
  }
  const a = z + 0.141 * Math.sin(i * 2.87);
  ball(g, dark, x, 1.291, a, 0.052, 0.152, 0.184);
  ball(g, ink, x, 1.483, a + 0.041, 0.045, 0.119, 0.101);
  if (i % 2) ball(g, ink, x, 1.561, a - 0.036, 0.054, 0.061, 0.071);
}
function canopy(g, c) {
  for (const s of sides) {
    box(g, ink, s * 1.05, 1.955, 0, 0.131, 0.142, 5.664);
    box(g, gold, s * 1.119, 1.978, 0, 0.027, 0.026, 5.666);
    box(g, c, s * 0.55, 2.114, 0, 1.178, 0.114, 5.667).rotation.z = -s * 0.21;
    for (let i = -9; i <= 9; i++) beam(g, ink, [0, 2.303, i * 0.31], [s * 1.119, 2.064, i * 0.31], 0.036);
    for (const t of sides) {
      panel(g, dark, [0, 2.234, t * 2.78], [s * 1.083, 2, t * 2.78], [0, 1.85, t * 2.78], [s * 1.083, 1.85, t * 2.78]);
      beam(g, ink, [0, 2.249, t * 2.84], [s * 1.14, 2.002, t * 2.84], 0.109);
    }
  }
  box(g, c, 0, 2.276, 0, 0.174, 0.13, 5.91);
}
function buoy(g, s, z) {
  const frame = place(g, 1.096 * s, 1.001, z, (s * pi) / 2);
  mesh(frame, new T.TorusGeometry(0.227, 0.059, 5, 16), lacquer, 0, 0, 0);
  for (let i = 0; i < 4; i++)
    mesh(frame, new T.TorusGeometry(0.227, 0.063, 5, 2, 0.39), milk, 0, 0, 0).rotation.z = (i * pi) / 2 + 0.466;
}
function ferry(g) {
  hull(g, navy, milk);
  ferryDeck(g);
  for (const side of sides) for (const z of [-1.335, 1.16]) buoy(g, side, z);
  pennant(place(g, -0.739, 0, 0), 0x972aff);
}
function skiff(g) {
  hull(g, 0x883b23, oak);
  bowLight(g);
  for (let i = -3; i <= 3; i++) box(g, dark, 0, 0.55, i * 0.796, 1.769, 0.054, 0.132);
  for (let i = -2; i <= 2; i++) {
    for (const s of sides) {
      const x = 0.396 * s,
        z = i * 0.69;
      drum(g, oak, x, 0.748, z, 0.325, 0.267, 0.388);
      drum(g, dark, x, 0.907, z, 0.337, 0.331, 0.069);
      drum(g, gold, x, 0.731, z, 0.308, 0.305, 0.042);
      for (let j = 0; j < 7; j++) {
        const a = j * 2.4,
          r = 0.212 * Math.sqrt(j / 6);
        mesh(
          g,
          new T.IcosahedronGeometry(0.116, 0),
          [0xe57f2c, 0x98b757, 0xf7c340][(i + s + 3) % 3],
          x + r * Math.cos(a),
          1.018 - 0.009 * j,
          z + r * Math.sin(a),
        );
      }
    }
  }
  box(g, dark, 0, 1.464, 0.488, 0.049, 1.91, 0.049);
  for (const s of sides) {
    lantern(g, 0.569 * s, 1.773, 0.488, silk);
    beam(g, dark, [0, 2.171, 0.488], [0.589 * s, 2.137, 0.488], 0.04);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * pi) / 6;
    mesh(
      g,
      new T.CylinderGeometry(0.044, 1.287, 0.445, 2, 1, true, a, pi / 6),
      i % 2 ? milk : lacquer,
      0,
      2.241,
      0.488,
    );
  }
  ball(g, gold, 0, 2.486, 0.488, 0.103);
  const coat = 0x345673;
  for (const side of sides) {
    const x = side * 0.158;
    beam(g, ink, [x, 1.211, -2.485], [x * 1.18, 0.641, -2.53 + side * 0.164], 0.215);
    ball(g, dark, x * 1.18, 0.657, -2.483 + side * 0.164, 0.121, 0.077, 0.204);
  }
  drum(g, coat, 0, 1.432, -2.513, 0.259, 0.317, 0.825);
  drum(g, lacquer, 0, 1.274, -2.513, 0.311, 0.319, 0.135);
  ball(g, 0xd98e5f, 0, 1.991, -2.49, 0.221, 0.265, 0.214);
  ball(g, ink, 0, 2.047, -2.578, 0.23, 0.247, 0.191);
  for (const s of sides) {
    ball(g, ink, 0.106 * s, 1.988, -2.3, 0.019, 0.032, 0.017);
    ball(g, oak, s * 0.217, 1.968, -2.484, 0.039, 0.058, 0.043);
  }
  drum(g, 0xe9b66b, 0, 2.266, -2.49, 0.035, 0.493, 0.336);
  drum(g, dark, 0, 2.103, -2.49, 0.494, 0.491, 0.025);
}
// Scull across the stern. Both hands and the loom pivot together;
// the blade describes a shallow figure of eight below the gunwale.
function scull(vessel) {
  const pivot = place(vessel, 0, 1.663, -2.513);
  const hand = [0.46, -0.159, 0.302],
    grip = [0.163, 0.127, 0.305];
  for (const [s, h] of [
    [1, hand],
    [-1, grip],
  ]) {
    beam(pivot, navy, [s * 0.201, 0.033, 0], h, 0.202);
    ball(pivot, 0xd98e5f, ...h, 0.114);
  }
  beam(pivot, dark, [0.068, 0.25, 0.304], [2.4, -1.984, 0.299], 0.062);
  beam(pivot, oak, [1.956, -1.542, 0.299], [2.447, -2.041, 0.299], 0.157, 0.067);
  batch(pivot);
  return pivot;
}
// Trace the reflected eye ray against a simplified cabin, not a duplicate
// scene. The glow moves with the observer; the foam moves with the hull.
const reflection = `uniform float time,night,dusk,rain,kind;
varying vec2 p,world;
varying vec3 eye;
vec4 mirror(float wave) {
  vec2 ray=(p-eye.xz)/max(.3,eye.y);
  ray*=1.+.169*wave;
  ray+=vec2(wave*.083,wave*.14);
  vec2 extent=vec2(.98,kind==2.?1.9:2.73);
  vec2 off=p+vec2(wave*.18,wave*.164);
  vec2 inv=1./(ray+.0001);
  vec2 a=(-extent-off)*inv,b=(extent-off)*inv;
  vec2 entry=min(a,b),exitAt=max(a,b);
  float h=max(max(entry.x,entry.y),0.);
  if(h>min(min(exitAt.x,exitAt.y),2.32))return vec4(0.);
  vec2 q=off+ray*h;
  float top=1.-smoothstep(1.72,2.27,h);
  float band=smoothstep(.92,1.32,h)*top;
  float lamp=1.-smoothstep(.11,.29,abs(mod(q.y+.2955,.591)-.2955));
  if(kind==2.)band=0.;
  vec3 dark=mix(vec3(.113,.19,.24),vec3(.039,.059,.111),night);
  vec3 glow=kind==0.?vec3(.958,.832,.499):vec3(1.,.405,.126);
  if(kind!=0.&&abs(q.x)<.97) glow=vec3(.917,.492,.172);
  glow.g+=.22*lamp;
  float stain=band*(.37+.63*lamp)*(.57+.68*night);
  float foot=1.-smoothstep(2.36,2.745,abs(q.y));
  if(entry.y>entry.x)foot=.59*(1.-smoothstep(.8,.99,abs(q.x)));

  float vignette=(1.-smoothstep(4.,7.36,abs(p.x)))*(1.-smoothstep(6.,10.,abs(p.y)));
  float fade=kind==2.?1.-smoothstep(.43,.91,h):1.-smoothstep(1.64,2.32,h);
  float ripple=.17*sin(world.x*78.+world.y*7.+time*1.56)+.22*wave;
  return vec4(mix(dark,glow,stain),clamp(foot*vignette*fade*(.49+ripple+.21*stain),0.,1.));
}
void main(){
  if(world.x < -65.38 || world.x > -51.73) discard;
  float t=time*1.79;
  float wave=.61*sin(world.x*29.+world.y*2.+t)+.39*sin(63.*world.x-5.*world.y-t*.93);
  wave+=.37*sin(world.y*21.+world.x*7.-t*2.);
  wave*=1.+.38*rain;
  vec4 color=mirror(wave);
  float contact=1.-smoothstep(.77,1.31,length(p*vec2(.79,.245))-.04*wave);
  color=mix(color,vec4(.028,.089,.119,.79),contact);
  float along=3.82-p.y;
  float width=.38+.31*min(1.9,along)+.145*along;
  float delta=abs(p.x)-width+.069*wave;
  float edge=1.-smoothstep(.014,.12,abs(delta));
  edge+=.47*(1.-smoothstep(.035,.089,abs(delta+.265)));
  float wake=edge*smoothstep(.0,.66,along)*(1.-smoothstep(2.4,12.,along));
  float churn=smoothstep(3.49,4.29,-p.y)*(1.-smoothstep(4.23,9.71,-p.y));
  float r=abs(p.x)+wave*.18;
  wake+=churn*(1.-smoothstep(.19,1.21,r))*(.55+.39*cos(r*17.+p.y*7.+t*4.));
  // Prop wash seen looking astern: lace the whitecaps with the
  // darker troughs beneath, rather than drawing a single white line.
  float tail=smoothstep(3.96,5.29,-p.y)*(1.-smoothstep(6.,12.2,-p.y));
  float swirl=.5+.5*sin(13.*r+5.*p.y+4.*t+wave*1.8);
  float wash=tail*(1.-smoothstep(.59,1.68+.12*tail,r))*(.39+.61*swirl);
  color=mix(color,vec4(.025,.31,.37,.79),wash*(1.-.51*night));
  wake+=tail*smoothstep(.57,.98,swirl)*(1.-smoothstep(.41,1.54,r));
  vec3 foam=mix(vec3(.86,1.,.958),vec3(.44,.669,.79),night);
  float f=clamp(wake*(.69+.31*wave),0.,1.);
  gl_FragColor=vec4(mix(color.rgb,foam,sqrt(f)),max(f,color.a));
}`;
function ripple(group, weather, index) {
  const film = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...weather, kind: { value: index } },
    vertexShader: `varying vec2 p,world; varying vec3 eye;
    void main(){
      vec4 v=modelMatrix*vec4(position,1.);
      p=position.xz; world=v.xz;
      eye=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix)/dot(modelMatrix[0].xyz,modelMatrix[0].xyz);
      gl_Position=projectionMatrix*viewMatrix*v;
    }`,
    fragmentShader: reflection,
  });
  const plane = new T.PlaneGeometry(15, 23).rotateX(-pi / 2).translate(0, 0, -1);
  const m = mesh(group, plane, film, 0, 0.012, 0);
  m.raycast = () => {};
}
function launch(group, material, weather, index) {
  const track = place(group, 0, water, 0),
    vessel = place(track, 0, 0, 0);
  if (index === 0) ferry(vessel);
  else if (index === 2) skiff(vessel);
  else cabin(vessel, index);
  batch(vessel);
  const oar = index === 2 ? scull(vessel) : null;
  const wheel = index === 0 ? batch(steeringWheel(vessel)) : null;
  vessel.traverse((m) => {
    if (!m.isMesh) return;
    m.geometry.deleteAttribute("uv");
    m.material = material;
    m.castShadow = m.receiveShadow = false;
    m.raycast = () => {};
  });
  ripple(track, weather, index);
  if (index === 2) track.scale.setScalar(0.74);
  return (time) => {
    const motion = index === 0 ? ferryMotion(time) : boatPosition(time, index);
    const { x, z, yaw, speed } = motion;
    track.position.set(x, water, z);
    track.rotation.y = yaw;
    if (wheel) {
      // The red whipping on the king spoke marks amidships. Roll the
      // helm over to starboard through each hairpin, then ease it back.
      wheel.rotation.z = 1.31 * motion.turn ** 2 * (3 - 2 * motion.turn) + 0.024 * Math.sin(time * 0.91);
      vessel.position.y = motion.y - water;
      vessel.rotation.set(motion.trim, 0, motion.roll);
      return;
    }
    const u = time * 1.26 + index * 4;
    vessel.rotation.x = 0.011 * Math.cos(u * 0.93) - speed * 0.003;
    vessel.rotation.z = 0.024 * Math.sin(u) + 0.011 * Math.cos(u * 1.89);
    if (oar) {
      const stroke = scullPhase(time);
      oar.rotation.y = 0.16 + 0.402 * Math.sin(stroke);
      oar.rotation.z = 0.084 * Math.sin(2 * stroke);
    }
    vessel.position.y = 0.028 * Math.sin(1.81 * u);
  };
}
export function boats(group, weather) {
  const material = new T.ShaderMaterial({
    uniforms: weather,
    vertexColors: true,
    side: T.DoubleSide,
    vertexShader: paint,
    fragmentShader: `varying vec3 pigment,grain;
    void main(){
      float seam=grain.y*218.+1.37*sin(grain.x*3.+grain.y*32.);
      float stripe=(.034*sin(seam)+.025*cos(seam*1.45+grain.x*14.))*grain.z;
      gl_FragColor=vec4(pigment*(1.+stripe),1.);
    }`,
  });
  const fleet = phases.map((_, i) => launch(group, material, weather, i));
  return ({ time }) => {
    for (const advance of fleet) advance(time);
  };
}
