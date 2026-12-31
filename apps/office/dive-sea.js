import * as T from "./graphics.js";

// Periodic slope field. Push sunlight through it once, counting the rays
// that converge at each texel. GB carry surface slopes; A is broader swell.
function waves() {
  const size = 256,
    n = size * size,
    mask = size - 1;
  const data = new Uint8ClampedArray(n * 4),
    flux = new Float32Array(n);
  const harmonics = [
    [3, 2, 1],
    [-1, 4, 0.78],
    [6, -1, 0.69],
    [3, 6, 0.6],
    [-6, 5, 0.49],
    [8, 4, 0.49],
    [1, 10, 0.48],
    [12, -5, 0.42],
    [-9, 12, 0.37],
    [14, 9, 0.31],
    [-17, 2, 0.24],
    [5, 19, 0.22],
    [22, 7, 0.16],
  ];
  for (const wave of harmonics) wave[2] /= Math.hypot(wave[0], wave[1]);
  const sine = Float32Array.from({ length: size }, (_, i) => Math.sin((i * 2 * Math.PI) / size));
  const index = (x, y) => (x & mask) + size * (y & mask);
  for (let i = 0; i < n; i++) {
    const x = i & mask,
      y = i >> 8;
    let dx = 0,
      dy = 0;
    for (let j = 0; j < harmonics.length; j++) {
      const [u, v, h] = harmonics[j];
      const slope = h * sine[(x * u + y * v + 83 * j) & mask];
      dx += u * slope;
      dy += v * slope;
    }
    data[4 * i + 1] = 128 + dx * 48;
    data[4 * i + 2] = 128 + dy * 48;
    data[4 * i + 3] =
      105 +
      54 * sine[(x + y) & mask] +
      47 * sine[(2 * x - y) & mask] +
      28 * sine[(2 * y + 3 * x + 92) & mask] +
      19 * sine[(4 * y - 5 * x) & mask];
    const a = x + 5 * dx,
      b = y + 5 * dy,
      ix = Math.floor(a),
      iy = Math.floor(b),
      s = a - ix,
      t = b - iy;
    flux[index(ix, iy)] += (1 - s) * (1 - t);
    flux[index(ix + 1, iy)] += s * (1 - t);
    flux[index(ix, iy + 1)] += (1 - s) * t;
    flux[index(ix + 1, iy + 1)] += s * t;
  }
  for (let i = 0; i < n; i++) data[4 * i] = flux[i] * 54;
  const map = new T.DataTexture(new Uint8Array(data.buffer), size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

const water = `
uniform float tide;
uniform sampler2D swell;
const vec3 sunDir = vec3(.384,.875,-.274);
vec2 projectSun(vec3 p) { return p.xz - p.y*vec2(.4375,-.3125); }

// Integrate broad curtains of light along the sight line. Sample the same
// columns on the reef and the open water behind it to keep edges continuous.
vec3 scatter(vec3 ray, float d, vec3 light) {
 float facing=max(dot(ray,sunDir),0.);
 float v=clamp(.66+cameraPosition.y*.028+ray.y*.72,0.,1.);
 vec3 ocean=mix(vec3(.001,.012,.064),vec3(.003,.345,.475),v*v);
 ocean+=vec3(.014,.25,.23)*pow(facing,4.);
 vec2 base=projectSun(cameraPosition)*.044+vec2(.002,-.001)*tide;
 float span=min(d,26.);
 vec2 delta=projectSun(ray)*.044*span;
 float beams=0.;
 for(int i=0;i<7;i++) {
  float u=(float(i)+.5)/7.;
  float col=texture2D(swell,base+delta*u).a;
  beams+=smoothstep(.56,.84,col)*(1.-u*.65);
 }
 vec3 mist=ocean*(1.-exp(-.077*d));
 mist+=vec3(.11,.24,.19)*beams*(span/100.)*(.19+v+.95*facing*facing);
 // Fine streaks from the bright bands crossing a cylinder around the diver.
 float reach=length(delta);
 vec2 arc=base+.24*delta/max(.01,reach);
 vec4 flicker=texture2D(swell,arc*1.9);
 float streak=smoothstep(.47,.81,flicker.a)*(.55+flicker.g);
 mist+=vec3(.051,.114,.097)*streak*smoothstep(.13,.39,reach)*v*(.3+facing);
 return light*exp(-vec3(.148,.092,.088)*max(0.,d-1.75))+mist;
}
`;

const caustics = `
vec3 path=-vViewPosition*mat3(viewMatrix);
float travel=length(path);
vec3 pos=cameraPosition+path;
vec2 spot=projectSun(pos);
vec2 drift=tide*vec2(.016,.011);
vec4 first=texture2D(swell,spot*.135+drift);
float second=texture2D(swell,spot.yx*.178-drift+(first.gb-.5)*.019).r;
float pattern=max(first.r,second);
float sunlit=max(dot(normal*mat3(viewMatrix),sunDir),0.);
float caustic=(pattern*pattern*1.86-.18)*sunlit;
float pool=texture2D(swell,spot*.044+vec2(.002,-.001)*tide).a;
outgoingLight*=1.+caustic+sunlit*(pool-.42)*.72;
outgoingLight*=mix(vec3(.55,.81,.94),vec3(1.),smoothstep(-24.,-5.,pos.y));
// The finite seabed falls away in deep water beyond the swim radius.
float rim=smoothstep(35.,47.5,max(abs(pos.x),abs(pos.z)));
outgoingLight=scatter(path/travel,travel+rim*52.,outgoingLight);
`;

function lightReef(scene, uniforms) {
  const materials = new Set();
  scene.traverse((obj) => {
    if (!obj.material) return;
    for (const mat of [obj.material].flat())
      if (mat.isMeshLambertMaterial || mat.isMeshStandardMaterial || mat.isMeshPhongMaterial) materials.add(mat);
  });
  for (const mat of materials) {
    const setup = mat.onBeforeCompile,
      key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + "-atoll";
    mat.onBeforeCompile = function (shader, renderer) {
      setup.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader =
        water +
        shader.fragmentShader
          .replace("#include <opaque_fragment>", `{${caustics}}\n#include <opaque_fragment>`)
          .replace("#include <fog_fragment>", "");
    };
  }
}

function surface(uniforms) {
  const mat = new T.ShaderMaterial({
    uniforms,
    depthWrite: false,
    vertexShader: `
 varying vec3 sight;
 void main(){
 sight=vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
 gl_Position=vec4(position.xy,1.,1.);
 }`,
    fragmentShader:
      water +
      `
 varying vec3 sight;
 void main(){
 vec3 ray=normalize(sight);
 float d=min(110.,-cameraPosition.y/max(.0001,ray.y));
 vec2 p=cameraPosition.xz+ray.xz*d;
 vec2 a=texture2D(swell,p*.063+vec2(.007,.013)*tide).gb-.5;
 vec2 b=texture2D(swell,p.yx*.17+vec2(.019,-.015)*tide).gb-.5;
 vec2 c=texture2D(swell,p*vec2(.48,.98)+vec2(.029,.021)*tide).gb-.5;
 vec3 n=normalize(vec3(a.x*.46+b.y*.27+c.x*.17,1.,a.y*.46+b.x*.27+c.y*.17));
 float horizon=dot(n,ray);
 float snell=smoothstep(.645,.69,horizon);
 float sun=max(0.,dot(normalize(ray+.75*(n-vec3(0.,1.,0.))),sunDir));
 vec3 sky=mix(vec3(.002,.016,.057)+vec3(.003,.34,.45)*pow(max(horizon,0.),2.),vec3(.038,.37,.56)+vec3(.24,.52,.44)*pow(1.-smoothstep(.62,1.,horizon),2.),snell);
 sky+=vec3(1.,1.,.83)*(pow(sun,10.)*.58+pow(sun,220.)*7.+pow(max(dot(ray,sunDir),0.),85.)*.45);
 gl_FragColor=vec4(scatter(ray,d,sky),1.);
 #include <colorspace_fragment>
 }`,
  });
  const dome = new T.Mesh(new T.PlaneGeometry(2, 2), mat);
  dome.frustumCulled = false;
  dome.renderOrder = 10000;
  return dome;
}

function plankton(uniforms) {
  const geo = new T.BufferGeometry();
  const cloud = Float32Array.from({ length: 2700 * 3 }, () => Math.random() * 17);
  geo.setAttribute("position", new T.BufferAttribute(cloud, 3));
  const points = new T.Points(
    geo,
    new T.ShaderMaterial({
      uniforms,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      vertexShader: `
 uniform float tide;
 uniform float pixels;
 varying float gain;
 void main(){
 vec3 drift=vec3(.18*sin(position.z+tide*.48),.043*tide,.024*tide);
 vec3 delta=mod(position+drift-cameraPosition+8.5,17.)-8.5;
 float d=length(delta);
 gain=smoothstep(.32,1.4,d)*(1.-smoothstep(3.,8.4,d))*(.22+.14*sin(position.x*7.+tide));
 gain*=1.-smoothstep(-.5,0.,cameraPosition.y+delta.y);
 gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*delta,1.);
 gl_PointSize=clamp(.011*pixels/max(.4,d),1.5,7.);
 }`,
      fragmentShader: `
 varying float gain;
 void main(){
 float g=1.-smoothstep(.03,.5,length(gl_PointCoord-.5));
 gl_FragColor=vec4(.7,1.,.94,g*gain);
 }`,
    }),
  );
  points.frustumCulled = false;
  return points;
}

export function sea({ scene }) {
  const uniforms = { swell: { value: waves() }, tide: { value: 0 }, pixels: { value: 900 } };
  scene.fog = new T.FogExp2(0x106d8d, 0.057);
  const sun = new T.DirectionalLight(0xfff5d9, 2.45);
  sun.position.set(7, 16, -5);
  lightReef(scene, uniforms);
  scene.add(sun, new T.HemisphereLight(0xe1ffff, 0x5d96d6, 2.18), surface(uniforms), plankton(uniforms));
  return {
    tick(t) {
      uniforms.tide.value = t;
    },
    draw(renderer, camera) {
      uniforms.pixels.value = renderer.domElement.height * camera.projectionMatrix.elements[5];
    },
  };
}
