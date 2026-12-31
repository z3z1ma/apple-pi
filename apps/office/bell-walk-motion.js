import { starY } from "./bell-carillon-sky.js";
import { keyX, movingKeys } from "./bell-carillon.js";
import { pitches } from "./bell-score.js";
import { Box3, Euler, MathUtils, Ray, Raycaster, Vector3 } from "./graphics.js";
import { advance, distance, directions, sightline } from "./bell-walk-path.js";
import { instrument, origin, spawn } from "./bell-plan.js";

const { clamp, damp, degToRad } = MathUtils;
const { sin, cos, hypot, atan2 } = Math;
const stage = { x: instrument.x, z: instrument.z - 3.6 };
const tower = new Box3(new Vector3(-2.15, 5.3, 1.84), new Vector3(2.15, 18.6, 6.16));
const keys = new Box3(new Vector3(-1.8, 0, 0.56), new Vector3(1.8, 2.45, 1.44));
const bearing = (p, q) => atan2(p.x - q.x, p.z - q.z);
const aspect = () => innerWidth / Math.max(1, innerHeight);

function pose(p, y, pitch, fov) {
  return { x: origin.x + p.x, y: origin.y + y, z: origin.z + p.z, yaw: p.yaw, pitch, fov };
}

// Frame the animated row in the strip of world left over the music desk.
// The player stays where they were and gets their original sightline back.
function closeup() {
  const ratio = aspect();
  const half = clamp(0.69 / ratio, 0.345, 0.72);
  const pitch = -Math.atan(0.8 * half);
  const reach = Math.max(3.6, 1.88 / (ratio * half * cos(pitch)));
  return pose({ x: 0, z: instrument.z - reach, yaw: Math.PI }, 1.68, pitch, MathUtils.radToDeg(2 * Math.atan(half)));
}

// Leave room for the folded score, and pull back far enough to see
// the lanterns, the turning orrery and the singing bird beside the keys.
function performanceView() {
  const fov = clamp(MathUtils.radToDeg(2 * Math.atan(0.38 / aspect())), 52, 109);
  const pitch = innerHeight < 480 ? -0.065 : 0.047;
  return pose({ x: 0, z: -5.8, yaw: Math.PI }, 1.55, pitch, fov);
}

function rayAt(p, eye, x, y) {
  const scale = Math.tan(degToRad(eye.fov / 2));
  const turn = new Euler(eye.pitch, eye.yaw, 0, "YXZ");
  const dir = new Vector3(((2 * x) / innerWidth - 1) * aspect() * scale, (1 - (2 * y) / innerHeight) * scale, -1);
  return new Ray(new Vector3(p.x, eye.y - origin.y, p.z), dir.applyEuler(turn).normalize());
}

// Walk clearance would hide a clear arch and miss its projecting trim.
// Keep the actual solid faces in reach of a ray to the instrument. Index
// their vertical spans once so a hover needn't raycast the whole village.
const street = new WeakMap();
const a = new Vector3(),
  b = new Vector3(),
  c = new Vector3(),
  hit = new Vector3();
function streetFaces(group) {
  group.updateWorldMatrix(true, true);
  const faces = [];
  group.traverse((mesh) => {
    if (!mesh.isMesh || mesh.isInstancedMesh || mesh.material.transparent) return;
    const {
      index,
      attributes: { position },
    } = mesh.geometry;
    const vertex = (i, v) =>
      v
        .fromBufferAttribute(position, index ? index.getX(i) : i)
        .applyMatrix4(mesh.matrixWorld)
        .sub(origin);
    for (let i = 0; i < (index ?? position).count; i += 3) {
      vertex(i, a);
      vertex(i + 1, b);
      vertex(i + 2, c);
      const lo = Math.min(a.y, b.y, c.y),
        hi = Math.max(a.y, b.y, c.y);
      if (lo <= keys.max.y && hi > 0) faces.push(lo, hi, a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  });
  const data = new Float32Array(faces);
  street.set(group, data);
  return data;
}
function visibleKeys(ray) {
  if (!ray.intersectBox(keys, hit)) return false;
  const group = movingKeys?.register.parent;
  if (!group) return true;
  const faces = street.get(group) ?? streetFaces(group);
  const reach = ray.origin.distanceToSquared(hit);
  const low = Math.min(ray.origin.y, hit.y),
    high = Math.max(ray.origin.y, hit.y);
  // Two bounds followed by the three local-space vertices of each triangle.
  for (let i = 0; i < faces.length; i += 11) {
    if (faces[i] > high || faces[i + 1] < low) continue;
    a.fromArray(faces, i + 2);
    b.fromArray(faces, i + 5);
    c.fromArray(faces, i + 8);
    if (ray.intersectTriangle(a, b, c, true, hit) && ray.origin.distanceToSquared(hit) < reach) return false;
  }
  return true;
}

// The lever tops are tilted, the bell lips curved, and both move in
// response to the score. Pick their rendered instances, not a proxy plane.
const picker = new Raycaster();
function noteAt(ray) {
  if (!movingKeys || ray.direction.z <= 0 || !ray.intersectsBox(keys)) return;
  picker.ray.copy(ray);
  picker.ray.origin.add(origin);
  const [hit] = picker.intersectObjects(Object.values(movingKeys), false);
  if (!hit) return;
  if (hit.object === movingKeys.register) return nearestKey(hit.point.x - origin.x);
  return pitches[hit.instanceId];
}
function nearestKey(x) {
  let gap = 0.1,
    pitch;
  for (const [i, note] of pitches.entries()) {
    const distance = Math.abs(x - keyX(i));
    if (distance <= gap) {
      pitch = note;
      gap = distance;
    }
  }
  return pitch;
}

function starAt(ray) {
  if (ray.direction.z >= 0) return;
  const p = ray.at((instrument.z + 0.413 - ray.origin.z) / ray.direction.z, new Vector3());
  const pitch = nearestKey(p.x);
  if (pitch && Math.abs(p.y - 1.89 + starY(pitches.indexOf(pitch)) / 320) < 0.16) return pitch;
}

function stride(p, x, z, step) {
  const speed = step / Math.max(1, hypot(x, z));
  const s = sin(p.yaw) * speed,
    c = cos(p.yaw) * speed;
  return advance(p, p.x + x * c + z * s, p.z + z * c - x * s);
}

export function walker(reduced) {
  const p = { ...spawn };
  let pitch = 0.21,
    lens = 1,
    beat = 0,
    bob = 0,
    guide = false,
    path = [];
  function cancel() {
    path = [];
    guide = false;
  }
  function aim() {
    cancel();
    p.yaw = bearing(p, instrument);
    pitch = clamp((distance(p, instrument) - 7) * 0.024, -0.14, 0.21);
    lens = 1;
  }
  function look(dx, dy) {
    if (!dx && !dy) return;
    cancel();
    p.yaw -= dx * lens;
    pitch = clamp(pitch - dy * lens, -1.48, 1.48);
  }
  function approach() {
    path = directions(p, stage);
    guide = path.length > 0;
    lens = 1;
    return guide;
  }
  function follow(dt) {
    if (reduced()) {
      const destination = path.at(-1);
      path = [];
      return destination;
    }
    const target = path[0];
    const d = distance(p, target);
    if (guide) {
      const final = path.length === 1;
      const turn = bearing(p, final ? instrument : target) - p.yaw;
      p.yaw += damp(0, atan2(sin(turn), cos(turn)), 6, dt);
      pitch = damp(pitch, final ? clamp((d - 4) * 0.021, -0.1, 0.17) : 0, 5, dt);
    }
    const step = dt * 3.55;
    if (d > step) return { x: p.x + ((target.x - p.x) * step) / d, z: p.z + ((target.z - p.z) * step) / d };
    path.shift();
    return target;
  }
  function tick(dt, x, z, fast) {
    if (x || z) cancel();
    const next = path.length ? follow(dt) : stride(p, x, z, dt * (fast ? 5.3 : 2.8));
    const walked = distance(p, next);
    p.x = next.x;
    p.z = next.z;
    if (guide && !path.length) aim();
    beat += walked * 7.1;
    const effort = Math.min(1, walked / Math.max(0.001, dt * 2.8));
    bob = reduced() ? 0 : damp(bob, sin(beat) * effort * 0.02, 24, dt);
  }
  function view() {
    const ratio = aspect();
    const fov = 72 + clamp((1.1 - ratio) * 36, 0, 25);
    const fit = MathUtils.radToDeg(2 * Math.atan(0.59 / ratio));
    return pose(p, 1.58 + bob, pitch, Math.max(fov, Math.min(120, fit)) * lens);
  }
  function near() {
    return p.z < instrument.z && Math.abs(p.x) < 1.96 && distance(p, instrument) < 4.6;
  }
  function behind() {
    return p.z > instrument.z + 0.5 && p.z < 5.5 && Math.abs(p.x) < 1.12 && cos(p.yaw) > 0.58;
  }
  function pick(x, y) {
    const ray = rayAt(p, view(), x, y);
    const pitch = near() ? noteAt(ray) : behind() ? starAt(ray) : null;
    if (pitch) return { pitch };
    if (visibleKeys(ray)) return { bells: true };
    if (Math.abs(p.x) < 3 && p.z < 0 && ray.intersectsBox(tower)) return { bells: true };
    return { ray };
  }
  function tap(x, y, actions) {
    const { pitch, bells, ray } = pick(x, y);
    if (pitch) return actions.note(pitch);
    if (bells) return actions.bells();
    cancel();
    if (ray.direction.y >= -0.01) return;
    const q = ray.at(-ray.origin.y / ray.direction.y, new Vector3());
    path = [sightline(p, q)];
  }
  return {
    look,
    aim,
    approach,
    tap,
    pick,
    tick,
    view,
    closeup,
    performanceView,
    cancel,
    get walking() {
      return path.length > 0;
    },
    get behind() {
      return behind();
    },
    get near() {
      return near();
    },
    zoom(delta) {
      lens = clamp(lens * Math.exp(delta), 0.42, 1.1);
    },
  };
}
