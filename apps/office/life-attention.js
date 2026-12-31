import * as T from "./graphics.js";
import { ground } from "./garden-plan.js";
import { delta, dist, face } from "./life-routes.js";

const { abs, sin, max } = Math;
const { clamp, damp, smoothstep } = T.MathUtils;
const from = new T.Vector3(),
  to = new T.Vector3();

// A glance down a row shouldn't make the whole office turn in unison.
// Use the visitor's gaze, not the overhead camera or the boom behind them.
export function approach(frame, actors, desks, clip) {
  if (frame.encounter) return frame.encounter;
  if (frame.ferry || frame.editing || frame.station != null) return;
  const q = frame.player;
  let nearest,
    score = Infinity;
  function consider(id, p) {
    const d = dist(q, p);
    if (d > 3.65) return;
    const angle = abs(delta(q.yaw ?? 0, face(q, p)));
    const cost = d * (1 + angle * 2.4);
    if (cost >= score || angle > 0.52 + max(0, 1.5 - d) * 0.5) return;
    // Above the desk footprint, below walls and tall bookcases.
    from.set(q.x, 1.69 + ground(q.x, q.z), q.z);
    to.set(p.x, 1.69 + ground(p.x, p.z), p.z);
    if (clip(from, to).distanceToSquared(to) > 0.001) return;
    nearest = id;
    score = cost;
  }
  for (const a of actors) if (a.group.visible !== false) consider(a.id, a.group.position);
  for (const d of desks) if (d.agent && d.personVisible !== false) consider(d.agent.id, d.tag);
  return nearest;
}

export function grip() {
  return { elbow: new T.Vector3(), wrist: new T.Vector3(), rotation: new T.Quaternion(), weight: 0 };
}
export function response({ phase, tempo, stance }) {
  return {
    pose: { right: grip(), look: 0, nod: 0, attention: 0 },
    palm: new T.Euler(),
    kind: Math.floor(phase * 1e7) % 4,
    tempo,
    stance,
    dwell: 0,
    linger: 0,
    hello: 0,
    held: false,
  };
}
// Brief glances don't stop a walk. A deliberate visit holds the pose through
// dismissal, then lets the interrupted route or desk routine resume in place.
export function notice(r, id, p, frame, who = frame.approach) {
  const { dt, encounter } = frame;
  const meeting = id === encounter;
  const seen = meeting || id === who;
  r.dwell = seen ? r.dwell + dt : 0;
  const noticed = meeting || r.dwell > 0.15 / r.tempo;
  if (meeting) r.linger = 1.25;
  else if (noticed && r.dwell < 2.7) r.linger = max(r.linger, 0.42);
  else r.linger = max(0, r.linger - dt);
  r.held = r.linger > 0;
  r.pose.attention = damp(r.pose.attention, Number(r.held), 6.5, dt);
  greetOnce(r, frame, noticed, !meeting && dist(p, frame.player) > 4.65);
}
function greetOnce(r, { dt, reduced }, noticed, reset) {
  if (reset || reduced) r.hello = 0;
  else if (noticed && !r.hello) r.hello = 1.7;
  if (r.hello > 0) r.hello = r.hello <= dt * r.tempo ? -1 : r.hello - dt * r.tempo;
}

// Keep the same shoulder when the visitor crosses directly behind a chair.
export function bearing(p, yaw, player, previous) {
  const angle = delta(yaw, face(p, player));
  return abs(angle) > 2.84 && abs(previous) > 0.1 ? Math.sign(previous) * abs(angle) : angle;
}
export function regard(r, frame, p, yaw, seated, idleLook, idleNod) {
  const { pose, kind, hello, stance } = r;
  const { attention } = pose;
  const { dt, player } = frame;
  const angle = bearing(p, yaw, player, pose.look);
  const height = (player.seated ? 1.2 : 1.63) + (player.y ?? 0) - (1.53 + p.y - 0.33 * seated);
  const pitch = clamp(Math.atan2(height, dist(p, player)), -0.33, 0.35);
  const accent = smoothstep(hello, 0.34, 1) * smoothstep(1.7 - hello, 0.18, 0.66);
  const nod = kind === 0 ? -0.31 * accent : -0.09 * accent;
  const tilt = kind === 2 ? 0.15 : 0.058;
  pose.twist = clamp(angle * 0.36, -0.32, 0.32) * attention;
  pose.look = damp(pose.look, idleLook * (1 - attention) + clamp(angle - pose.twist, -1.03, 1.03) * attention, 12, dt);
  pose.nod = damp(pose.nod, idleNod * (1 - attention) + (pitch + nod) * attention, 10, dt);
  pose.tilt = stance * tilt * attention * (0.47 + 0.53 * accent);
  pose.smile = attention * (0.75 + accent * 0.25);
}

// A bow, a high double wave, a small still salute or a low open-palmed hello.
export function greeting(r, seated, room, carry = 0, bob = 0) {
  const { hello, kind, palm, pose } = r;
  const { right } = pose;
  const arc = smoothstep(hello, 0, 0.42) * smoothstep(1.7 - hello, 0.23, 0.69);
  const wave = kind === 0 ? 0 : arc * room * (1 - carry);
  right.weight = max(wave, carry);
  if (wave > carry) {
    const high = [0, 0.074, 0.01, -0.089][kind];
    const wag = sin(hello * (kind === 1 ? 13 : 8)) * (kind === 2 ? 0.16 : 1);
    const y = 1.056 - 0.278 * seated;
    right.elbow.set(0.293, y + high * 0.56, -0.125 + 0.06 * seated);
    right.wrist.set(0.33 + wag * 0.034, y + 0.26 + high, -0.174 + high * 0.72 + 0.058 * seated);
    palm.set(kind === 3 ? 2.42 : 3.07, 0.07 + 0.82 * pose.look, 0.34 * wag, "YXZ");
  } else {
    right.elbow.set(0.279, 1, -0.056);
    right.wrist.set(0.225, 1.111 + bob, -0.287);
    palm.set(2.19, 0.31, 0, "YXZ");
  }
  right.rotation.setFromEuler(palm);
}

// A fast camera turn can move the boom inside even a stationary person.
export function inLens(eye, p, visible) {
  return eye.y < p.y + 1.94 && dist(eye, p) < (visible ? 0.32 : 0.42);
}
