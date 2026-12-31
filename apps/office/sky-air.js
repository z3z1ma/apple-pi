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
function patch(c, tone, points) {
  c.beginPath();
  c.fillStyle = tone;
  for (const [x, y] of points) c.lineTo(x, y);
  c.closePath();
  c.fill();
}
function volcano(c, rand) {
  c.save();
  c.translate(width / 2 + 22, 0);
  const slope = (x) => 106 + Math.max(0, Math.abs(x) - 27) ** 0.8 * 1.83;
  const ridge = [];
  for (let x = -512; x <= 512; x += 3) ridge.push([x, slope(x) + rand() * 3]);
  patch(c, "#998ba8", [...ridge, [512, 390], [-512, 390]]);
  c.clip();
  patch(c, "#c2a1b3", [
    [0, 85],
    [440, 190],
    [412, 347],
    [95, 235],
  ]);
  for (let i = 0; i < 230; i++) {
    const x = rand() * 310 - 155,
      y = slope(x),
      ex = x * (1.35 + rand() * 1.6),
      ey = y + rand() * 165;
    patch(c, i % 2 ? "#706d973b" : "#ffe0c643", [
      [x, y],
      [x + rand() * 23, y],
      [ex, ey],
    ]);
  }
  const snow = [];
  for (let x = -185; x <= 185; x += 4) snow.push([x, 155 + Math.cos(x * 0.07) * 9 + rand() * 21 + Math.abs(x) * 0.17]);
  patch(c, "#fff2dc", [[-185, 66], ...snow, [185, 66]]);
  for (let i = 0; i < 124; i++) {
    const x = rand() * 300 - 150,
      y = 115 + rand() * 56;
    patch(c, x < 25 ? "#b9b0ca" : "#dfc3c9", [
      [x, y],
      [x * 1.38 - 10, y + 66],
      [x * 1.5 + 8, y + 76],
    ]);
  }
  c.restore();
}
function hills(c, rand) {
  volcano(c, rand);
  for (let i = 0; i < 3; i++) {
    const edge = [];
    let drift = 0;
    for (let x = 0; x <= width; x += 2) {
      drift = 0.94 * drift + rand() * 5 - 2.5;
      const a = (x * Math.PI * 2) / width;
      const y =
        241 +
        i * 41 +
        Math.cos(a * 7 + i) * 22 +
        Math.sin(22 * a + i) * 8 +
        Math.cos(4 * a - i) * 19 +
        drift * Math.min(1, x / 65, (width - x) / 65);
      edge.push([x, y]);
    }
    patch(c, ["#caa6b2", "#a493ab", "#827e99"][i], [[0, 384], ...edge, [width, 384]]);
  }
}
function stars(c, rand) {
  c.fillStyle = "#fff";
  for (let i = 0; i < 310; i++) {
    const r = 0.47 + rand() ** 6 * 0.93;
    c.globalAlpha = 0.33 + 0.66 * rand();
    dab(c, rand() * 1024, rand() * 512, r, r * 0.52);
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
uniform float rain,night,time;
void main(){
 vec3 d=normalize(dir);
 float h=max(d.y,0.);
 float sunset=4.*night*(1.-night);
 float u=pano.x;
 float v=(pano.y-.5)*2.;
 float sun=length(d-normalize(vec3(-.62, .86-night*.97, -.79)));
 float moon=length(d-normalize(vec3(.51,.46,-.85)));
 float glow=exp(-sun*3.6)*(1.-night);
 vec3 horizon=mix(vec3(1.,.837,.686),vec3(.24,.31,.52),night);
 vec3 sky=mix(horizon, mix(vec3(.39,.743,.91),vec3(.08,.16,.335),night),smoothstep(.09,.53,h));
 sky=mix(sky,mix(vec3(.145,.4,.72),vec3(.038,.053,.164),night),smoothstep(.38,1.,h));
 sky+=sunset*vec3(.35,.095,.06)*(1.-h);
 sky=mix(sky,vec3(.325,.424,.54)*(1.-.72*night)+.25*(1.-h)*(1.-night),rain*.973);
 sky+=texture2D(sparks,vec2(u*4.,v)).a*night*night*(1.-rain);
 sky+=night*vec3(.52,.71,.88)*exp(-moon*10.)*(1.-rain);
 sky=mix(sky,vec3(.97,.98,.90),(1.-smoothstep(.031,.033,moon))*night*(1.-rain));
 vec4 cloud=texture2D(vapor,vec2(u+time*.00055,v));
 vec3 shadow=mix(vec3(.69,.68,.815),vec3(.105,.124,.26),night);
 vec3 lit=mix(vec3(1.,.994,.887),vec3(.285,.355,.545),night);
 vec3 fluff=mix(shadow,lit,smoothstep(.58,.98,cloud.r));
 fluff+=sunset*vec3(.29,.096,.01);
 fluff=mix(fluff,shadow,rain*.85);
 sky=mix(sky,fluff,cloud.a*smoothstep(.025,.09,h)*(1.-smoothstep(.83,.99,h)));
 sky=mix(sky,vec3(1.,.842,.587),glow*(1.-rain)); sky+=vec3(.59,.36,.16)*glow*(1.-rain);
 sky=mix(sky,vec3(1.,1.,.88),(1.-smoothstep(.041,.043,sun))*(1.-rain)*(1.-smoothstep(.56,.92,night)));
 vec4 ridge=texture2D(land,vec2(u,(v*1024.+28.)/384.));
 vec3 pigment=mix(ridge.rgb,ridge.rgb*vec3(.15,.22,.36),night);
 pigment=mix(pigment,sky,rain*.69);
 sky=mix(sky,pigment,ridge.a);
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
        sparks: { value: wash(512, (c) => stars(c, rand), 1024) },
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
