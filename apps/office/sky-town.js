import { curvature } from "./voyage-sky.js";
import * as T from "./graphics.js";

export const boulevard = 75,
  railX = 86;

// One repeating district of unlit/occupied windows. The three channels are
// independent stencils (glass, lamplight, concrete), not surface colour.
function balcony(c, x, y, rand) {
  const fill = (tone, u, v, w, h) => {
    c.fillStyle = tone;
    c.fillRect(x + u, y + v, w, h);
  };
  const lit = rand() < 0.34;
  const tone = lit ? "#ffed00" : "#ee0000";
  fill(tone, 3, 5, 27, 19);
  fill("#950000", 3, 5, 27, 3);
  fill("#000", 15, 5, 1, 19);
  fill("#330000", 3, 21, 27, 4);
  if (rand() < 0.37) fill(lit ? "#88a45a" : "#660020", 6, 8, 8, 15);
  fill("#0400f0", 0, 26, 32, 3);
  fill("#9c0000", 0, 29, 32, 3);
}
function facade(rand) {
  const paper = document.createElement("canvas");
  paper.width = 512;
  paper.height = 1024;
  const c = paper.getContext("2d");
  c.fillStyle = "#000";
  c.fillRect(0, 0, 512, 1024);
  for (let x = 0; x < 512; x += 32) {
    for (let y = 0; y < 1024; y += 32) balcony(c, x, y, rand);
  }
  const tex = new T.CanvasTexture(paper);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  return tex;
}
const vertexShader = `${curvature}
attribute vec2 repeats;
uniform float night,rain,dusk;
uniform vec3 solar;
varying vec3 paint,glass,haze;
varying vec2 panel;
varying float mist,walls;
varying vec2 road;varying float passage;
void main(){
 mat4 basis=modelMatrix*instanceMatrix;
 vec4 world=basis*vec4(position,1.);
 // Cut the traffic and train inside the wooded tunnel.
 passage=(basis[3].x>70.&&basis[3].x<90.)?world.z:0.;
 road=(normal.y>.99&&abs(basis[3].x-${boulevard}.)<.01&&basis[3].y<-.31)?world.xz:vec2(0.);
 vec3 n=normalize(mat3(basis)*normal);
 vec3 ray=normalize(world.xyz-cameraPosition);
 float sun=max(0.,dot(n,solar));
 float light=dot(instanceColor,vec3(.29,.55,.16));
 bool lamp=instanceColor.r>.99 && instanceColor.g>.68;
 bool signal=instanceColor.r>.82 && instanceColor.g<.34;
 float dist=length(basis[3].xz-cameraPosition.xz);
 world.y-=horizonDrop(dist);
 float shade=smoothstep(-3.,23.,world.y);
 float dark=smoothstep(.48,.99,night);
 float warm=.81*dusk*(1.-rain);
 float glow=exp(-length(ray-solar)*3.)*warm;
 vec3 lit=mix(vec3(1.,.824,.606),vec3(1.,.49,.235),warm);
 vec3 bounce=mix(vec3(.846,.84,.904),vec3(.72,.585,.72),warm);
 vec3 day=instanceColor*bounce*(.77+.27*shade)+lit*(.295+.22*warm)*sun;
 day-=vec3(.084,.075,.051)*n.z;
 day+=glow*.15;
 day=mix(day,vec3(dot(day,vec3(.32)))*vec3(.73,.91,1.05),rain*.79);
 vec3 afterDark=vec3(.029,.05,.115)+light*vec3(.159,.211,.31)+shade*.06;
 if(lamp)afterDark=instanceColor;
 if(signal)afterDark=vec3(1.,.37,.18);
 paint=mix(day,afterDark,dark);
 if(lamp)paint+=vec3(.214,.159,.08)*(.54+warm);
 float flash=pow(max(0.,dot(reflect(ray,n),solar)),12.);
 vec3 tint=mix(vec3(.147,.249,.389),vec3(.378,.212,.35),warm);
 glass=tint+day*.24+lit*(.127*shade+flash*.59)*(1.-rain);
 glass=mix(glass,afterDark-.046,dark);
 mist=clamp((dist-18.)*.0036+.115-.09*shade+rain*(.045+.003*dist),0.,.91);
 if(lamp||signal)mist*=.45;
 haze=mix(vec3(1.,.86,.811),vec3(.93,.508,.485),warm);
 haze=mix(haze,vec3(.588,.671,.79),rain);
 haze=mix(haze,vec3(.222,.304,.494),dark);
 haze+=glow*vec3(.87,.58,.18);
 walls=repeats.y>0. && normal.y==0.?1.:0.;
 panel=(uv*repeats+floor(abs(basis[3].xz)))/vec2(16.,32.);
 gl_Position=projectionMatrix*viewMatrix*world;
}`;
const fragmentShader = `varying vec3 paint,glass,haze;
varying vec2 panel;
varying float mist,walls;
varying vec2 road;varying float passage;
uniform sampler2D windows;
uniform float night,rain;
void main(){
 if(passage>62.)discard;
 vec3 mask=texture2D(windows,panel).rgb*walls;
 vec3 c=mix(paint,glass,mask.r)+mask.b*(.112-.084*night);
 float light=clamp(.042+.94*smoothstep(.28,.84,night)+.26*rain,0.,1.);
 c=mix(c,vec3(1.,.83,.528),mask.g*light);
 if(road.x>0.){
   float d=mod(road.y+46.,10.)-5.;
   vec2 path=vec2((road.x-${boulevard + 4}.)*.59,d);
   float pool=exp(-.19*dot(path,path))*(1.-smoothstep(39.,45.,abs(road.y)));
   c+=pool*vec3(.377,.215,.094)*(night+.3*rain);
   c+=rain*(.035+.085*night)*vec3(.67,.84,1.);
 }
 gl_FragColor=vec4(mix(c,haze,mist),1.);
}`;
export function pigment(weather, rand) {
  return new T.ShaderMaterial({
    uniforms: { ...weather, windows: { value: facade(rand) } },
    vertexShader,
    fragmentShader,
  });
}
export function blocks(scene, material, build, geo = new T.BoxGeometry()) {
  const obj = new T.Object3D(),
    matrices = [],
    colors = [],
    repeats = [];
  function box(x, y, z, w, h, d, hex, lean = 0, floors = 0) {
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    obj.rotation.z = lean;
    obj.updateMatrix();
    matrices.push(...obj.matrix.elements);
    colors.push(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
    repeats.push(Math.round(w / 2.7), floors);
  }
  build(box);

  geo.setAttribute("repeats", new T.InstancedBufferAttribute(new Float32Array(repeats), 2));
  const mesh = new T.InstancedMesh(geo, material, colors.length / 3);
  mesh.instanceMatrix.array.set(matrices);
  mesh.instanceColor = new T.InstancedBufferAttribute(new Float32Array(colors), 3);
  mesh.raycast = () => {};
  scene.add(mesh);
  return mesh;
}
const shadow = 0x485375,
  cream = 0xe9c7ac,
  amber = 0xffda84;
export function tower(box) {
  const x = 0,
    z = 0;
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
    box(x, y + 0.43, z, w + 0.18, 0.16, w * 0.55 + 0.25, amber);
  }
  for (let i = 0; i < 8; i++) box(x, 18 + i * 1.3, z, 0.64 - i * 0.054, 1.31, 0.55, i % 2 ? cream : red);
  box(x, 28, z, 0.49, 0.49, 0.49, amber);
}
function rooftops(box, x, y, z, w, d) {
  const left = x - w * 0.26;
  box(x + w * 0.21, y + 2.38, z, 2.64, 0.17, d * 0.44, cream);
  box(x + w * 0.21, y + 1, z + d * 0.21, 0.85, 1.6, 0.09, shadow);
  box(x + w * 0.21, y + 1.9, z + d * 0.22, 1.12, 0.09, 0.32, cream);
  box(x + w * 0.23 + 0.4, y + 0.245, z + 0.32, 2.3, 0.04, d * 0.56, 0x665f7c);
  const n = Math.floor(Math.abs(x + z)) % 3;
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
export const deckRise = 15;
export function railway(base) {
  const box = (x, y, ...args) => base(x, y + deckRise, ...args);
  box(-173, -7, -17, 466, 1.3, 4, 0x787087);
  for (const r of [-1, 1]) box(-173, -6.24, -17 + r * 0.83, 466, 0.24, 0.14, shadow);
  for (let i = -142; i < 60; i++) box(i, -6.31, -17, 0.29, 0.11, 2.5, 0x60556e);
  box(-173, -6.55, -14.95, 466, 0.25, 0.15, cream);
  for (let x = -240; x <= 60; x += 10) {
    box(x, -13 - deckRise * 0.5, -17, 1.7, 10.9 + deckRise, 2.7, 0x777392);
    box(x, -8, -17, 3, 0.8, 3.76, 0x79778c);
    box(x, -8.44, -17, 2.5, 0.22, 3.1, 0x564c70);
    box(x, -7.5, -15, 9.94, 0.26, 0.09, shadow);
    box(x, -6.89, -15, 9.94, 0.32, 0.16, 0xcdb59f);
    if (Math.abs(x) < 105) trestle(box, x);
    box(x, -4, -18.8, 0.16, 5, 0.2, shadow);
    box(x, -1.5, -17.46, 0.15, 0.15, 2.97, shadow);
    box(x, -1.71, -17, 0.14, 0.39, 0.14, shadow);
  }
  box(-173, -1.87, -17, 466, 0.05, 0.05, shadow);
}
function trestle(box, x) {
  box(x, -7.72, -15.47, 10, 0.22, 0.27, shadow);
  box(x, -7.06, -14.89, 9.99, 0.056, 0.06, shadow);
  box(x, -11.46, -15.59, 0.14, 6.26, 0.15, shadow);
  for (const y of [-9, -11, -13]) box(x, y, -15.56, 0.23, 0.079, 0.22, cream);
  for (const side of [-1, 1]) {
    box(x + side * 1.19, -8.73, -16, 0.24, 1.77, 0.38, 0x666680, -side * 0.63);
    box(x + side * 0.77, -7.08, -14.88, 0.16, 0.69, 0.13, 0x918391);
  }
  box(x, -7.49, -14.84, 0.99, 0.18, 0.22, shadow);
  box(x, -7.52, -14.72, 0.75, 0.096, 0.08, amber);
}
function pantograph(box, x) {
  box(x, -3.67, -17, 2.06, 0.24, 1.33, shadow);
  for (const side of [-1, 1]) {
    box(x + side * 0.55, -3.21, -17, 1.36, 0.09, 0.21, shadow, side * 0.63);
    box(x + side * 0.55, -2.43, -17, 1.36, 0.09, 0.21, shadow, -side * 0.63);
  }
  box(x, -2.04, -17, 0.43, 0.11, 1.45, shadow);
}
function riders(box, x, i) {
  for (let j = 0; j < 9; j++) {
    const wx = x - 5.2 + j * 1.3;
    const door = j === 1 || j === 7;
    box(wx, -4.61, -15.72, 1.04, 0.82, 0.08, (i + j) % 6 || door ? amber : 0x879299);
    if (door || (j + i) % 3 !== 1) continue;
    const ox = wx + Math.cos(5 * i + j) * 0.19,
      head = -4.68 + Math.sin(7 * j + i) * 0.11;
    box(ox, head, -15.65, 0.23, 0.27, 0.12, shadow);
    box(ox, head + 0.087, -15.64, 0.29, 0.132, 0.14, shadow);
    box(ox, head - 0.241, -15.64, 0.43, 0.26, 0.1, shadow);
  }
}
export function train(base) {
  const box = (x, y, ...args) => base(x, y + 0.12, ...args);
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
    box(x, -6.16, -17, 10.8, 0.18, 2.1, shadow);
    box(x, -5.88, -15.834, 11.72, 0.078, 0.1, 0x746477);
    if (i % 2) pantograph(box, x);
    riders(box, x, i);
    for (const offset of [-3.9, 3.9]) {
      box(x + offset, -4.97, -15.76, 1.36, 2.12, 0.07, 0xada5a7);
      box(x + offset, -4.97, -15.69, 0.055, 2.13, 0.05, shadow);
      box(x + offset, -6, -15.74, 1.46, 0.08, 0.24, shadow);
    }
  }
  box(53.96, -4.58, -17, 0.16, 1.1, 2.2, shadow);
  box(-5.96, -4.58, -17, 0.16, 1.1, 2.2, shadow);
  for (const z of [-17.8, -16.2]) {
    box(54, -5.48, z, 0.2, 0.32, 0.34, amber);
    box(-6, -5.48, z, 0.2, 0.27, 0.29, 0xf03822);
  }
}
const plaster = [0xcab4ba, 0x7b90aa, 0x9285a0, 0xe2c6ac, 0x8799a0, 0xb49599, 0xb4b6bf, 0xb6a59d];
function clearView(x, z) {
  return (x < railX && z < -38) || (x < 0 && z < -x * 0.46 + 10) || (x < 155 && z < -113);
}
function skylineBlock(box, rand, x, z) {
  const distance = Math.hypot(x, z);
  // Keep a view down the river to the stratovolcano, and the tower approach.
  if (distance > 230 || clearView(x, z)) return;
  const w = 10 + rand() * 6,
    d = 9 + rand() * 5;
  const stories = 2 + Math.round(rand() ** 2 * Math.min(24, (distance - 47) * 0.143));
  const y = stories * 3.15;
  const color = plaster[Math.floor(rand() * plaster.length)];
  box(x, y / 2 - 0.42, z, w, y, d, color, 0, stories);
  box(x, y - 0.34, z, w + 0.44, 0.39, d + 0.44, cream);
  box(x + w * 0.21, y + 1, z, 2.4, 2.7, d * 0.42, color);
  if (rand() < 0.4) {
    box(x + w * 0.21, y + 3.4, z, 0.11, 3.2, 0.12, shadow);
    box(x + w * 0.21, y + 4.4, z, 1.54, 0.09, 0.11, shadow);
    box(x + w * 0.21, y + 5, z, 0.16, 0.16, 0.16, amber);
  }
  if (distance < 110) rooftops(box, x, y, z, w, d);
  if (distance < 100 || stories < 12) return;
  for (const side of [-1, 1]) {
    box(x + w * 0.41 * side, y / 2, z, 0.7, y + 1, d + 0.3, cream);
    box(x, y / 2, z + d * 0.41 * side, w + 0.3, y + 1, 0.7, cream);
  }
}
function house(box, rand, x, z) {
  const w = 7 + rand() * 3,
    y = rand() < 0.68 ? 6 : 3.3,
    d = 7;
  const color = plaster[Math.floor(rand() * plaster.length)];
  box(x, y / 2 - 0.38, z, w, y, d, color, 0, Math.round(y / 3));
  box(x, y - 0.38, z, w + 0.57, 0.3, d + 0.84, shadow);
  const tile = rand() < 0.25 ? 0xa05454 : 0x505975;
  for (const sign of [-1, 1]) {
    box(x + sign * w * 0.25, y + 0.26, z, w * 0.62, 0.28, d + 0.98, tile, -sign * 0.37);
    box(x + sign * w * 0.25, y - 0.39, z, w * 0.5, 1.18, d - 0.1, color, -sign * 0.37);
  }
  box(x, y + 1.12, z, 0.38, 0.33, d + 1.08, shadow);
  if (rand() < 0.61) box(x + 2, y + 1, z, 0.076, 4, 0.076, shadow);
  const street = z - Math.sign(z) * d * 0.5;
  box(x - 1.72, 0.78, street, 1.3, 2.31, 0.18, 0x52455a);
  box(x - 1.72, 1.08, street, 0.78, 1.14, 0.22, 0x815847);
  box(x - 1.72, 2.03, street, 2.16, 0.16, 1.27, tile);
  box(x, 2.65, z, w + 0.4, 0.32, d + 0.38, cream);
  if (y > 5 && rand() < 0.64) {
    box(x + 1.12, 3.16, street, 3.37, 1.04, 0.93, shadow);
    box(x + 1.12, 3.62, street, 3.5, 0.11, 1, cream);
  }
}
// Keep the railway clear to the vanishing point and open a stage for
// the observation wheel across the low rooftops.
function eastView(x, z) {
  if (x >= 57 && x <= railX + 10) return true;
  return x > railX && Math.abs(z - 14) < 53;
}
export function district(box, rand) {
  for (let x = -209; x <= 209; x += 19) {
    for (let z = -209; z <= 55; z += 19) {
      if (Math.abs(z) < 88 && x < -30 && x > -90) continue;
      if (Math.abs(z) < 72 && Math.abs(x) < 89) continue;
      if (eastView(x, z)) continue;
      skylineBlock(box, rand, x + rand() * 2, z + rand() * 2);
    }
  }
  outskirts(box, rand);
  flats(box, rand);
}
// Low-rise flats beneath the mast, behind the railway cutting.
function flats(box, rand) {
  for (let x = 106; x < 155; x += 19) {
    for (let z = -127; z >= -188; z -= 20) {
      if (z < -146 && x === 125) continue;
      const floors = 3 + Math.floor(rand() * 5),
        y = floors * 3;
      box(x, y * 0.5 - 0.4, z, 12, y, 14, plaster[floors], 0, floors);
      box(x, y - 0.35, z, 12.42, 0.46, 14.42, cream);
      box(x - 2, y + 0.85, z + 1, 3.12, 2.28, 6.1, plaster[floors]);
    }
  }
}
function outskirts(box, rand) {
  for (let z = -55; z >= -124; z -= 12) house(box, rand, 61, z);
  for (let z = -40; z <= 40; z += 13) {
    if (Math.abs(z) > 12) house(box, rand, -83, z);
    house(box, rand, 98, z);
  }
}
