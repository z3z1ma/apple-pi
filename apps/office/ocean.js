import { bubbles } from "./ocean-foam.js";
import * as T from "./graphics.js";
import { almanac, evening, sunPath } from "./atmosphere.js";
import { cutterPosition, shipPosition } from "./sky-sea.js";
import { berth, islands } from "./voyage-plan.js";
import { reef, breakers } from "./ocean-reef.js";
import { swell } from "./ocean-wave.js";
import { seaPaint } from "./ocean-paint.js";

// A continuous sea out to the far clip plane from *any* anchorage.
// Snap the fine half-metre grid to the same world lattice as it moves,
// so no triangulation slides under the boat. One draw, no tile seams.
function reach(d) {
  const tail = Math.max(0, Math.abs(d) - 36);
  return d / 2 + Math.sign(d) * 0.00005 * tail ** 4.5;
}
function sea() {
  const n = 152;
  const geo = new T.PlaneGeometry(1, 1, n, n);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = reach((i % (n + 1)) - n / 2);
    const z = reach(Math.floor(i / (n + 1)) - n / 2);
    p.setXYZ(i, x, 0, z);
  }
  return geo;
}
const vertexShader = `
 uniform float time;
 varying vec3 at;
 varying vec2 tilt;
 ${swell}
 void main(){
 at=(modelMatrix*vec4(position,1.)).xyz;
 vec3 water=seaLevel(at.xz);
 at.y=water.x;
 tilt=water.yz;
 gl_Position=projectionMatrix*viewMatrix*vec4(at,1.);
 }`;

export function ocean(g) {
  let seed = 939;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hulls = Array.from({ length: 6 }, () => new T.Vector4());
  const uniforms = {
    ...almanac(),
    hulls: { value: hulls },
    isles: { value: islands.map(({ x, z, r, h }) => new T.Vector4(x, z, r * 0.88, h)) },
    shore: { value: reef(g, random) },
    bubbles: { value: bubbles },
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
  return ({ time, night, rain, eye, voyage }) => {
    mesh.position.set(Math.round(2 * eye.x) / 2, 0, Math.round(2 * eye.z) / 2);
    const boat = voyage ?? berth;
    hulls[5].set(boat.x, boat.z, 3.25 * Math.sin(boat.yaw), 3.25 * Math.cos(boat.yaw));
    const haze = T.MathUtils.smoothstep(eye.z, -34, 6);
    reefs.visible = haze > 0;
    reefs.position.y = -3 * (1 - haze);
    const ship = shipPosition(time);
    hulls[0].set(ship.x, ship.z, 13.5 * ship.scale, 0);
    for (let i = 1; i < hulls.length - 1; i++) {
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
