import * as T from "./graphics.js";
import { almanac, evening, sunPath } from "./atmosphere.js";
import { cutterPosition, shipPosition } from "./sky-sea.js";
import { seaY } from "./shore-plan.js";
import { reef, breakers } from "./ocean-reef.js";
import { swell } from "./ocean-wave.js";
import { seaPaint } from "./ocean-paint.js";

// The fine grid follows the habitable strip. Past the shipping lane
// spacing grows geometrically and motion recedes into the horizon haze.
function reach(d, n) {
  const tail = Math.max(0, Math.abs(d) - n);
  return Math.sign(d) * (Math.min(Math.abs(d), n) + tail + 0.002 * tail ** 5);
}
function sea() {
  const cols = 120,
    rows = 66;
  const geo = new T.PlaneGeometry(1, 1, cols, rows);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = 6 + reach((i % (cols + 1)) - cols / 2, 47) * 1.3;
    const z = 74 + reach(Math.floor(i / (cols + 1)), 53) * 1.2;
    p.setXYZ(i, x, seaY, z);
  }
  return geo;
}
const vertexShader = `
 uniform float time;
 varying vec3 at;
 varying vec2 tilt;
 void wave(vec3 k,float amplitude){
 float phase=dot(k,vec3(position.xz,time));
 at.y+=amplitude*sin(phase);
 tilt+=amplitude*k.xy*cos(phase);
 }
 void main(){
 at=position;
 tilt=vec2(0.);
 ${swell}
 float height=(.49+.51*smoothstep(111.,138.,at.z))*(1.-smoothstep(143.,165.,at.z));
 at.y=mix(position.y,at.y,height);
 tilt*=height;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(at,1.);
 }`;

// A tile of cellular froth. The difference of the two nearest distances
// is zero at a boundary, so a falling tide opens holes in the lace.
function lather(random) {
  const size = 128,
    cells = 16;
  const seeds = Array.from({ length: cells * cells }, () => [random(), random()]);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const x = (i % size) / 8,
      y = Math.floor(i / size) / 8;
    let first = 9,
      next = 9;
    for (let j = 0; j < 9; j++) {
      const a = Math.floor(x) + (j % 3) - 1,
        b = Math.floor(y) + Math.floor(j / 3) - 1;
      const [u, v] = seeds[((a + cells) % cells) + cells * ((b + cells) % cells)];
      const d = (a + u - x) ** 2 + (b + v - y) ** 2;
      next = Math.min(next, Math.max(first, d));
      first = Math.min(first, d);
    }
    data[i * 4] = random() * 256;
    data[i * 4 + 1] = random() * 256;
    data[i * 4 + 2] = 255 * Math.min(1, (Math.sqrt(next) - Math.sqrt(first)) * 1.7);
    data[i * 4 + 3] = 255;
  }
  const map = new T.DataTexture(data, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}
export function ocean(g) {
  let seed = 939;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hulls = Array.from({ length: 5 }, () => new T.Vector4());
  const uniforms = {
    ...almanac(),
    hulls: { value: hulls },
    shore: { value: reef(g, random) },
    bubbles: { value: lather(random) },
  };
  const mesh = new T.Mesh(sea(), new T.ShaderMaterial({ uniforms, vertexShader, fragmentShader: seaPaint }));
  mesh.raycast = () => {};
  mesh.renderOrder = 10;
  g.group.add(mesh);
  // Let the reefs recede below the chop from the mountain. Leaving
  // them in the land fog makes them look like icebergs from up there.
  const reefs = new T.Group();
  g.plant(reefs);
  breakers(reefs, uniforms, random);
  g.group.add(reefs);
  return ({ time, night, rain, eye }) => {
    const haze = T.MathUtils.smoothstep(eye.z, -34, 6);
    reefs.visible = haze > 0;
    reefs.position.y = -3 * (1 - haze);
    const ship = shipPosition(time);
    hulls[0].set(ship.x, ship.z, 13.5, 0);
    for (let i = 1; i < hulls.length; i++) {
      const { x, z, scale, yaw } = cutterPosition(time, i - 1);
      hulls[i].set(x, z, 4 * scale * Math.cos(yaw), -4 * scale * Math.sin(yaw));
    }
    sunPath(uniforms.solar.value, night);
    uniforms.dusk.value = evening(night);
    uniforms.night.value = night;
    uniforms.time.value = time;
    uniforms.rain.value = rain;
  };
}
