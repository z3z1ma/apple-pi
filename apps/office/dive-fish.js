import * as T from "./graphics.js";
import { distance } from "./dive-valley.js";
import { fishArt } from "./dive-fish-art.js";

const { sin, cos, atan2, PI } = Math;

// Flex increases behind the caudal peduncle. The paired pectorals row out
// of phase with the tail and the long white pennant streams in its wake.
function shoal(scene, id, swimmers, clock) {
  const { geometry, map } = fishArt(id);
  const material = new T.MeshPhongMaterial({ map, side: T.DoubleSide, specular: 0x202634, shininess: 24 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.oceanTime = clock;
    shader.vertexShader =
      `uniform float oceanTime;
      attribute vec2 stroke;
      attribute float sail;
      ` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      float phase=stroke.x+oceanTime*stroke.y;
      float tail=.5-position.x;
      float wave=phase-tail*5.;
      float flex=tail*tail*.16;
      transformed.z+=sin(wave)*flex+.011*sin(phase);
      transformed.x+=flex*.24*sin(wave)*sin(wave);
      transformed.z+=sail*sin(phase*.66-position.y*4.)*.057;
      `,
      );
  };
  const beats = swimmers.flatMap((s) => [s.beat, 8.5 + s.beat * 0.36]);
  geometry.setAttribute("stroke", new T.InstancedBufferAttribute(new Float32Array(beats), 2));
  const mesh = new T.InstancedMesh(geometry, material, swimmers.length);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return () => {
    for (let i = 0; i < swimmers.length; i++) {
      const { object } = swimmers[i];
      object.updateMatrix();
      mesh.setMatrixAt(i, object.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
}

// The school follows a shared current, each fish a different streamline.
// Offsetting the phase (not the heading) lets a turn run from nose to tail.
function course(s, t, out) {
  const { lane, beat, ahead, across, lift } = s;
  const { x, y, z, w, d, rate, angle, bob } = lane;
  const a = angle + ahead + t * rate + 0.018 * sin(beat + t * 1.1);
  const drift = across + 0.18 * bob * sin(beat + t * 0.63);
  return out.set(
    x + (w + drift) * sin(a),
    y + lift + bob * (0.48 * sin(a * 2 + 0.7) + 0.2 * sin(beat + t * 1.32)),
    z + (d + drift) * cos(a),
  );
}

function formation(hosts) {
  const schools = { clownfish: [], tang: [], bannerfish: [], fusilier: [] };
  let seed = 73019;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function group(id, n, size, x, y, z, w, d, rate, angle, span, depth, height) {
    const lane = { x, y, z, w, d, rate, angle, bob: Math.min(0.9, w * 0.38) };
    for (let i = 0; i < n; i++) {
      const object = new T.Object3D();
      const length = size * (0.82 + 0.25 * random());
      object.scale.setScalar(length);
      const radius = length * (id === "bannerfish" ? 0.88 : 0.55);
      const ahead = span * ((i + 0.5) / n - 0.5);
      const s = {
        id,
        object,
        radius,
        lane,
        ahead,
        beat: random() * PI * 2,
        across: (random() - 0.5) * depth,
        lift: (random() - 0.5) * height,
        home: new T.Vector3(),
        last: new T.Vector3(),
        sampled: new T.Vector3(Infinity, 0, 0),
        neighbours: [],
      };
      course(s, 0, s.home);
      object.position.copy(s.home);
      schools[id].push(s);
    }
  }
  for (const { x, y, z, r } of hosts)
    group("clownfish", 3, 0.31, x, y + 0.31, z, 0.71 * r, 0.61 * r, 0.84, x, 2 * PI, 0.16, 0.24);
  group("tang", 8, 0.49, -4.91, -7.76, 11.2, 3.4, 2.16, 0.248, 1.1, 2.35, 1.29, 1.1);
  group("tang", 7, 0.49, 5.8, -7.3, 10.3, 3.3, 2.2, -0.24, -1.18, 2.4, 1.2, 0.88);
  group("tang", 8, 0.48, -2, -7.62, 22, 4.7, 2.9, 0.19, 0.3, 2.2, 1.45, 0.92);
  group("bannerfish", 15, 0.52, 0, -10.88, -3, 2.03, 6.8, 0.166, 0.26, 2.48, 1.48, 1.9);
  group("bannerfish", 8, 0.5, -12.8, -8.8, -13.5, 3.86, 4.4, -0.174, 2.68, 2.35, 1.62, 1.7);
  group("fusilier", 32, 0.46, 0, -6.3, 6.04, 10.3, 2.7, -0.128, 0.425, 0.8, 1.91, 1.32);
  group("fusilier", 46, 0.47, 1, -9, -16.7, 11.7, 5.5, -0.154, 1, 1.14, 2.46, 1.8);
  return schools;
}

const delta = new T.Vector3(),
  velocity = new T.Vector3();
function displace(p, center, range) {
  const d2 = p.distanceToSquared(center);
  if (d2 >= range * range) return;
  if (d2 < 1e-9) p.y += range;
  else p.addScaledVector(delta.subVectors(p, center), range / Math.sqrt(d2) - 1);
}
function rocks(p, r) {
  const { x, y, z } = p;
  const d = distance(x, y, z);
  if (d >= r) return;
  delta.set(
    distance(x + 0.01, y, z) - distance(x - 0.01, y, z),
    distance(x, y + 0.01, z) - distance(x, y - 0.01, z),
    distance(x, y, z + 0.01) - distance(x, y, z - 0.01),
  );
  p.addScaledVector(delta.normalize(), r - d + 0.02);
}
function separate(all) {
  for (let i = 0; i < all.length; i++) {
    const {
      object: { position: p },
      radius,
    } = all[i];
    for (let k = 0; k < i; k++) {
      const other = all[k],
        q = other.object.position;
      const range = radius + other.radius + 0.05;
      const d2 = p.distanceToSquared(q);
      if (d2 >= range * range) continue;
      if (d2 < 1e-9) delta.set(0, range * 0.5, 0);
      else delta.subVectors(p, q).multiplyScalar(0.5 * (range / Math.sqrt(d2) - 1));
      p.add(delta);
      q.sub(delta);
    }
  }
}
function avoid(s, ctx, jellies) {
  const p = s.object.position;
  const r = s.radius + 0.08;
  // Static colony spheres cost one broad phase per metre of travel, not per frame.
  if (s.sampled.distanceToSquared(p) > 1) {
    s.sampled.copy(p);
    s.neighbours.length = 0;
    for (const rock of ctx.rocks) {
      if (p.distanceToSquared(rock) < (rock.r + r + 1.5) ** 2) s.neighbours.push(rock);
    }
  }
  rocks(p, r);
  for (const rock of s.neighbours) displace(p, rock, rock.r + r);
  for (const jelly of jellies) displace(p, jelly.object.position, jelly.radius + r + 0.17);
  for (const animal of ctx.moving) displace(p, animal, animal.r + r + 0.34);
  displace(p, ctx.pose, r + 0.61);
}
function settle(s, pose) {
  const p = s.object.position;
  for (const rock of s.neighbours) displace(p, rock, rock.r + s.radius + 0.06);
  displace(p, pose, s.radius + 0.65);
}
function orient(s, t, dt) {
  const { object, last } = s;
  velocity.subVectors(object.position, last);
  if (velocity.lengthSq() < 1e-8) course(s, t + 0.05, velocity).sub(s.home);
  const yaw = atan2(-velocity.z, velocity.x);
  const pitch = Math.atan2(velocity.y, Math.hypot(velocity.x, velocity.z));
  const r = object.rotation;
  const turn = atan2(sin(yaw - r.y), cos(yaw - r.y));
  const alpha = dt > 0 ? 1 - Math.exp(-8 * dt) : 1;
  r.set(
    r.x + (0.24 * sin(turn) - r.x) * alpha,
    r.y + turn * alpha,
    r.z + (0.49 * Math.tanh(2 * pitch) - r.z) * alpha,
    "YZX",
  );
}

export function fish(ctx) {
  const groups = formation(ctx.hosts);
  const all = Object.values(groups).flat();
  const clock = { value: 0 };
  const update = Object.entries(groups).map(([id, swimmers]) => shoal(ctx.scene, id, swimmers, clock));
  for (const { object, id, radius } of all) ctx.targets.push({ object, id, radius });
  const jellies = [];
  function tick(t, dt) {
    jellies.length = 0;
    for (const target of ctx.targets) if (target.id === "jelly") jellies.push(target);
    clock.value = t;
    for (const s of all) {
      const p = s.object.position;
      s.last.copy(p);
      p.sub(s.home)
        .multiplyScalar(Math.exp(-2.7 * dt))
        .add(course(s, t, s.home));
    }
    for (const s of all) avoid(s, ctx, jellies);
    // A startled school can be squeezed between the camera and a coral head.
    // Relax those contacts together before deriving the bank from actual motion.
    for (let pass = 0; pass < 3; pass++) {
      separate(all);
      for (const s of all) settle(s, ctx.pose);
    }
    for (const s of all) orient(s, t, dt);
    for (const upload of update) upload();
  }
  tick(0, 0);
  return { tick };
}
