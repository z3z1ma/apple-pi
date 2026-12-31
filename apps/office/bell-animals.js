import * as T from "./graphics.js";
import { origin } from "./bell-plan.js";
import { cat } from "./bell-animals-cat.js";
import { songbird } from "./bell-animals-bird.js";
import { butterflies } from "./bell-animals-wing.js";

const { sin, cos, atan2, hypot } = Math;
const { smoothstep, damp, clamp } = T.MathUtils;

// A radial falloff under paws and claws keeps them grounded, including
// under the shop awnings where the sun never casts a shadow.
function contacts({ shape }, cats, birds) {
  const circle = new T.CircleGeometry(1, 18).rotateX(-Math.PI / 2);
  const rgba = new T.BufferAttribute(new Float32Array(4 * circle.attributes.position.count).fill(1), 4);
  for (let i = 1; i < rgba.count; i++) rgba.setW(i, 0);
  circle.setAttribute("color", rgba);
  const shade = shape(
    circle,
    new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.59, depthWrite: false }),
  );
  for (const cat of cats) {
    shade(cat, 0x25101e, 0, 0.27, 0, 28, 1, 25);
    for (const s of [-1, 1]) shade(cat, 0x351921, s * 5.8, 0.27, 13.48, 9, 1, 10);
  }
  for (const bird of birds) {
    shade(bird, 0x351921, 0, 0.29, 0, 16, 1, 15);
    for (const s of [-1, 1]) shade(bird, 0x351921, s * 4, 0.29, 2.02, 5, 1, 7);
  }
}
// Catch the corresponding voice in a few details, as if enamel had
// picked up the lights on the carillon. No extra lights or draw calls.
function enamel(mesh, parts) {
  const gems = [];
  const tint = new T.Color();
  for (const [i, part] of parts.entries()) {
    mesh.setColorAt(i, part.color);
    if (part.voice) gems.push({ i, color: part.color, voice: part.voice });
  }
  return ({ night = 0, music, reduced }) => {
    if (!gems.length) return;
    const dusk = smoothstep(night, 0.4, 1);
    for (const { i, color, voice } of gems) {
      const note = reduced ? 0 : (music?.[voice] ?? 0);
      mesh.setColorAt(i, tint.copy(color).multiplyScalar((1 + 1.65 * dusk) * (1 + 1.6 * note)));
    }
    mesh.instanceColor.needsUpdate = true;
  };
}

// Pose in centimetres on an independent rig, then draw all the articulated
// parts, regardless of species, in a handful of instanced batches.
function workshop(group) {
  const root = new T.Group();
  const shapes = [];
  const material = new T.MeshPhongMaterial({ specular: 0x1b1422, shininess: 22 });
  function joint(parent, x = 0, y = 0, z = 0) {
    const bone = new T.Object3D();
    bone.position.set(x, y, z);
    parent.add(bone);
    return bone;
  }
  function shape(geometry, finish = material) {
    const parts = [];
    shapes.push(() => {
      const mesh = new T.InstancedMesh(geometry, finish, parts.length);
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.name = "The Bellflower chorus";
      const gleam = enamel(mesh, parts);
      group.add(mesh);
      return (frame) => {
        gleam(frame);
        for (let i = 0; i < parts.length; i++) mesh.setMatrixAt(i, parts[i].matrixWorld);
        mesh.instanceMatrix.needsUpdate = true;
      };
    });
    return (parent, color, x, y, z, w, h = w, d = w) => {
      const part = joint(parent, x, y, z);
      part.scale.set(w, h, d);
      part.color = new T.Color(color);
      parts.push(part);
      return part;
    };
  }
  function stand(x, y, z, yaw, scale) {
    const node = joint(root, x, y, z);
    node.rotation.y = yaw;
    node.scale.setScalar(0.01 * scale);
    return node;
  }
  function finish() {
    const batches = shapes.map((make) => make());
    return (frame) => {
      root.updateMatrixWorld();
      for (const update of batches) update(frame);
    };
  }
  return {
    shape,
    joint,
    stand,
    finish,
    round: shape(new T.SphereGeometry(1, 14, 9)),
    oval: shape(new T.SphereGeometry(1, 8, 4)),
    dot: shape(new T.SphereGeometry(1, 6, 3)),
    point: shape(new T.ConeGeometry(1, 2, 7)),
  };
}

// The animals notice someone stopping by, but won't twist through the
// back of their perch to follow them.
function glance(animal) {
  const yaw = animal.rotation.y,
    { x, z } = animal.position;
  const gaze = { turn: 0, lift: 0 };
  return ({ eye, dt, reduced }) => {
    if (reduced) {
      gaze.turn = gaze.lift = 0;
      return gaze;
    }
    const u = eye.x - origin.x - x,
      v = eye.z - origin.z - z;
    const a = atan2(u * cos(yaw) - v * sin(yaw), v * cos(yaw) + u * sin(yaw));
    const d = hypot(u, v);
    const interest = (1 - smoothstep(d, 1.1, 4)) * (1 - smoothstep(Math.abs(a), 1.5, 2.6));
    gaze.turn = damp(gaze.turn, interest * clamp(a, -1.05, 1.05), 5, dt);
    gaze.lift = damp(gaze.lift, interest, 4, dt);
    return gaze;
  };
}
export function animals({ group }) {
  const art = workshop(group);
  const bench = art.stand(-2.4, 0.5, -4.5, 1.82, 1),
    luthier = art.stand(5.57, 0.98, -4, -1.63, 0.88),
    post = art.stand(2.4, 1.28, -2.1, -2.09, 1),
    bakery = art.stand(-5.57, 0.98, -4, 1.57, 0.85);
  const animate = [
    cat(art, bench, glance(bench), true),
    cat(art, luthier, glance(luthier), false),
    songbird(art, post, glance(post), true),
    songbird(art, bakery, glance(bakery), false),
    butterflies(art),
  ];
  contacts(art, [bench, luthier], [post, bakery]);
  const update = art.finish();
  return (frame) => {
    const t = frame.reduced ? 0 : frame.time;
    for (const step of animate) step(frame, t);
    update(frame);
  };
}
