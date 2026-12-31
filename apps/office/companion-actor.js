import * as T from "./graphics.js";
import { traveler } from "./avatar.js";
import { grip } from "./life-attention.js";
import { fieldPack } from "./companion-actor-pack.js";

const { abs, sin, cos, min, PI } = Math;
const { damp, clamp, smoothstep, lerp } = T.MathUtils;

// The elbow leads the invitation, then the wrist unfurls. Rotate around
// the upper and lower arm rather than shortening the bones on the way up.
function offer(hand, side, bearing, raise, height, flourish) {
  const upper = 1.08 * raise;
  const lower = (2.18 + flourish) * raise;
  const out = 0.053 * cos(upper) + 0.029 * sin(upper);
  hand.elbow.set(
    side * (0.19 + out) - 0.28 * sin(upper) * sin(bearing),
    height - 0.28 * cos(upper),
    -0.28 * sin(upper) * cos(bearing),
  );
  hand.wrist.set(
    hand.elbow.x - 0.283 * sin(lower) * sin(bearing),
    hand.elbow.y - 0.283 * cos(lower),
    hand.elbow.z - 0.283 * sin(lower) * cos(bearing),
  );
  hand.rotation.setFromEuler(hand.angles.set(lower - 0.43 * raise, bearing, 0, "YXZ")).multiply(hand.roll);
}
function arm(side) {
  const hand = grip();
  hand.angles = new T.Euler();
  hand.roll = new T.Quaternion().setFromEuler(new T.Euler(0, side * 0.31, 0));
  return hand;
}
function reachable({ point, seated, paused, speed = 0 }) {
  return Number.isFinite(point) && abs(point) < 1.56 && speed < 3.5 && !seated && !paused;
}
function invitation(pose, style) {
  let elapsed = 0,
    side = style.stance,
    weight = 0,
    bearing = 0;
  function lift(frame, dt) {
    const { point, still } = frame;
    const accessible = reachable(frame);
    // Point on acquiring a destination, then let the arm rest between cues.
    elapsed = accessible ? elapsed + dt : 0;
    const phase = (elapsed * style.tempo) % 6.8;
    const cue = accessible && (still || phase < 2.6);

    const reach = cue && side * point < 0.24;
    const target = Number(reach);
    weight = still ? target : clamp(weight + dt * (reach ? 1.68 : -1.66), 0, 1);
    // A new stop can lie well away from the previous one; sweep toward it
    // rather than snapping a raised hand across the field of view.
    if (reach) bearing = still || weight < 0.1 ? point : bearing + clamp(point - bearing, -4 * dt, 4 * dt);
    return phase;
  }
  return (dt, frame) => {
    const { point, still } = frame;
    if ((still || weight < 0.02) && reachable(frame)) side = abs(point) > 0.12 ? -Math.sign(point) : style.stance;
    const phase = lift(frame, dt);
    const amount = smoothstep(weight, 0.21, 1);
    pose.left.weight = pose.right.weight = 0;
    const flourish = still ? 0 : 0.076 * sin(phase * 4.7);
    const hand = side > 0 ? pose.right : pose.left;
    hand.weight = smoothstep(weight, 0, 0.68);
    offer(hand, side, bearing, amount, 0.879 + 0.398 * style.height, flourish);
    return amount;
  };
}
function attend(pose, style, t, dt, frame, amount) {
  const { watch = 0, point = 0, seated, still, speed = 0 } = frame;
  const idle = 1 - smoothstep(speed, 0.04, 1.6);
  // Look back to the walker after indicating the way, not permanently at
  // the destination. A passing glance is shorter when keeping pace.
  const check = still ? 0 : smoothstep(sin(t * style.tempo * 1.3), 0.35, 0.8);
  const interest = idle + 0.62 * (1 - idle) * check;
  const guide = amount * (1 - 0.67 * check);
  const angle = lerp(clamp(watch, -1.3, 1.3) * interest, clamp(point, -1.27, 1.27), guide);
  const ease = (a, b) => (still ? b : damp(a, b, 8, dt));
  pose.twist = ease(pose.twist, angle * (0.19 - 0.11 * amount));
  pose.look = ease(pose.look, clamp(angle - pose.twist, -1.05, 1.05));
  pose.nod = ease(pose.nod, (seated ? -0.21 : 0.039) * idle + 0.044 * amount - 0.083 * check);
  pose.smile = 0.42 + 0.43 * interest + 0.15 * amount;
  pose.tilt = style.stance * 0.067 * interest;
  pose.eyesOpen = still;
}
export function companionActor(seed) {
  const actor = traveler(seed);
  const { style } = actor;
  const swing = fieldPack(actor.body, style);
  const pose = { left: arm(-1), right: arm(1), attention: 1, look: 0, twist: 0, nod: 0, beat: style.phase };
  const invite = invitation(pose, style);
  let stride = 0;
  function update(time, frame) {
    const { speed = 0, still, dt = 1 / 60 } = frame;
    const t = still ? 0 : time;
    const step = min(0.1, dt);
    const run = min(1.36, speed * 0.42 + 0.48) * smoothstep(speed, 0, 0.56);
    stride = still ? 0 : damp(stride, run, 14, step);
    if (!still) pose.beat += (step * speed * PI) / (0.38 + speed * 0.157);
    const amount = invite(step, frame);
    attend(pose, style, t + style.phase, step, frame, amount);
    actor.update(t, false, 1, stride, pose);
    swing(t + style.phase, stride, pose.beat);
  }
  return { group: actor.group, dispose: actor.dispose, update };
}
