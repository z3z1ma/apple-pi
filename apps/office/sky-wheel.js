import { curvature } from "./voyage-sky.js";
import * as T from "./graphics.js";
import { blocks } from "./sky-town.js";

// A slow observation wheel across the railway. The rim turns as one piece;
// each cabin follows a point on it without inheriting the wheel's rotation.
const radius = 36,
  count = 32,
  step = (Math.PI * 2) / count;
const steel = 0x445375,
  enamel = 0xffebcd,
  ruby = 0xd94b40,
  cable = 0x967786;
const bulb = 0xffff00,
  windowLight = 0x00ffff;
const colors = [0xd94b42, 0xed843e, 0xf8b044, 0x49a698, 0x4282b3, 0x735ca2, 0xcd6589, 0xe04944];
function foundation(box) {
  for (const sign of [-1, 1]) {
    for (const face of [-1, 1]) {
      box(sign * 9, -21, face * 5.1, 1.32, 46, 1.35, enamel, sign * Math.atan(18 / 42), -1);
      box(sign * 9, -21, face * 6, 0.42, 46, 0.48, ruby, sign * Math.atan(18 / 42), -1);
    }
    box(sign * 18, -41, 0, 5, 5, 14, steel, 0, -1);
  }
  for (const side of [-1, 1]) box(0, -32, side * 5.1, 28, 0.79, 1, ruby, 0, -1);
  box(0, 0, 0, 3, 3, 13, steel, 0, -1);
}
function chord(box, a, r, b, q, z, width, color) {
  const x = r * Math.cos(a),
    y = r * Math.sin(a),
    dx = q * Math.cos(b) - x,
    dy = q * Math.sin(b) - y;
  box(x + dx / 2, y + dy / 2, z, Math.hypot(dx, dy) + 0.05, width, width, color, Math.atan2(dy, dx));
}
function cabin(box, i, a) {
  const paint = colors[Math.floor(i / 4)];
  const part = (x, y, z, w, h, d, color) => box(x, y, z, w, h, d, color, 0, 1 + a);
  part(0, -0.48, 0, 0.39, 0.98, 0.45, steel);
  part(0, -1.05, 0, 2.68, 0.32, 2.68, paint);
  part(0, -1.85, 0, 2.4, 1.38, 2.47, windowLight);
  part(0, -2.85, 0, 2.49, 0.77, 2.55, paint);
  part(0, -3.3, 0, 1.88, 0.19, 2.17, steel);
  for (const s of [-1, 1]) part(s * 1.15, -1.86, 0, 0.19, 1.36, 2.59, paint);
  part(0, -1.86, 1.25, 0.11, 1.36, 0.08, steel);
  part(0, -2.48, 1.29, 2.5, 0.13, 0.1, bulb);
}
function rim(box) {
  foundation(box);
  for (let i = 0; i < count; i++) {
    const a = i * step,
      b = a + step,
      m = (a + b) / 2;
    cabin(box, i, a);
    for (const z of [-1.64, 1.64]) {
      chord(box, a, radius, b, radius, z, 0.42, ruby);
      chord(box, a, 33.6, b, 33.6, z, 0.24, enamel);
      chord(box, a, radius, m, 33.55, z, 0.18, enamel);
      chord(box, m, 33.55, b, radius, z, 0.18, enamel);
    }
    chord(box, a, 2, a, 36, 1.6, i % 2 ? 0.12 : 0.23, i % 2 ? cable : enamel);
    chord(box, a, 5, m, 17, 1.65, 0.12, cable);
    chord(box, m, 17, b, 5, 1.65, 0.12, cable);
    chord(box, a, 5, b, 5, 1.86, 0.32, ruby);
    chord(box, a, 35.96, b, 35.96, 1.9, 0.26, bulb);
    box(radius * Math.cos(a), radius * Math.sin(a), 0, 0.61, 0.61, 3.8, steel);
    if (i % 2 === 0) box(0, 0, 6.75, 6.42, 0.64, 0.8, ruby, a);
    if (i % 2 === 0) chord(box, a, 1.32, a, 2.72, 7.36, 0.51, bulb);
    if (i % 4 === 0) box(0, 0, 7.4, 1.94, 0.45, 0.39, bulb, a);
    if (i % 2 === 0) chord(box, a, 3.5, a, 33.6, 1.9, 0.18, bulb);
  }
}
const spin = `${curvature}
uniform float time,night,rain,dusk;
mat2 turn(float angle){float c=cos(angle),s=sin(angle);return mat2(c,s,-s,c);}
vec3 lantern(float angle){
 float t=.5+.5*sin(3.*angle-time*.26);
 return mix(vec3(1.,.27,.34),vec3(1.,.91,.49),t);
}`;
const vertexShader = `${spin}
attribute vec2 repeats;
varying vec3 color;
void main(){
 float angle=time*.036;
 float joint=repeats.y;
 vec3 p=(instanceMatrix*vec4(position,1.)).xyz;
 if(joint==0.)p.xy=turn(angle)*p.xy;
 if(joint>=1.)p.xy+=turn(angle+joint-1.)*vec2(${radius}.,0.);
 vec3 ink=instanceColor;
 bool bulb=ink.r==1.&&ink.b==0.;
 bool pane=ink.g==1.&&ink.r==0.;
 if(pane)ink=vec3(.21,.335,.48);
 if(bulb)ink=vec3(.98,.72,.46);
 float dark=smoothstep(.44,.94,night);
 float glow=smoothstep(.24,.76,night+.27*rain);
 vec3 sun=mix(vec3(1.,.93,.87),vec3(1.,.66,.56),dusk);
 vec3 paint=ink*sun*(.74+.22*normal.z);
 paint=mix(paint,vec3(.05,.074,.154)+.24*ink,dark);
 float seaDistance=distance(cameraPosition.xz,modelMatrix[3].xz);
 p.y-=horizonDrop(seaDistance);
 float alpha=clamp(seaDistance*.002+.35*rain,.12,.86);
 vec3 air=mix(vec3(.994,.823,.803),vec3(.935,.456,.474),dusk);
 air=mix(air,vec3(.566,.66,.79),rain);
 air=mix(air,vec3(.22,.315,.52),dark);
 color=mix(paint,air,alpha);
 if(bulb)color=mix(color,lantern(atan(p.y,p.x)),glow);
 if(pane)color=mix(color,vec3(1.,.825,.531),glow*.89);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;
export function wheel(group, weather) {
  const material = new T.ShaderMaterial({
    uniforms: weather,
    vertexShader,
    fragmentShader: `varying vec3 color;
 void main(){ gl_FragColor=vec4(color,1.);}`,
  });
  const frame = blocks(group, material, rim);
  frame.rotation.y = -1.74;
  frame.position.set(136, 43, 14);
  glow(frame, weather);
}

// Diffusion on the brightest bulbs only. Same local frame as the steelwork.
function glow(frame, weather) {
  const geo = new T.PlaneGeometry();
  const halos = new T.InstancedMesh(
    geo,
    new T.ShaderMaterial({
      uniforms: weather,
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      vertexShader: `${spin}
 varying vec2 radial;varying vec3 color;
 void main(){
  float i=float(gl_InstanceID);
  float angle=i*${step}+time*.036;
  bool center=i==${count}.;
  float radius=center?0.:${radius}.;
  vec2 p=turn(angle)*vec2(radius,0.);
  p.y-=horizonDrop(distance(cameraPosition.xz,modelMatrix[3].xz));
  vec4 mv=modelViewMatrix*vec4(p,center?7.8:2.2,1.);
  mv.xy+=position.xy*(center?21.:10.4);
  radial=position.xy*2.;
  color=(center?vec3(1.,.57,.21):lantern(angle))*smoothstep(.22,.82,night+.21*rain);
  color*=1.-smoothstep(363.,452.,distance(cameraPosition,modelMatrix[3].xyz));
  gl_Position=projectionMatrix*mv;
 }`,
      fragmentShader: `varying vec2 radial;varying vec3 color;
 void main(){float r=length(radial);
 gl_FragColor=vec4(color,(exp(-5.2*r)+.12*(1.-smoothstep(0.,1.,r)))*.8);}`,
    }),
    count + 1,
  );
  geo.boundingSphere = new T.Sphere(new T.Vector3(), radius + 6);
  halos.raycast = () => {};
  frame.add(halos);
}
