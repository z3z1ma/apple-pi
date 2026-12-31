import { hills } from "./sky-alpine.js";
import * as T from "./graphics.js";

// Paint in cylindrical strips. The ridge line stays still while the upper air
// rolls past it. A brush stroke is pigment or coverage, never a sprite in 3D.
const width = 4096;
function wash(h, draw, w = width) {
  const paper = document.createElement("canvas");
  paper.width = w;
  paper.height = h;
  const c = paper.getContext("2d");
  draw(c);
  const tex = new T.CanvasTexture(paper);
  tex.wrapS = T.RepeatWrapping;
  return tex;
}
function dab(c, x, y, w, h) {
  const width = c.canvas.width;
  c.beginPath();
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  if (x - w < 0 || x + w > width) {
    const wrap = x + (x < width / 2 ? width : -width);
    c.moveTo(wrap + w, y);
    c.ellipse(wrap, y, w, h, 0, 0, Math.PI * 2);
  }
  c.fill();
}
function layer(c, path, tone, x, y) {
  c.fillStyle = tone;
  c.save();
  c.translate(x, y);
  c.fill(path);
  if (x < 340 || x > width - 340) {
    c.translate(x < width / 2 ? width : -width, 0);
    c.fill(path);
  }
  c.restore();
}
function cumulus(c, rand, x, y, size) {
  const path = new Path2D(),
    rim = new Path2D();
  const peak = rand() - 0.5;
  for (let i = 0; i < 28; i++) {
    const t = rand() * 2 - 1,
      radius = (0.035 + rand() * 0.17) * (1 - Math.abs(t) * 0.77),
      height = Math.exp(-6 * (t - peak) ** 2) * (size * 0.46);
    const u = t * size,
      v = -radius * size - rand() * height;
    path.moveTo(u, v);
    path.ellipse(u, v, size * radius * 1.44, size * radius, 0, 0, Math.PI * 2);
    path.moveTo(u, 0);
    path.ellipse(u, -0.038 * size, size * radius * 1.8, size * 0.066, 0, 0, Math.PI * 2);
    for (let j = 0; j < 6; j++) {
      const a = rand() * Math.PI * 2,
        dx = u + Math.cos(a) * radius * size * 1.34,
        dy = v + Math.sin(a) * radius * size * 0.94,
        r = radius * size * rand() * 0.36;
      rim.moveTo(dx, dy);
      rim.ellipse(dx, dy, r * 1.22, r, 0, 0, Math.PI * 2);
    }
  }
  path.addPath(rim);
  c.globalAlpha = 0.9;
  layer(c, path, "#fff", x, y);
  c.globalAlpha = 0.63;
  layer(c, path, "#ccc", x + size * 0.021, y + size * 0.035);
  c.globalAlpha = 0.32;
  layer(c, path, "#555", x + size * 0.033, y + size * 0.1);
  c.globalAlpha = 0.14;
  layer(c, rim, "#fff", x - size * 0.04, y + size * 0.007);
  for (let i = 0; i < 18; i++) {
    c.fillStyle = i % 3 ? "#eee" : "#999";
    dab(
      c,
      x + size * (rand() - 0.5) * 2,
      y + size * (rand() * 0.21 - 0.08),
      size * (rand() * 0.49 + 0.16),
      rand() * size * 0.019 + 0.48,
    );
  }
}
function clouds(c, rand) {
  for (let i = 0; i < 62; i++) {
    const s = i < 9 ? 137 + rand() * 105 : 32 + rand() * 112;
    const x = (((i % 9) + 0.3 + rand() * 0.42) * width) / 9,
      y = i < 9 ? 710 + rand() * 137 : 440 + rand() * 510;
    cumulus(c, rand, x, y, s);
  }
  c.globalAlpha = 0.34;
  c.fillStyle = "#fff";
  for (let i = 0; i < 150; i++) dab(c, rand() * width, 270 + rand() * 650, rand() * 170 + 11, rand() * 2 + 0.45);
}
function stars(c, rand) {
  for (let i = 0; i < 1900; i++) {
    const r = 0.37 + rand() ** 7 * 1.16;
    const x = rand() * 2048,
      y = rand() * 512;
    c.fillStyle = i % 3 ? "#f3f6ff" : "#ffdda1";
    c.globalAlpha = 0.32 + rand() * 0.66;
    dab(c, x, y, r, r * 0.78);
    if (r > 1.29) {
      c.globalAlpha = 0.25;
      dab(c, x, y, r * 3, 0.48);
      dab(c, x, y, 0.52, r * 2.4);
      c.globalAlpha = 0.08;
      dab(c, x, y, r * 2.6, r * 2.3);
    }
  }
}
const vertexShader = `varying vec2 pano;
varying vec3 dir;
void main(){
 pano=uv;dir=vec3(-position.x,position.y,-position.z);
 gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*dir,1.)).xyww;
}`;
// Display-space inks: match the screen-space palette of the town, including
// when the campus luminaires fade up. Independent of the local shadow map.
const fragmentShader = `varying vec2 pano;
varying vec3 dir;
uniform sampler2D vapor,land,sparks;
uniform float rain,night,time,dusk;
uniform vec3 solar,lunar;
vec3 clouds(vec3 sky, vec2 uv, float h, float glow, float dark) {
 vec4 cloud=texture2D(vapor,uv+vec2(time*.00051,0.));
 vec3 shadow=mix(vec3(.655,.676,.816),vec3(.43,.318,.574),dusk);
 vec3 lit=mix(vec3(1.,.994,.911),vec3(1.,.63,.445),dusk);
 shadow=mix(shadow,vec3(.105,.133,.27),dark);
 lit=mix(lit,vec3(.324,.423,.64),dark);
 float rim=smoothstep(.84,1.,cloud.r);
 vec3 fluff=mix(shadow,lit,smoothstep(.61,.91,cloud.r));
 fluff+=rim*(vec3(.17,.22,.28)*dusk+glow*vec3(.5,.45,.22));
 fluff=mix(fluff,mix(vec3(.35,.42,.55),vec3(.09,.125,.21),dark)+cloud.r*.082,rain*.94);
 float weight=smoothstep(.03,.14,h)*(1.-smoothstep(.84,.993,h));
 return mix(sky,fluff,cloud.a*weight);
}
vec3 mountains(vec3 sky, vec2 uv, float dark, float glow) {
 vec4 ridge=texture2D(land,vec2(uv.x,(uv.y*1024.+28.)/384.));
 float snow=smoothstep(.74,.97,ridge.r);
 float village=smoothstep(.27,.55,ridge.r-ridge.b);
 vec3 alpenglow=ridge.rgb*vec3(.736,.568,.76)+vec3(.278,.19,.105)*snow;
 vec3 pigment=mix(ridge.rgb,alpenglow,dusk);
 pigment+=glow*vec3(.39,.21,.125);
 vec3 blue=ridge.rgb*vec3(.16,.248,.48)+vec3(.021,.04,.059);
 blue+=village*vec3(.86,.54,.17);
 pigment=mix(pigment,blue,dark);
 pigment=mix(pigment,sky,rain*.72);
 // Below the panorama, dissolve the last painted row into valley
 // haze instead of stretching villages into columns when viewed from above.
 vec3 valley=mix(vec3(.886,.736,.692),vec3(.625,.336,.433),dusk);
 valley=mix(valley,vec3(.188,.267,.43),dark);
 valley=mix(valley,sky,rain*.72);
 return mix(valley,mix(sky,pigment,ridge.a),smoothstep(-.02,.04,uv.y));
}
void main(){
 vec3 d=normalize(dir);
 float h=max(d.y,0.);
 float dark=smoothstep(.52,1.,night);
 vec2 uv=vec2(pano.x,(pano.y-.5)*2.);
 float sun=length(d-solar);
 float moon=length(d-lunar);
 float direct=(1.-rain)*(1.-smoothstep(.61,.74,night));
 float glow=exp(-sun*3.4)*direct;
 vec3 horizon=mix(vec3(1.,.865,.738),vec3(1.,.6,.332),dusk);
 horizon=mix(horizon,vec3(.28,.372,.586),dark);
 vec3 middle=mix(vec3(.337,.708,.914),vec3(.949,.423,.447),dusk);
 middle=mix(middle,vec3(.088,.16,.354),dark);
 vec3 sky=mix(horizon,middle,smoothstep(.06,.48,h));
 vec3 upper=mix(vec3(.17,.426,.76),vec3(.232,.27,.555),dusk);
 sky=mix(sky,mix(upper,vec3(.035,.042,.155),dark),smoothstep(.38-.19*dusk,.98-.27*dusk,h));
 vec3 storm=mix(vec3(.32,.409,.55)+.33*(1.-h),vec3(.06,.093,.166)+.13*(1.-h),dark);
 sky=mix(sky,storm,rain*.97);
 vec4 star=texture2D(sparks,uv);
 sky+=star.rgb*star.a*dark*(1.-rain)*(1.-smoothstep(.84,.995,h));
 sky+=dark*vec3(.52,.71,.88)*exp(-moon*9.)*(1.-rain);
 float disc=1.-smoothstep(.037,.039,moon);
 sky=mix(sky,vec3(1.,.984,.895),disc*dark*(1.-rain));
 sky=clouds(sky,uv,h,glow,dark);
 sky=mix(sky,vec3(1.,.77,.487),glow);
 sky+=vec3(.67,.376,.16)*glow+vec3(1.,.56,.27)*exp(-sun*19.)*direct;
 sky=mix(sky,vec3(1.,1.,.918),(1.-smoothstep(.046,.048,sun))*direct);
 // The alpine ridge recedes to either side of the strait.
 float offshore=smoothstep(86.,410.,cameraPosition.z);
 float coast=smoothstep(.07,.43,d.z+.38*offshore);
 vec3 peaks=mountains(sky,uv,dark,glow);
 vec3 sea=mix(vec3(.344,.637,.784),vec3(.764,.447,.451),dusk);
 sea=mix(sea,vec3(.133,.222,.397),dark);
 sea=mix(sea,mix(vec3(.62,.719,.814),vec3(.17,.213,.298),dark),rain);
 sky=mix(peaks,sky,coast);
 // At sea the ocean continues to the geometric horizon in every direction.
 sky=mix(sky,sea,max(coast,smoothstep(80.,131.,cameraPosition.z))*(1.-smoothstep(-.003,0.,d.y)));
 gl_FragColor=vec4(sky,1.);
}`;
export function air(group, weather, rand) {
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 64, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        ...weather,
        vapor: { value: wash(1024, (c) => clouds(c, rand)) },
        land: { value: wash(384, (c) => hills(c, rand)) },
        sparks: { value: wash(512, (c) => stars(c, rand), 2048) },
      },
      vertexShader,
      fragmentShader,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = 1000;
  sky.raycast = () => {};
  group.add(sky);
  swifts(group, weather);
  return sky.material.uniforms.land;
}

// A small flight follows the bend of the canal. The leader banks, the others
// follow the same arc with a lag; wing tips fold independently on the upstroke.
function swifts(group, weather) {
  const geometry = new T.BufferGeometry();
  const points = [];
  for (const side of [-1, 1]) {
    points.push(
      0,
      0,
      0.24,
      0,
      0,
      -0.2,
      0.34 * side,
      0.09,
      0.14,
      0,
      0,
      -0.2,
      0.34 * side,
      0.09,
      0.14,
      0.32 * side,
      0.07,
      -0.09,
      0.34 * side,
      0.09,
      0.14,
      0.32 * side,
      0.07,
      -0.09,
      0.74 * side,
      -0.24,
      -0.18,
    );
  }
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  const birds = new T.InstancedMesh(
    geometry,
    new T.ShaderMaterial({
      uniforms: weather,
      side: T.DoubleSide,
      vertexShader: `uniform float time;
 void main(){
  float i=float(gl_InstanceID);
  float phase=time*.144-i*.051;
  float t=time*11.+i*4.;
  vec3 p=position;
  p.y+=(.23+.37*sin(t))*abs(p.x);
  vec3 forward=normalize(vec3(-.67*sin(phase),0.,cos(phase)));
  vec3 right=vec3(forward.z,-.26,-forward.x);
  vec3 center=vec3(-41.+(21.+6.*sin(i*3.8))*cos(phase),17.+3.*cos(phase*2.)+sin(i*4.),36.*sin(phase));
  vec3 world=center+right*p.x+forward*p.z+vec3(0.,p.y,0.);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
 }`,
      fragmentShader: `uniform float rain,night;
 void main(){vec3 ink=mix(vec3(.28,.235,.304),vec3(.47,.53,.62),rain);
 gl_FragColor=vec4(ink*(1.-night*.83),1.);}`,
    }),
    9,
  );
  birds.raycast = () => {};
  birds.frustumCulled = false;
  group.add(birds);
}
