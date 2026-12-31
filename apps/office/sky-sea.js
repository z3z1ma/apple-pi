import { painter } from "./sky-paint.js";
import * as T from "./graphics.js";
import { waveHeight } from "./ocean-wave.js";
import { seaY } from "./shore-plan.js";

// Coordinates are shared with the sound stage. Keep the transit continuous
// through the part of the strait visible from either end of the esplanade.
export function shipPosition(time) {
  return { x: 528 - (((time + 102) % 216) * 1056) / 216, z: 557, scale: 1.53 };
}
const berths = [
  [-288, 185, 0xcd412f, 1.3],
  [-8.1, 91.5, 0xe89926, 0.75],
  [288, 254, 0xb42c2b, 1.52],
  [-288, 415, 0x438799, 1.55],
];
export function cutterPosition(time, index) {
  const [x, z, , scale] = berths[index],
    a = time * 0.109 + index * 3.13;
  // A single yacht rides at anchor in the lee of the fishing pier. Keep
  // the other three in the outer lanes, off the pilot's chart.
  if (index === 1)
    return { x: x + 0.6 * Math.sin(a), z: z + 0.42 * Math.cos(a * 0.71), scale, yaw: 0.12 + 0.23 * Math.sin(0.67 * a) };
  return { x: x + 6 * Math.sin(a), z: z + 2 * Math.sin(0.71 * a), scale, yaw: 0.58 * Math.sin(a * 0.46) + 0.22 };
}
export function gullPosition(time, index = 0) {
  const a = time * 0.295 - index * 0.68 + 0.1 * Math.sin(0.19 * time + index * 2.5),
    r = 14 + 3 * Math.sin(index * 4);
  return {
    x: 21 + r * Math.sin(a),
    y: 13.6 + 1.68 * Math.cos(2 * a + index * 0.58) + 1.49 * Math.sin(0.79 * a + index * 3),
    z: 114 + 16 * Math.cos(a) + 2 * Math.sin(index * 2),
  };
}
const tar = 0x18324d,
  copper = 0xe95033,
  ivory = 0xf4e2c3,
  glow = 0xffd781;
function hull({ face }, length, beam, height, color) {
  const stations = [
    [-0.54, 0, 0.21],
    [-0.39, 0.81, 0.05],
    [-0.19, 1, 0],
    [0.33, 1, 0],
    [0.47, 0.68, 0.04],
    [0.5, 0, 0.05],
  ];
  for (let i = 1; i < stations.length; i++) {
    const section = (k, y, s) => {
      const [x, w, h] = stations[k];
      return [x * length * (0.91 + y * 0.09), (y + h) * height, s * w * beam * (0.81 + y * 0.19)];
    };
    for (const s of [-1, 1]) {
      function strake(lo, hi, tone) {
        face(section(i - 1, lo, s), section(i, lo, s), section(i, hi, s), section(i - 1, hi, s), tone);
      }
      strake(-0.67, 0.24, copper);
      strake(0.24, 0.89, color);
      strake(0.89, 1, ivory);
    }
    face(section(i - 1, 1, -1), section(i, 1, -1), section(i, 1, 1), section(i - 1, 1, 1), 0x81523b);
  }
}
function launch({ face, block }) {
  // Laminated cabin roof, running lights, lifelines and a short bowsprit.
  block(1.16, 1.59, 0, 2.53, 0.092, 1.55, 0x9a5b34);
  block(1.16, 1.647, 0, 2.42, 0.064, 1.48, ivory);
  block(-3.75, 1.27, 0, 2.4, 0.081, 0.083, 0x925233);
  block(-4.82, 1.27, 0, 0.17, 0.1, 0.11, glow);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) block(0.47 + 0.69 * i, 1.358, s * 0.71, 0.54, 0.245, 0.046, i === 1 ? glow : tar);
    block(-0.07, 1.35, s * 0.33, 0.04, 0.26, 0.48, tar);
    block(2.37, 1.35, s * 0.33, 0.05, 0.26, 0.48, tar);
    block(-1.7, 1.35, s * 0.99, 0.11, 0.25, 0.12, tar);
    block(-1.7, 1.51, s * 0.99, 0.14, 0.125, 0.15, s === 1 ? copper : 0x27e89d);
    face([-0.03, 8.7, 0], [0.01, 8.7, 0], [-0.5, 1.15, s * 1.12], [-0.54, 1.15, s * 1.12], tar);
    let last = [-4.38, 1.42, 0];
    for (let i = -3; i <= 3; i++) {
      const z = s * (Math.abs(i) === 3 ? 0.84 : 1.076),
        y = 1.54 + 0.027 * Math.abs(i);
      block(i, 1.31, z, 0.043, 0.61, 0.043, tar);
      const next = [i, y, z];
      face(last, [last[0], last[1] + 0.034, last[2]], [i, y + 0.034, z], next, ivory);
      last = next;
    }
  }
  face([-0.02, 8.07, 0], [0.02, 8.07, 0], [-4.71, 1.26, 0], [-4.75, 1.26, 0], tar);
  face([-0.02, 9.95, 0], [0.02, 9.95, 0], [3.76, 1.08, 0], [3.72, 1.08, 0], tar);
}
function cutter(tone, close) {
  const art = painter(),
    { block, face } = art;
  hull(art, 8, 1.19, 1.04, tar);
  block(0, 5.43, 0, 0.109, 9.14, 0.109, tar);
  block(1.97, 2, 0, 4.08, 0.13, 0.13, tar);
  block(1.16, 1.27, 0, 2.39, 0.59, 1.4, ivory);
  if (close) launch(art);
  else block(1.18, 1.38, 0, 1.6, 0.25, 1.47, tar);
  block(0, 10.03, 0, 0.2, 0.21, 0.2, glow);
  face([0, 9.76, 0], [1.53, 9.52, 0], [1.53, 9.52, 0], [0, 9.24, 0], copper);
  // A curved belly, tensioned along the luff. The stripe follows the
  // fabric in a single unbroken stroke across the folded panels.
  for (const s of [-1, 1]) {
    function cloth(u, v) {
      const h = s === 1 ? 7.07 : 5.84;
      return [
        s * (0.13 + u * (1 - v) * 3.61),
        2.13 + v * h + (s === 1 ? 0.08 : -0.59) * u * (1 - v),
        -0.67 * (1 - v) * Math.sin(Math.PI * u),
      ];
    }
    for (let i = 0; i < 4; i++) {
      const a = i / 4,
        b = (i + 1) / 4;
      for (const [low, high, col] of [
        [0, 0.085, tone],
        [0.085, 0.23, 0xfff2d5],
        [0.23, 0.32, tone],
        [0.32, 0.87, 0xfbe6bf],
        [0.87, 1, tone],
      ])
        face(cloth(a, low), cloth(b, low), cloth(b, high), cloth(a, high), col);
    }
  }
  return art;
}
function packet() {
  const art = painter(),
    { block, face } = art;
  hull(art, 27, 2.96, 2.35, tar);
  block(1.1, 3.46, 0, 17, 2.58, 4.68, ivory);
  block(1, 4.74, 0, 17.7, 0.23, 5.27, copper);
  block(-3.8, 5.43, 0, 5.84, 1.28, 3.81, ivory);
  block(-3.8, 6.18, 0, 6.29, 0.18, 4.53, tar);
  block(2, 6, 0, 2.14, 3.8, 2.12, copper);
  block(2, 7.7, 0, 2.19, 0.76, 2.19, tar);
  block(2, 6.72, 0, 2.18, 0.41, 2.18, ivory);
  for (const x of [-5.2, 8]) {
    block(x, 6.4, 0, 0.17, 7.9, 0.17, tar);
    block(x, 10.42, 0, 0.3, 0.29, 0.3, glow);
    block(x, 8.86, 0, 2.2, 0.14, 0.14, tar);
    face([x, 10.11, 0], [x + 2.13, 9.98, 0], [x + 2.13, 8.9, 0], [x, 9.04, 0], copper);
  }
  for (const s of [-1, 1]) {
    block(1.12, 4.3, s * 2.36, 16.98, 0.147, 0.075, tar);
    block(1.08, 3.03, s * 2.36, 17.1, 0.145, 0.073, copper);
    block(1.12, 2.74, s * 2.38, 16.98, 0.37, 0.12, 0xcfb7a1);
    for (let i = -6; i <= 8; i++) block(i + 0.22, 3.64, s * 2.37, 0.68, 0.69, 0.09, i % 3 ? glow : tar);
    for (let i = -6; i <= -2; i++) block(i + 0.18, 5.54, s * 1.92, 0.77, 0.72, 0.08, tar);
    for (let i = -9; i <= 10; i++) block(i, 2.73, s * 2.53, 0.068, 0.94, 0.068, ivory);
    block(0.51, 3.13, s * 2.53, 19.17, 0.08, 0.08, ivory);
    // Broken white pennants of wake pull out from both sides of the bow.
    for (let i = 0; i < 46; i++) {
      const x = i * 0.89 - 12,
        z = s * (2.35 + i * 0.136 + 0.35 * Math.sin(i * 7));
      face([x, 0.05, z], [x + 3, 0.07, z + 0.62 * s], [x + 1, 0.08, z + 0.79 * s], [x, 0.11, z + 0.26 * s], ivory, 255);
    }
  }
  return art;
}
function gull() {
  const art = painter(),
    { face, block } = art;
  // Narrow body tapers into a splayed tail. Keep it solid from below.
  const sections = [
    [-0.32, 0.025, 0.031],
    [-0.03, 0.106, 0.1],
    [0.13, 0.091, 0.092],
    [0.27, 0.059, 0.074],
  ];
  for (let i = 1; i < sections.length; i++) {
    const edge = (j, k) => {
      const [z, r, h] = sections[j],
        a = (k * Math.PI) / 4;
      return [r * Math.sin(a), h * Math.cos(a), z];
    };
    for (let k = 0; k < 8; k++)
      face(edge(i - 1, k), edge(i, k), edge(i, k + 1), edge(i - 1, k + 1), k < 3 || k > 5 ? 0xe1e5ed : 0xfff8e8);
  }
  block(0, 0.065, 0.325, 0.171, 0.169, 0.164, 0xfff5e9);
  block(0, 0.047, 0.451, 0.059, 0.069, 0.117, 0xf6a632);
  face([-0.06, 0, -0.17], [0.06, 0, -0.17], [0.17, 0.02, -0.46], [-0.17, 0.02, -0.46], ivory);
  for (const s of [-1, 1]) {
    block(s * 0.086, 0.094, 0.36, 0.012, 0.031, 0.03, tar);
    const p = (x, y, z) => [s * x, y, z];
    face(p(0, 0, 0.18), p(0.48, 0.19, 0.23), p(0.43, 0.14, -0.08), p(0, 0, -0.16), 0xfff5e9);
    face(p(0.48, 0.19, 0.23), p(0.75, 0.1, 0.075), p(0.74, 0.09, -0.132), p(0.43, 0.14, -0.08), 0xd3dbe5);
    face(p(0.75, 0.1, 0.075), p(1.04, -0.015, -0.158), p(0.94, -0.025, -0.203), p(0.74, 0.09, -0.132), tar);
  }
  return art;
}
const vertexShader = `attribute vec4 ink;varying vec3 paint;varying float cover;
uniform float time,rain,night,dusk;
void main(){
 vec3 p=position;cover=1.;
 #ifdef GULL
 float beat=time*13.3+float(gl_InstanceID)*2.9;
 float activeBeat=smoothstep(.24,.87,sin(.13*beat));
 p.y+=(.32*sin(beat)*activeBeat+.057*sin(.37*beat))*abs(p.x);
 vec4 world=modelMatrix*instanceMatrix*vec4(p,1.);
 #else
 vec4 world=modelMatrix*vec4(p,1.);
 cover=1.-smoothstep(406.,510.,abs(modelMatrix[3].x));
 if(ink.a>.9)world.y=${seaY}+.13+.12*sin(time*3.+position.x*1.8);
 #endif
 float d=length(world.xyz-cameraPosition);
 cover*=1.-smoothstep(483.,506.,d);
 #ifndef GULL
 cover*=smoothstep(3.2,5.6,distance(cameraPosition,modelMatrix[3].xyz));
 #endif
 float dark=smoothstep(.41,.98,night);
 float warm=dusk*(1.-rain);
 vec3 sky=mix(vec3(.915,.814,.797),vec3(.878,.533,.533),warm);
 sky=mix(sky,vec3(.59,.692,.81),rain);
 sky=mix(sky,vec3(.222,.308,.491),dark);
 vec3 day=ink.rgb*mix(vec3(1.),vec3(1.05,.762,.604),warm);
 vec3 blue=ink.rgb*vec3(.27,.317,.49)+vec3(.021,.029,.054);
 bool lamp=ink.r>.998&&ink.b<.63;
 if(lamp)blue=vec3(1.,.8,.31);
 float haze=smoothstep(10.,290.,d)*(.62+.29*rain);
 if(lamp)haze*=.41;
 paint=mix(mix(day,blue,dark),sky,haze);
 gl_Position=projectionMatrix*viewMatrix*world;
}`;
const fragmentShader = `varying vec3 paint;varying float cover;void main(){
 if(cover<1. && fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))>=cover)discard;
 gl_FragColor=vec4(paint,1.);
}`;
function flock(group, weather) {
  const material = new T.ShaderMaterial({
    defines: { GULL: 1 },
    uniforms: weather,
    side: T.DoubleSide,
    vertexShader,
    fragmentShader,
  });
  const birds = new T.InstancedMesh(gull().geometry(), material, 7),
    pose = new T.Object3D();
  birds.raycast = () => {};
  birds.frustumCulled = false;
  group.add(birds);
  return (time) => {
    for (let i = 0; i < 7; i++) {
      const p = gullPosition(time, i),
        q = gullPosition(time + 0.08, i);
      pose.position.copy(p);
      pose.lookAt(q.x, q.y, q.z);
      pose.rotateZ(-0.29 + 0.26 * Math.cos(time * 0.59 + i));
      pose.updateMatrix();
      birds.setMatrixAt(i, pose.matrix);
    }
    birds.instanceMatrix.needsUpdate = true;
  };
}
// A soft charcoal trail breaks up into cream-edged puffs. The emitter is
// local to the funnel, but the older clouds lag behind the moving hull.
function steam(steamer, weather) {
  const cloud = new T.InstancedMesh(
    new T.PlaneGeometry(),
    new T.ShaderMaterial({
      uniforms: weather,
      transparent: true,
      depthWrite: false,
      vertexShader: `uniform float time;varying float alpha;varying vec2 spot;
   void main(){
    float i=float(gl_InstanceID),t=fract(i*.061803+time*.171);
    vec3 p=vec3(2.+26.*t*t+1.5*t*sin(i*104.),8.+8.*sqrt(t)+1.48*sin(i*2.17)*t,t*sin(i*30.));
    vec4 view=modelViewMatrix*vec4(p,1.);
    view.xy+=1.53*(1.+5.*t)*position.xy*vec2(1.48,1.);
    spot=position.xy*2.;alpha=(1.-smoothstep(.13,1.,t))*(1.-smoothstep(406.,510.,abs(modelMatrix[3].x)))*(1.-smoothstep(483.,506.,length(view.xyz)));
    gl_Position=projectionMatrix*view;
   }`,
      fragmentShader: `uniform float night,rain,dusk;varying float alpha;varying vec2 spot;
   void main(){
    float mist=(1.-smoothstep(.39,1.,length(spot)))*alpha;
    vec3 day=mix(vec3(.49,.487,.564),vec3(.99,.893,.778),.5+.5*spot.y);
    day*=mix(vec3(1.),vec3(1.,.659,.52),dusk);
    gl_FragColor=vec4(mix(day,vec3(.15,.215,.36),night),mist*(.54-rain*.22));
   }`,
    }),
    36,
  );
  cloud.raycast = () => {};
  cloud.frustumCulled = false;
  steamer.add(cloud);
}
export function strait(group, weather) {
  const material = new T.ShaderMaterial({ uniforms: weather, side: T.DoubleSide, vertexShader, fragmentShader });
  const steamer = packet().mesh(group, material),
    birds = flock(group, weather);
  steam(steamer, weather);
  const sails = berths.map(([, , tone, scale], i) => {
    const boat = cutter(tone, i === 1).mesh(group, material);
    boat.scale.setScalar(scale);
    return (time) => {
      const { x: u, z: v, yaw } = cutterPosition(time, i);
      boat.position.set(u, waveHeight(u, v, time) * 0.74 + seaY * 0.26, v);
      boat.rotation.set(0.08 * Math.sin(time * 1.24 + i), yaw, 0.041 * Math.cos(time * 1.44 + v), "YXZ");
    };
  });
  return (time) => {
    birds(time);
    for (const sail of sails) sail(time);
    const { x, z, scale } = shipPosition(time);
    steamer.scale.setScalar(scale);
    steamer.position.set(x, seaY + 0.07 * Math.sin(time * 1.15), z);
    steamer.rotation.z = 0.009 * Math.cos(time * 1.27);
  };
}
