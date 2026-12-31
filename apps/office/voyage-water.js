import * as T from "./graphics.js";
import { bubbles } from "./ocean-foam.js";
import { wash, spray } from "./voyage-water-paint.js";

// The forward seven metres are fixed to the hull. Stamp the crossing
// of the transom in world coordinates: a gybe leaves a curved scar,
// and a lull in the wind lets the last of it dissolve in place.
const lifetime = 4.6,
  limit = 96,
  along = 14,
  across = 36;
function sheet(group, uniforms) {
  const geo = new T.PlaneGeometry(1, 1, across, along + limit);
  const position = geo.attributes.position.setUsage(T.DynamicDrawUsage);
  const trail = new T.BufferAttribute(new Float32Array(4 * position.count), 4).setUsage(T.DynamicDrawUsage);
  geo.setAttribute("trail", trail);
  const mesh = new T.Mesh(geo, wash(uniforms));
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  group.add(mesh);
  function row(i, { x, z, s, c, power }, distance, age, offset = 0, end = 1) {
    const width = 2.6 + 0.4 * distance;
    const fade = end * power * (1 - T.MathUtils.smoothstep(age, 1, lifetime));
    for (let j = 0; j <= across; j++) {
      const u = width * ((2 * j) / across - 1);
      const k = i * (across + 1) + j;
      position.setXYZ(k, x + c * u + s * offset, 0, z - s * u + c * offset);
      trail.setXYZW(k, u, distance, fade, age);
    }
  }
  function paint(head, log, time) {
    for (let i = 0; i <= along; i++) row(i, head, i * 0.5, 0, (i - along) * 0.5);
    for (let i = 0; i < log.length; i++) {
      const point = log[i];
      const end = T.MathUtils.smoothstep(point.time - log.at(-1).time, 0, 0.46);
      row(along + 1 + i, point, 7 + head.travel - point.travel, time - point.time, 0, end);
    }
    geo.setDrawRange(0, (along + log.length) * 6 * across);
    position.needsUpdate = trail.needsUpdate = true;
  }
  return paint;
}
export function voyageWater(group) {
  const foam = new T.Group();
  group.add(foam);
  const uniforms = {
    time: { value: 0 },
    night: { value: 0 },
    rain: { value: 0 },
    bubbles: { value: bubbles },
    power: { value: 0 },
  };
  const draw = sheet(foam, uniforms),
    mist = spray(foam, uniforms);
  const log = [];
  return ({ voyage, time, night, rain }) => {
    foam.visible = !!voyage;
    if (!voyage) {
      log.length = 0;
      return;
    }
    const { x, z, yaw, speed } = voyage;
    const s = Math.sin(yaw),
      c = Math.cos(yaw),
      power = Math.min(1, speed / 5.9);
    const head = { x: x + 3.5 * s, z: z + 3.5 * c, s, c, time, power, travel: 0 };
    const prev = log[0];
    if (prev) {
      const d = Math.hypot(head.x - prev.x, head.z - prev.z);
      if (d > 4 || time < prev.time || time - prev.time > 0.55) log.length = 0;
      else head.travel = prev.travel + d;
    }
    if (!log.length || time - log[0].time >= lifetime / limit) {
      log.unshift(head);
      if (log.length > limit) log.pop();
    }
    uniforms.time.value = time;
    uniforms.night.value = night;
    uniforms.rain.value = rain;
    uniforms.power.value = power;
    mist.position.set(x, 0, z);
    mist.rotation.y = yaw;
    draw(head, log, time);
  };
}
