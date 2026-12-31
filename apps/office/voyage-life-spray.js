import * as T from "./graphics.js";
import { evening } from "./atmosphere.js";
import { swell } from "./ocean-wave.js";

// Instance a whole fountain rather than streaming individual drops from JS.
// Its centre stays behind as the animal swims away. The lowest row of cards
// spreads into a broken circle on the same displacement field as the ocean.
const vertexShader = `
uniform float time,night,rain,dusk;
${swell}
attribute vec4 source;
attribute vec2 style;
varying vec2 uvSpot;
varying vec4 ink;
void main(){
 float n=position.z;
 vec3 f=fract(vec3(.618034,.394319,.2787)*(n+11.73));
 float theta=n*2.4+source.x;
 vec2 ray=vec2(cos(theta),sin(theta));
 float radius=style.x;
 float age=time-source.w;
 if(age>3. || age<0.){gl_Position=vec4(2.,2.,2.,1.);return;}
 float t=age-.31*f.y;
 float a=0., span=0.;
 vec3 p=source.xyz;
 vec2 corner=position.xy;
 if(style.y>1.5){
   // Exhaled mist opens out as it rises, then blows downwind.
   t=age-.73*f.y;
   float u=max(t,0.);
   p.xz+=ray*(.045+u*f.x*(.91+f.z))*radius;
   p.x+=u*u*1.08;
   p.y+=radius*u*((7.6+3.2*f.z)-2.98*u);
   span=radius*(.19+.68*u)*(.52+f.y);
   corner.y*=1.4;
   float nearView=smoothstep(2.,30.,distance(p,cameraPosition));
   a=step(0.,t)*(1.-smoothstep(.19,2.24,t))*(.12+.21*nearView);
 }else if(n<55.){
   float u=age*(style.y>.5?.68:1.);
   p.xz+=ray*radius*(.33+u*1.14+.41*f.z);
   p.y=seaLevel(p.xz).x+.053+.035*f.x;
   span=radius*(.19+.42*f.y);
   a=(1.-smoothstep(.09,1.66,u))*.88;
   corner*=vec2(1.3,.28);
 }else if(style.y<.5){
   float speed=sqrt(radius);
   p.xz+=ray*(.17*radius+speed*t*(.74+1.89*f.x));
   p.y+=t*(speed*(2.38+3.46*f.z)-4.9*t);
   span=speed*(.055+.105*f.y);
   corner.y*=1.3;
   a=step(0.,t)*(1.-smoothstep(.38,1.32,t/speed));
 }
 vec4 v=modelViewMatrix*vec4(p,1.);
 float dist=length(v.xyz);
 float visible=smoothstep(.45,2.1,dist)*(1.-smoothstep(72.,185.-54.*rain,dist));
 v.xy+=corner*span;
 uvSpot=position.xy*2.;
 vec3 pearl=mix(vec3(.96,1.,1.),vec3(1.,.79,.59),dusk*(1.-rain));
 ink=vec4(mix(pearl,vec3(.35,.82,1.),smoothstep(.6,1.,night)),a*visible*(1.-.21*rain));
 gl_Position=projectionMatrix*v;
}`;
const fragmentShader = `varying vec2 uvSpot; varying vec4 ink;
void main(){gl_FragColor=vec4(ink.rgb,ink.a*(1.-smoothstep(.02,1.,dot(uvSpot,uvSpot))));}`;
const capacity = 48;
function fountain() {
  const geo = new T.InstancedBufferGeometry(),
    p = [],
    ix = [];
  for (let i = 0; i < 128; i++) {
    const k = i * 4;
    p.push(-0.5, -0.5, i, 0.5, -0.5, i, 0.5, 0.5, i, -0.5, 0.5, i);
    ix.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  geo.setIndex(ix);
  geo.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  geo.setAttribute("source", new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4));
  geo.setAttribute("style", new T.InstancedBufferAttribute(new Float32Array(capacity * 2), 2));
  return geo;
}
export function spindrift(group) {
  const geo = fountain(),
    { source, style } = geo.attributes;
  const uniforms = { time: { value: 0 }, night: { value: 0 }, rain: { value: 0 }, dusk: { value: 0 } };
  const mesh = new T.Mesh(
    geo,
    new T.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false }),
  );
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.name = "Breath & spray";
  group.add(mesh);
  let serial = 0;
  geo.instanceCount = 0;
  const calls = [];
  function emit(frame, x, y, z, radius, kind) {
    const { time, voyage, eye } = frame;
    if ((x - eye.x) ** 2 + (z - eye.z) ** 2 > 190 ** 2) return;
    if (geo.instanceCount >= capacity) return;
    const cursor = geo.instanceCount++;
    source.setXYZW(cursor, x, y, z, time);
    style.setXY(cursor, radius, kind === "breath" ? 2 : kind === "foam" ? 1 : 0);
    source.needsUpdate = style.needsUpdate = true;
    if (voyage && kind && kind !== "foam" && (voyage.x - x) ** 2 + (voyage.z - z) ** 2 <= 60 ** 2)
      calls.push({ x, z, kind, id: `sea-${++serial}`, time });
  }
  function update({ time, night, rain, voyage }) {
    uniforms.time.value = time;
    uniforms.night.value = night;
    uniforms.dusk.value = evening(night);
    uniforms.rain.value = rain;
    // Bursts are in emission order. Retire expired fountains together.
    let expired = 0;
    while (expired < geo.instanceCount && time - source.getW(expired) > 2.8) expired++;
    if (expired) {
      source.array.copyWithin(0, 4 * expired, 4 * geo.instanceCount);
      style.array.copyWithin(0, 2 * expired, 2 * geo.instanceCount);
      geo.instanceCount -= expired;
      source.needsUpdate = style.needsUpdate = true;
    }
    mesh.visible = geo.instanceCount > 0;
    while (calls.length && time - calls[0].time > 0.5) calls.shift();
    if (voyage) voyage.calls = calls;
    else calls.length = 0;
  }
  return { emit, update };
}
