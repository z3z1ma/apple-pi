import * as T from "./graphics.js";
import { painter } from "./sky-paint.js";

// The postal survey's daily circuit. It banks through the narrows at
// either end of the course and climbs to clear the pagoda to the east.
function surveyPosition(time) {
  const a = time * 0.023 - 0.115,
    s = Math.sin(a),
    c = Math.cos(a);
  return {
    x: -199 * s,
    z: 223 - 79 * c,
    y: 42 + 38 * s * s + 3 * Math.cos(3 * a) + 18 * (1 - c) + 26 * T.MathUtils.smoothstep(-s, 0.08, 0.54),
    yaw: Math.atan2(79 * s, 199 * c),
    bank: -0.16 * s * s,
  };
}
const scarlet = 0xe6492c,
  amber = 0xf09032,
  brass = 0xf9bb48,
  cloth = 0xffefd1,
  teal = 0x176060,
  ink = 0x203144,
  lamp = 0xffde75;
const turn = Math.PI * 2;
const bands = [brass, brass, ink, scarlet, null, null, teal, amber];
function livery(i, j) {
  const edge = bands[Math.min(i, 24 - i)];
  if (edge) return edge;
  if (j % 16 === 0 || j % 16 === 15) return scarlet;
  return j % 4 === 1 ? 0xf5cc9c : cloth;
}
function envelope({ face }) {
  function point(i, j) {
    const a = (i * Math.PI) / 25,
      t = (j * turn) / 32;
    const r = 6.96 * Math.sin(a) * (1 + 0.18 * Math.cos(a));
    return [-18 * Math.cos(a), r * Math.sin(t), r * Math.cos(t)];
  }
  for (let i = 0; i < 25; i++)
    for (let j = 0; j < 32; j++) face(point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1), livery(i, j));
}
// Winged postmark stitched on both sides of the balloon.
function badge({ face }, s) {
  const p = (x, y) => [x - 1, y, s * (7.35 - (x * x * 0.016 + y * y * 0.062))];
  const ring = (j, r) => p(r * Math.cos((j * turn) / 32), r * Math.sin((j * turn) / 32));
  for (let j = 0; j < 32; j++) {
    for (const [r, t, col] of [
      [0, 1.56, scarlet],
      [1.56, 2.26, cloth],
      [2.26, 2.8, teal],
    ])
      face(ring(j, r), ring(j + 1, r), ring(j + 1, t), ring(j, t), col);
  }
  for (const side of [-1, 1])
    for (let i = 0; i < 3; i++) {
      const v = 1.42 - 0.81 * i;
      face(
        p(side * 2.6, v),
        p(side * (6 - i * 0.85), v + 0.56),
        p(side * (5.6 - i * 0.85), v - 0.05),
        p(side * 2.6, v - 0.63),
        teal,
      );
    }
}
function rudder({ face }, s) {
  const p = (x, y) => [x, s * y, 0];
  for (const [u, v, t] of [
    [0, 0.35, teal],
    [0.35, 0.57, cloth],
    [0.57, 0.91, scarlet],
    [0.91, 1, brass],
  ]) {
    const lead = (q) => p(10 + q * 8, 2 + q * 6.6),
      tail = (q) => p(18 + q * 3, 1 + q * 7.6);
    face(lead(u), lead(v), tail(v), tail(u), t);
  }
  face([9, 0, s * 4], [16, 0, s * 10], [19, 0, s * 10], [17, 0, 0], teal);
  face([16, 0, s * 10], [17, 0, s * 11], [20, 0, s * 11], [19, 0, s * 10], scarlet);
  // A seam of sunlit cloth catches the gust after the fins have passed.
  for (let j = 0; j < 14; j++) {
    const r = (n, t) => [19 + n * 0.88, s * (8.55 - t * (1.08 - 0.069 * n)), 0];
    face(r(j, 0), r(j, 1), r(j + 1, 1), r(j + 1, 0), j % 4 === 0 ? cloth : scarlet, 125);
  }
}
function stays({ face }, s) {
  for (const x of [-11, -6, 0, 6, 11]) {
    const y = -2.8,
      z = s * 3.83,
      b = x * 0.45 - 1;
    face([x, y, z], [x + 0.13, y, z], [b + 0.13, -9, s * 1.52], [b, -9, s * 1.52], ink);
  }
}
function turbine({ face, block }, s) {
  const z = s * 4.5;
  block(3, -9.54, z * 0.59, 0.71, 0.28, 4, teal);
  block(3.5, -9.55, z, 3.33, 1.09, 1.11, scarlet);
  block(2.2, -9.55, z, 0.46, 1.22, 1.22, brass);
  block(5.38, -9.55, z, 0.9, 0.48, 0.48, ink);
  for (let i = 0; i < 3; i++) {
    const p = (u, v) => {
      const a = (i * turn) / 3;
      return [5.61, -9.55 + u * Math.cos(a) - v * Math.sin(a), z + v * Math.cos(a) + u * Math.sin(a)];
    };
    face(p(0, 0), p(2.5, 0.25), p(2.64, -0.14), p(0, -0.18), ink, 255);
    face(p(2.5, 0.25), p(2.84, 0.21), p(2.88, -0.09), p(2.64, -0.14), brass, 255);
  }
}
function gondola({ block }) {
  block(-1, -8.52, 0, 12, 0.28, 3.65, ink);
  block(-1, -9.67, 0, 11.31, 2.16, 3.16, teal);
  block(-1, -10.49, 0, 11.53, 0.15, 3.35, brass);
  block(-1, -11, 0, 9.06, 0.65, 2.56, ink);
  block(-2, -8, 0, 3.53, 3, 2.03, teal);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) block(-5.77 + i * 1.34, -9.27, s * 1.58, 1.02, 0.91, 0.12, i % 3 ? lamp : ink);
    block(-6.66, -9.29, s * 0.71, 0.16, 0.92, 1.18, lamp);
    block(2, -11.43, s * 0.89, 6, 0.18, 0.2, brass);
  }
}
const vertexShader = `attribute vec4 ink;
uniform float time,night,rain,dusk;uniform vec3 solar;
varying vec3 tone;varying float coverage;
void main(){
 vec3 p=position;
 if(ink.a>.9){
  vec2 hub=vec2(-9.55,4.5*sign(p.z));
  float a=time*13.;
  p.yz=hub+mat2(cos(a),sin(a),-sin(a),cos(a))*(p.yz-hub);
 }else if(ink.a>.1){
  float x=p.x-19.;
  p.y+=x*.103*sin(x-4.7*time);
  p.z+=x*.144*cos(.62*x-time*3.);
 }
 vec4 world=modelMatrix*vec4(p,1.);
 vec3 n=normalize(mat3(modelMatrix)*vec3(.164*p.x,p.y,p.z));
 float light=dot(n,solar);
 float dark=smoothstep(.42,.94,night);
 float glow=dusk*(1.-rain);
 vec3 day=ink.rgb*(vec3(.75,.72,.78)+max(light,0.)*vec3(.46,.45,.37)+.11*n.y);
 day=mix(day,day*vec3(1.23,.752,.598),glow);
 vec3 blue=ink.rgb*vec3(.29,.43,.61)*(.79+.2*n.y);
 bool port=ink.r>.998 && ink.b<.53;
 vec3 sky=mix(vec3(.94,.79,.76),vec3(.978,.558,.434),glow);
 sky=mix(sky,vec3(.63,.68,.78),rain);
 sky=mix(sky,vec3(.155,.235,.379),dark);
 tone=mix(day,port?ink.rgb:blue,dark);
 // A high survey lens can cross the flight path. Dissolve the whole
 // envelope before the observer reaches its canvas, not its individual ribs.
 vec3 lens=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix);
 lens.x-=clamp(lens.x,-12.,16.);
 float seaDistance=distance(world.xyz,cameraPosition);
 coverage=smoothstep(17.,27.,length(lens))*(1.-smoothstep(393.,501.,seaDistance));
 float mist=smoothstep(12.,316.,seaDistance)*(.73+.24*rain);
 tone=mix(tone,sky,mist*(port?.61:1.));
 gl_Position=projectionMatrix*viewMatrix*world;
}`;
export function airship(group, weather) {
  const art = painter();
  envelope(art);
  gondola(art);
  for (const sign of [-1, 1]) {
    badge(art, sign);
    rudder(art, sign);
    stays(art, sign);
    turbine(art, sign);
  }
  const mesh = art.mesh(
    group,
    new T.ShaderMaterial({
      uniforms: weather,
      side: T.DoubleSide,
      vertexShader,
      fragmentShader: `varying vec3 tone;varying float coverage; void main(){
 if(coverage<1. && fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>=coverage)discard;
 gl_FragColor=vec4(tone,1.);}`,
    }),
  );
  return (time) => {
    const { x, y, z, yaw, bank } = surveyPosition(time);
    mesh.position.set(x, y, z);
    mesh.rotation.set(bank, yaw, 0.023 * Math.sin(time * 0.36), "YXZ");
  };
}
