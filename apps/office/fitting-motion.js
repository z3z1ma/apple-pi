import * as T from "./graphics.js";
import { bookOfNotes } from "./fitting-book.js";

const { cos, sin, PI } = Math;
const { smoothstep, lerp } = T.MathUtils;

function hand() {
  return {
    weight: 0,
    elbow: new T.Vector3(),
    wrist: new T.Vector3(),
    rotation: new T.Quaternion(),
    angles: new T.Euler(),
  };
}
function wave(right, weight, t) {
  const arc = weight * 2.91;
  const beat = sin(t * 8.7) * (0.54 + 0.46 * cos(t * 2.31));
  right.weight = weight;
  right.elbow.set(0.306, 1.087, -0.114);
  right.wrist.set(0.341 + 0.044 * beat, 1.087 - 0.276 * cos(arc), -0.114 - 0.276 * sin(arc));
  right.rotation.setFromEuler(right.angles.set(arc + 0.25, -0.19, 0.38 * beat + 0.04, "ZXY"));
}
function hip(left, weight, t) {
  left.weight = weight;
  left.elbow.set(-0.393, 1.057 + 0.006 * sin(1.1 * t), 0.056);
  left.wrist.set(-0.217, 0.94, -0.106);
  left.rotation.setFromEuler(left.angles.set(0.32, -0.53, 0.56, "YXZ"));
}
function cradle(hand, s, t) {
  hand.elbow.set(s * 0.247, 1.012, -0.073);
  hand.wrist.set(s * 0.166, 1.027 + 0.005 * sin(1.6 * t), -0.305);
  hand.rotation.setFromEuler(hand.angles.set(2.14, 0.63 * s, -0.52 * s, "YXZ"));
}
// Blend both endpoints through a pose change. Going directly from a wave
// to reading must not make the forearm jump to the book halfway through.
function hands(pose, mix, t, grip) {
  hip(pose.left, 1 - mix.walk - mix.read, t);
  wave(pose.right, mix.greet, t);
  if (!mix.read) return;
  for (const s of [-1, 1]) {
    const arm = s === 1 ? pose.right : pose.left;
    cradle(grip, s, t);
    arm.weight += mix.read;
    const blend = mix.read / arm.weight;
    arm.elbow.lerp(grip.elbow, blend);
    arm.wrist.lerp(grip.wrist, blend);
    arm.rotation.slerp(grip.rotation, blend);
  }
}
// Cross-fade the gait itself (not the mesh) so new fabric catches exactly
// the same beat. The ankle solver in avatar.js takes care of heel strikes.
export function movement(parent) {
  const grip = hand();
  const notes = bookOfNotes(parent);
  const pose = { right: hand(), left: hand(), attention: 1, beat: 1.29 };
  let name = "stand",
    start = 0,
    elapsed = 0;
  let from = { walk: 0, greet: 0, read: 0 };
  const mix = { ...from };
  function change(next) {
    if (name === next) return;
    name = next;
    start = elapsed;
    from = { ...mix };
  }
  function advance(dt, still) {
    elapsed += dt;
    const alpha = still ? 1 : smoothstep(elapsed - start, 0, 0.61);
    for (const mode in mix) mix[mode] = lerp(from[mode], Number(mode === name), alpha);
    pose.beat = still ? 1.29 : (pose.beat + dt * (6.1 + mix.walk * 1.46)) % (2 * PI);
  }
  function apply(actor, yaw, pointer, still, photo) {
    const t = still ? 0.72 : elapsed;
    const { walk, greet, read } = mix;
    const glance = (1 - walk * 0.66) * (1 - read);
    const acknowledge = sin(t * 0.94) * 0.035;
    pose.eyesOpen = still || photo;
    pose.twist = (0.143 + acknowledge) * (1 - walk) * (1 - read) - 0.154 * greet;
    pose.look = (-pose.twist - 0.39 * sin(yaw) + pointer.x * 0.23) * glance + read * 0.068 * sin(t * 2.2);
    pose.nod = (0.036 - 0.16 * pointer.y) * glance - 0.39 * read - greet * 0.057 * cos(t * 3.5);
    pose.tilt = 0.035 + 0.11 * greet - 0.064 * read;
    pose.smile = 0.39 + 0.61 * greet - 0.28 * read;
    hands(pose, mix, t, grip);
    notes(read, t);
    actor.update(t, false, 1, 1.18 * walk, pose);
  }
  return { change, advance, apply };
}
