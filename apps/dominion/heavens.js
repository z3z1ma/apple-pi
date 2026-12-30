import { T } from "./graphics.js";

// Paint the light, rather than the colour, so the same cloud banks can take moonlight.
function cloudPlate(random) {
  const canvas = document.createElement("canvas"),
    size = 2048;
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d");
  const grey = (x) => `hsl(0 0% ${100 * x}%)`;
  function brush(x, y, r, h, value, opacity, contrast) {
    // Wrap only the strokes that actually spill over a seam.
    x = (x + size) % size;
    y = (y + size) % size;
    c.globalAlpha = opacity;
    for (let i = x + r > size ? -1 : 0; i <= (x < r ? 1 : 0); i++) {
      for (let j = y + h > size ? -1 : 0; j <= (y < h ? 1 : 0); j++) {
        c.save();
        c.translate(x + i * size, y + j * size);
        c.scale(r, h);
        const g = c.createLinearGradient(-0.55, -0.8, 0.55, 0.8);
        g.addColorStop(0, grey(value + contrast));
        g.addColorStop(0.27, grey(value + 0.69 * contrast));
        g.addColorStop(0.49, grey(value + 0.24 * contrast));
        g.addColorStop(0.55, grey(value - 0.25 * contrast));
        g.addColorStop(0.8, grey(value - 0.76 * contrast));
        g.addColorStop(1, grey(value - 0.5 * contrast));
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, 1, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }
  }
  for (let i = 0; i < 62; i++) {
    const x = random() * size,
      y = random() * size,
      s = 16 + random() ** 2 * 100;
    for (let k = 0; k < 18; k++)
      brush(
        x + (random() - 0.5) * s * 5,
        y + random() * s,
        s * (0.1 + random()),
        s * random() * 0.095,
        0.64,
        0.07 + random() * 0.22,
        0.2,
      );
    const puffs = [];
    for (let k = 0; k < 12; k++) {
      const dx = (random() - 0.5) * 3.8,
        r = (0.5 + random() * 0.55) * s * (1 - Math.abs(dx) * 0.33);
      puffs.push([x + dx * s, y + random() * s * 0.56 - r * 0.6, r]);
    }
    for (const [a, b, r] of puffs) brush(a, b + r * 0.6, r * 1.45, r * 0.73, 0.3, 0.84, 0.22);
    for (const [a, b, r] of puffs.sort((u, v) => u[1] - v[1])) {
      const v = 0.59 + random() * 0.15 + ((y - b) * 0.22) / s;
      brush(a, b, r * 1.15, r, v, 0.95, 0.37);
      for (let j = 0; j < 19; j++) {
        const angle = random() * 6.28,
          l = 0.38 + 0.55 * random(),
          dx = Math.cos(angle) * l,
          dy = Math.sin(angle) * l;
        const small = r * (0.11 + 0.25 * random()),
          light = v - 0.2 * dx - 0.28 * dy;
        brush(a + dx * r, b + dy * r, small * 1.3, small, light, 0.32 + 0.45 * random(), 0.21);
      }
    }
    for (let k = 0; k < 17; k++)
      brush(
        x + (random() - 0.5) * s * 4.6,
        y + random() * s,
        s * (0.1 + random() * 0.67),
        s * 0.11 * random(),
        0.69,
        0.16,
        0.15,
      );
  }
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.wrapT = map.wrapS = T.RepeatWrapping;
  return map;
}

// A drowned chain of ruins below the shipping lanes. These use the same sky
// shader as the background so the crowns can peek through the nearest clouds.
function sunkenIsles(scene, random, uniforms, fragmentShader) {
  const points = [],
    colors = [];
  function triangle(a, b, c, color) {
    points.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) colors.push(...color);
  }
  function pillar(x, y, z, r, h, base, shade, top = shade) {
    const point = (i, size, d) => [
      x + size * Math.cos((i * Math.PI) / 3),
      y + d,
      z + size * Math.sin((i * Math.PI) / 3),
    ];
    for (let i = 0; i < 6; i++) {
      const a = point(i, r, 0),
        b = point(i + 1, r, 0),
        c = point(i, base, -h),
        d = point(i + 1, base, -h);
      const tint = shade.map((v) => v * (1 - 0.19 * Math.cos(((i + 0.5) * Math.PI) / 3)));
      triangle(a, c, b, tint);
      triangle(c, d, b, tint);
      triangle(a, b, [x, y, z], top);
    }
  }
  const rock = [0.22, 0.46, 0.65],
    grass = [0.52, 0.78, 0.68],
    cypress = [0.25, 0.55, 0.62],
    marble = [0.8, 0.89, 0.87];
  function isle(x, y, z, r) {
    pillar(x, y, z, r, r * 2, 0.15 * r, rock, grass);
    for (let j = 0; j < 15; j++) {
      const a = j * 2.4,
        dx = x + Math.sin(a) * 0.8 * r,
        dz = z + Math.cos(a) * 0.8 * r;
      const w = r * (0.18 + random() * 0.25),
        dy = y + (0.1 - random() * 0.32) * r;
      pillar(dx, dy, dz, w, (0.6 + 1.45 * random()) * r, w * 0.18, rock, grass);
      if (random() < 0.6) pillar(dx, dy + r * 0.52 * random() + 0.16 * r, dz, 0.01, r * 0.76, w * 0.43, cypress);
    }
  }
  for (let i = 0; i < 32; i++) {
    const x = (random() - 0.5) * 284,
      y = -28 - random() * 11,
      z = (random() - 0.5) * 284,
      r = 2 + random() * 3;
    isle(x, y, z, r);
    isle(x + r * 2.1, y - r * 0.5, z - r, r * 0.39);
    for (let j = 0; j < 5; j++) {
      const h = (0.38 + random() * 0.8) * r;
      pillar(x + (j - 2) * r * 0.35, y + h, z, r * 0.087, h, r * 0.115, marble);
    }
    // A broken circular aperture, rising from among the pillars.
    if (i % 3 !== 0) continue;
    const ring = (a, s) => [x + r * s * Math.cos(a), y + r * (1 + s * Math.sin(a)), z];
    for (let j = 0; j < 29; j++) {
      const a = j * 0.2,
        b = a + 0.204;
      triangle(ring(a, 0.86), ring(a, 0.75), ring(b, 0.75), marble);
      triangle(ring(a, 0.86), ring(b, 0.75), ring(b, 0.86), marble);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const ruins = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      uniforms,
      defines: { RUINS: 1 },
      vertexColors: true,
      side: T.DoubleSide,
      vertexShader: `varying vec3 direction,paint;
      void main(){
        direction=position-cameraPosition;
        paint=color;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
      fragmentShader,
    }),
  );
  scene.add(ruins);
}

// A flock is a single moving silhouette with independently banked, jointed wings.
function seabirds(scene, random) {
  const birds = [];
  for (let i = 0; i < 15; i++) {
    const x = i === 0 ? 0 : random() * 192 - 96,
      z = i === 0 ? 0 : random() * 192 - 96;
    for (let j = 0; j < 6; j++)
      birds.push({
        x,
        z,
        r: 18 + random() * 3,
        phase: random() * 6,
        offset: 2.23 + i * 1.83 + j * 0.08,
        y: -4 - random() * 3,
      });
  }
  const count = birds.length * 2 * 9;
  const position = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage);
  const colors = [];
  for (let i = 0; i < count / 9; i++) {
    for (let j = 0; j < 9; j++) colors.push(...(j === 8 ? [0.08, 0.16, 0.23] : [1, 0.98, 0.85]));
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", position);
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true });
  const flock = new T.Mesh(geo, material);
  flock.frustumCulled = false;
  scene.add(flock);
  return (t, d) => {
    material.color.setScalar(0.24 + 0.76 * d);
    let n = 0;
    for (const b of birds) {
      const a = t * 0.17 + b.offset,
        dx = Math.sin(a),
        dz = Math.cos(a),
        x = b.x + dx * b.r,
        z = b.z + dz * b.r;
      const y = b.y + Math.sin(t * 0.8 + b.phase) * 0.5;
      const flap = Math.sin(t * 9 + b.phase) * Math.max(0, Math.sin(t * 1.6 + b.phase));
      for (const side of [-1, 1]) {
        const point = (w, h, l) =>
          position.setXYZ(n++, x + side * dx * w + dz * l, y + h + side * w * 0.19, z + side * dz * w - dx * l);
        point(0, 0, -0.14);
        point(0, 0, 0.17);
        point(0.25, 0.09 + flap * 0.13, 0.04);
        point(0, 0, -0.14);
        point(0.25, 0.09 + flap * 0.13, 0.04);
        point(0.22, 0.08 + flap * 0.12, -0.1);
        point(0.25, 0.09 + flap * 0.13, 0.04);
        point(0.22, 0.08 + flap * 0.12, -0.1);
        point(0.54, 0.025 + flap * 0.38, -0.18);
      }
    }
    position.needsUpdate = true;
  };
}

function atmosphere(scene, random) {
  const bytes = new Uint8Array(256 * 256 * 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = random() * 256;
  const noise = new T.DataTexture(bytes, 256, 256, T.RGFormat);
  noise.minFilter = T.LinearMipmapLinearFilter;
  noise.magFilter = T.LinearFilter;
  noise.generateMipmaps = true;
  noise.wrapS = noise.wrapT = T.RepeatWrapping;
  noise.needsUpdate = true;
  const uniforms = {
    time: { value: 0 },
    day: { value: 1 },
    plate: { value: cloudPlate(random) },
    wind: { value: noise },
  };
  const mesh = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms,
      depthWrite: false,
      vertexShader: `varying vec3 direction;
      void main(){
        direction=vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
        gl_Position=vec4(position.xy,1.,1.);
      }`,
      fragmentShader: `varying vec3 direction;
      #ifdef RUINS
      varying vec3 paint;
      #endif
      uniform sampler2D plate, wind;
      uniform float time,day;
      vec2 n(vec2 p) {return texture2D(wind,p).rg-.5;}
      vec4 cloud(vec2 p) {
        vec2 q=p+.008*n(p*.12+time*.0001)+.002*n(p*.62)+.00085*n(p*1.93);
        return texture2D(plate,q,0.55);
      }
      void main(){
        vec3 ray=normalize(direction);
        vec2 uv=mat2(.908,.419,-.419,.908)*ray.xz/sqrt(.025+ray.y*ray.y);
        vec2 at=mat2(.908,.419,-.419,.908)*cameraPosition.xz;
        vec2 drift=vec2(-.22,.045)*time;
        vec4 a=cloud((at+uv*(cameraPosition.y+106.)+drift*1.8)/166.);
        vec4 b=cloud((at+uv*(cameraPosition.y+50.)+drift)/196.+.57);
        vec4 c=cloud((at+uv*(cameraPosition.y+23.)+drift*1.4)/132.+.26);
        float air=smoothstep(-1.,-.14,ray.y);
        float west=max(0.,dot(ray,normalize(vec3(-.87,-.36,-.26))));
        float fire=4.*day*(1.-day);
        vec3 horizon=mix(vec3(.42,.79,.91),vec3(.99,.95,.81),west*west*.66);
        vec3 sea=mix(vec3(.048,.42,.65),horizon,air*.82);
        sea=mix(sea,vec3(.87,1.,1.),a.a*(.11+.32*a.r));
        sea=mix(sea,mix(vec3(.28,.62,.84),vec3(1.,.99,.91),b.r),b.a*.75);
        sea=mix(sea,mix(vec3(.30,.58,.82),vec3(1.,1.,.96),c.r),c.a*.91);
        sea=mix(sea,horizon,air*air*.64);
        float shaft = dot(ray,vec3(.49,.36,-.73));
        float glow = 1.-smoothstep(.0,.23,abs(shaft));
        sea+=vec3(.18,.096,.02)*west*west;
        sea+=vec3(.12,.09,.04)*glow*west;
        vec3 night=sea*vec3(.35,.47,.65)*(.5+.5*c.r)+vec3(.02,.035,.12);
        // Pinpricks of drifting aether wink in the deep gaps between clouds.
        vec2 field=(at+uv*(cameraPosition.y+18.)+drift*3.)*.31;
        vec2 seed=textureLod(wind,(floor(field)+.5)/256.,0.).rg-.5;
        vec2 mote=fract(field)-.5-seed*.76;
        float spark=exp(-dot(mote,mote)*1150.)+.24*exp(-dot(mote,mote)*97.);
        night+=vec3(.76,.87,.93)*smoothstep(.12,.29,seed.y)*spark*(.55+.45*sin(seed.x*65.+time*1.56))*(1.-c.a);
        vec3 sunset=sea*vec3(1.,.59,.58)+vec3(.2,.05,.1)*west;
        vec3 color=mix(mix(night,sea,day),sunset,.58*fire);
        #ifdef RUINS
          float haze=(1.-smoothstep(63.,137.,length(direction)))*smoothstep(-49.,-27.,cameraPosition.y+direction.y);
          color=mix(color,paint*mix(vec3(.21,.29,.49),vec3(1.),day),haze*(1.-.82*c.a)*.61);
        #endif
        gl_FragColor=vec4(color,1.);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 999;
  scene.add(mesh);
  sunkenIsles(scene, random, uniforms, mesh.material.fragmentShader);
  return (t, d) => {
    uniforms.time.value = t;
    uniforms.day.value = d;
  };
}

export function heavens(scene, camera) {
  let seed = 526;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sky = atmosphere(scene, random),
    birds = seabirds(scene, random);
  const sun = new T.DirectionalLight(),
    ambient = new T.HemisphereLight(),
    rim = new T.DirectionalLight(0xffdeba, 0.6);
  rim.position.set(6, 4, -10);
  sun.castShadow = true;
  const { shadow } = sun;
  shadow.mapSize.set(2048, 2048);
  shadow.normalBias = 0.023;
  shadow.bias = -0.000095;
  shadow.radius = 1.6;
  shadow.camera.near = 1;
  shadow.camera.far = 307;
  scene.add(sun, sun.target, ambient, rim);
  scene.fog = new T.Fog(0xafdcef, 40, 140);
  const moon = new T.Color(0x95caff),
    gold = new T.Color(0xff985a),
    noon = new T.Color(0xffedd0);
  const from = new T.Color(0x84a1ea),
    to = new T.Color(0xc6ecff);
  const underglow = new T.Color(0x735d9c),
    blush = new T.Color(0xd6a2a3);
  const mist = new T.Color(0x294279),
    haze = new T.Color(0xafe3f4);
  return (t, d, focus) => {
    sky(t, d);
    birds(t, d);
    const height = camera.position.y;
    const edge = Math.max(32, height * 0.91);
    if (shadow.camera.right !== edge) {
      Object.assign(shadow.camera, { left: -edge, right: edge, bottom: -edge, top: edge });
      shadow.camera.updateProjectionMatrix();
    }
    scene.fog.near = height * 1.72 + 6;
    scene.fog.far = scene.fog.near + 83;
    scene.fog.color.lerpColors(mist, haze, d);
    ambient.color.lerpColors(from, to, d);
    ambient.groundColor.lerpColors(underglow, blush, d);
    ambient.intensity = 0.96 + d * 0.94;
    sun.color.lerpColors(moon, noon, d).lerp(gold, 3 * d * (1 - d));
    sun.intensity = 1.45 + 0.88 * d;
    rim.intensity = 0.44 + d * 0.14;
    sun.target.position.set(focus.x, 0, focus.z);
    sun.position.set(focus.x - 98, 104 + 18 * d, focus.z + 6);
  };
}
