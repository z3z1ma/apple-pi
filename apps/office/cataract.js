import * as T from "./graphics.js";
import { gorge } from "./cataract-rock.js";

// One tile of filtered noise, sampled at different scales by the falling
// veils, the rippling reflection and the clouds of spray.
function grain(g) {
  const data = Uint8Array.from({ length: 64 * 64 }, () => g.r() * 256);
  const tex = new T.DataTexture(data, 64, 64, T.RedFormat);
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
function water(g, uniforms, geo, vertex, fragment, transparent = false) {
  const header = `uniform float time;
 uniform sampler2D grain;
 varying vec3 point;
 varying vec2 coord;
 float noiseAt(vec2 p){return texture2D(grain,p/64.).r;}`;
  const material = new T.ShaderMaterial({
    uniforms,
    fog: true,
    side: T.DoubleSide,
    transparent,
    depthWrite: !transparent,
    vertexShader: `${header}
 attribute vec4 launch;
 attribute float margin;
 varying float edge;
 #include <fog_pars_vertex>
 void main(){
  coord=uv;
  edge=margin;
  point=position;
  vec4 mvPosition=modelViewMatrix*vec4(position,1.);
  ${vertex}
  gl_Position=projectionMatrix*mvPosition;
  #include <fog_vertex>
 }`,
    fragmentShader: `${header}
 uniform vec3 light;
 varying float edge;
 #include <fog_pars_fragment>
 void main(){
  ${fragment}
  gl_FragColor.rgb*=light;
  #include <colorspace_fragment>
  #include <fog_fragment>
 }`,
  });
  g.group.add(new T.Mesh(geo, material));
}
// Start, end and widths in metres. The upper stream splits: one channel
// free-falls all the way to the pool, the other fans over a step of basalt.
const falls = [
  [
    [-0.85, 26, -76.57, 3.74],
    [-1.55, 14.7, -73.85, 3.48],
  ],
  [
    [1.32, 26, -76.92, 1.41],
    [1.72, 4.7, -71.43, 2.23],
  ],
  [
    [2.29, 26, -76.87, 0.52],
    [3.62, 4.7, -72.42, 0.89],
  ],
  [
    [-2.54, 26, -76.79, 0.43],
    [-3.94, 4.7, -73.54, 0.75],
  ],
  [
    [-1.99, 15.54, -73, 2.68],
    [-2.61, 4.7, -70.76, 3.84],
  ],
  [
    [-0.15, 15.54, -73, 0.87],
    [0.6, 4.7, -70.96, 1.33],
  ],
  [
    [-3.24, 15.51, -73.22, 0.29],
    [-4.79, 4.7, -71.67, 0.72],
  ],
  [
    [-2.68, 26, -76.67, 0.14],
    [-4.21, 4.75, -71.13, 0.32],
  ],
  [
    [-2.56, 26, -76.58, 0.21],
    [-4.06, 4.75, -71.96, 0.21],
  ],
  [
    [2.31, 26, -76.75, 0.17],
    [3.46, 4.75, -71.47, 0.32],
  ],
  [
    [-0.61, 15.54, -72.95, 0.18],
    [-0.66, 4.75, -70.81, 0.47],
  ],
];
function veil([x, y, z, w], [ex, ey, ez, ew], id) {
  const duration = Math.sqrt((2 * (y - ey)) / 9.81);
  const geo = new T.PlaneGeometry(1, 1, Math.ceil(w * 6) + 3, 26);
  const { position, uv } = geo.attributes;
  const margin = [];
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i) - 0.5,
      t = (1 - uv.getY(i)) * 1.13 - 0.13;
    const age = Math.max(t, 0),
      seed = u * w + id * 7;
    const offset = 0.097 * Math.sin(seed * 7) + 0.064 * Math.sin(seed * 19 + 1.45);
    const px = x + (ex - x) * age + u * T.MathUtils.lerp(w, ew, age) + 0.13 * age * Math.sin(seed * 5);
    const py = y + (ey - y) * age * age + offset * 0.39;
    const pz = z + (ez - z) * age + Math.min(0, t) * (y > 20 ? 24 : 6) + offset * (1 + age * 2);
    position.setXYZ(i, px, py, pz);
    uv.setXY(i, seed, t * duration);
    margin.push((0.5 - Math.abs(u)) * w);
  }
  geo.setAttribute("margin", new T.Float32BufferAttribute(margin, 1));
  return geo;
}
const curtain = `
 float height=max(0.,coord.y);
 vec2 flow=vec2(coord.x*4.,(coord.y-time)*4.6);
 flow.x+=.27*sin(flow.y*2.1+coord.x*4.);
 float ribbon=noiseAt(flow);
 float thread=noiseAt(flow*vec2(8.,1.43));
 float silk=noiseAt(flow*vec2(1.7,.45));
 float white=.41*ribbon+.26*thread+.33*silk;
 if(edge<.18*(.56-white)*height)discard;
 float spume=smoothstep(.58,.72,white+.043*height);
 vec3 color=mix(vec3(.025,.23,.31),vec3(.43,.82,.84),smoothstep(.22,.61,white));
 color=mix(color,vec3(.99,1.,.96),spume);
 color+=.47*smoothstep(.72,.85,thread);
 gl_FragColor=vec4(color,1.);
`;
const pool = `
 vec2 p=point.xz+vec2(0.,71.2);
 float radius=length(p*vec2(.58,1.));
 vec2 drift=vec2(.15,.54);
 vec2 a=p-drift*time;
 float rip=noiseAt(a*vec2(1.84,6.2));
 float eddy=noiseAt((p+drift*time*.53)*vec2(2.4,3.));
 float chop=noiseAt(a*vec2(3.5,20.));
 float warp=(rip-.5)*.64+eddy*.26+chop*.15;
 float swell=radius+warp;
 float wave=sin(swell*8.-time*6.);
 float shade=smoothstep(.1,.78,warp+.16*wave);
 vec3 col=mix(vec3(.009,.082,.091),vec3(.031,.32,.28),shade);
 // Trace a wrinkled image of the whitewater across the surface.
 vec3 ray=normalize(point-cameraPosition);
 float t=(point.z+72.)/max(.001,-ray.z);
 float x=point.x+t*ray.x+3.2*warp-1.;
 float y=-ray.y*t;
 float veil=(1.-smoothstep(2.3,4.,abs(x)))*(1.-smoothstep(14.,22.,y));
 float glaze=pow(1.-abs(ray.y),3.);
 col+=vec3(.052,.092,.105)*glaze;
 col=mix(col,vec3(.61,.88,.82),veil*(.25+.75*glaze)*(.54+.34*shade));
 float churn=1.-smoothstep(1.45,4.58,swell);
 float foam=smoothstep(.672,.79,.45*rip+.33*eddy+.22*chop+.55*churn+.1*wave);
 col=mix(col,vec3(.88,1.,.95),foam*(.54+.46*churn));
 gl_FragColor=vec4(col,1.);
`;

// Expanding puffs and parabolic droplets share a batch. Their centres are
// stored in the launch attribute; all motion is driven by the GPU clock.
const sprayMotion = `
 float seed=float(gl_InstanceID);
 bool puff=mod(seed,5.)==0.;
 float scale=launch.w;
 float age=fract(seed*.754877+time*(puff?.34:1.12)/scale);
 float arc=4.*age*(1.-age);
 float s=puff?(.83+age*1.92):(.036+.061*arc);
 vec3 center=launch.xyz;
 vec3 path=vec3(sin(seed*2.4)*age,puff?.21+age:arc,age*(1.2+.6*cos(seed)));
 center+=path*scale;
 mvPosition=modelViewMatrix*vec4(center,1.);
 mvPosition.xy+=position.xy*scale*s;
 point=vec3(seed,puff?arc*.32:1.,puff?1.:0.);
`;
const sprayColor = `
 float d=length(coord-.5);
 float alpha=1.-smoothstep(.29,.48,d);
 if(point.z>.5){
 float wisps=noiseAt(6.*coord+vec2(point.x,time));
 alpha=(1.-smoothstep(.08,.5,d+.27*(wisps-.5)))*(.73+.37*wisps);
 }
 gl_FragColor=vec4(.92,1.,.98,alpha*point.y);
`;
function spray(g, uniforms) {
  const batch = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry());
  const count = 610,
    launches = [];
  for (let i = 0; i < count; i++) {
    const step = i % 3 === 0;
    const scale = (step ? 0.74 : 1) * (0.43 + g.r() * 1.26);
    const x = step ? -1.35 + (g.r() - 0.5) * 3.85 : (g.r() - 0.5) * 8.97;
    const y = step ? 15.58 : 5;
    const z = step ? -73.76 + g.r() * 0.96 : -72.09 + g.r() * 1.91;
    launches.push(x, y, z, scale);
  }
  batch.instanceCount = count;
  batch.setAttribute("launch", new T.InstancedBufferAttribute(new Float32Array(launches), 4));
  batch.boundingSphere = new T.Sphere(new T.Vector3(0, 11, -71), 13);
  water(g, uniforms, batch, sprayMotion, sprayColor, true);
}
export function cataract(nursery) {
  // Keep the crags and their sightlines fixed if the surrounding forest changes.
  let seed = 1724;
  const g = { ...nursery, r: () => (seed = (seed * 16807) % 2147483647) / 2147483647 };
  gorge(g);
  const uniforms = {
    ...T.UniformsUtils.clone(T.UniformsLib.fog),
    grain: { value: grain(g) },
    time: { value: 0 },
    light: { value: new T.Color() },
  };
  const sheets = T.mergeGeometries(falls.map(([a, b], i) => veil(a, b, i)));
  water(
    g,
    uniforms,
    sheets,
    `mvPosition.xyz+=mat3(modelViewMatrix)*vec3(.064,.029,.08)*sin(coord.x*6.+(coord.y-time)*6.);`,
    curtain,
  );
  const basin = new T.PlaneGeometry(22, 16).rotateX(-Math.PI / 2).translate(0, 5, -69);
  water(g, uniforms, basin, "", pool);
  spray(g, uniforms);
  return ({ time, night, rain }) => {
    uniforms.time.value = time;
    uniforms.light.value.setRGB(1 - night * 0.91, 1 - night * 0.85, 1 - night * 0.69).multiplyScalar(1 - 0.27 * rain);
  };
}
