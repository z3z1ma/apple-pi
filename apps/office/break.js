// Stay inside the ring of furniture in studio.js. Each stop faces something
// nearby: the board, espresso machine, turntable, sleeping cat or a planter.
const stops = [
  { x: -4.59, z: 0, yaw: Math.PI / 2 },
  { x: -3.6, z: -3.44, yaw: 0 },
  { x: -1.14, z: -3.47, yaw: 0 },
  { x: 3.88, z: -3.34, yaw: 0.28 },
  { x: -3.26, z: 3.85, yaw: Math.PI },
  { x: 3.58, z: 3.85, yaw: Math.PI },
  { x: 5.61, z: 0.46, yaw: -Math.PI / 2 },
];
function inside({ x, z }) {
  return x >= -4.8 && x <= 5.72 && z >= -3.48 && z <= 3.94;
}
function frame({ position, rotation } = { position: { x: 0, z: 0 }, rotation: { y: 0 } }) {
  const { x: ox, z: oz } = position,
    yaw = rotation.y;
  const s = Math.sin(yaw),
    c = Math.cos(yaw);
  return {
    matches(group) {
      return ox === group.position.x && oz === group.position.z && yaw === group.rotation.y;
    },
    world(x, z) {
      return { x: ox + c * x + s * z, z: oz + c * z - s * x };
    },
    local({ x, z }) {
      x -= ox;
      z -= oz;
      return { x: c * x - s * z, z: c * z + s * x };
    },
  };
}
// Separating axes of the expanded footprint and a path segment: both
// furniture axes plus the segment normal. Check whole edges, not samples.
function obstacle(space, x, z, w, d) {
  const corners = [];
  for (const i of [-1, 1]) for (const j of [-1, 1]) corners.push(space.world(x + i * (w + 0.04), z + j * (d + 0.04)));
  function blocks(a, b) {
    const u = space.local(a),
      v = space.local(b);
    const mx = (u.x + v.x) / 2 - x,
      mz = (u.z + v.z) / 2 - z;
    const dx = (u.x - v.x) / 2,
      dz = (u.z - v.z) / 2;
    return (
      Math.abs(mx) <= w + Math.abs(dx) &&
      Math.abs(mz) <= d + Math.abs(dz) &&
      Math.abs(mx * dz - mz * dx) <= w * Math.abs(dz) + d * Math.abs(dx)
    );
  }
  return { corners, blocks };
}
function distance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
function nearest(nodes, from, clear) {
  let next;
  for (const node of nodes) {
    if (node.done) continue;
    const cost = from.cost + distance(from.p, node.p);
    if (cost < node.cost && clear(from.p, node.p)) {
      node.cost = cost;
      node.parent = from;
    }
    if (!next || node.cost < next.cost) next = node;
  }
  return next;
}
function obstacles(spaces, origin) {
  const boxes = spaces
    .filter((space) => space !== origin)
    .flatMap((space) => [obstacle(space, 0, 0, 1.26, 0.745), obstacle(space, 0, 0.7, 0.59, 0.65)]);
  // Leave the reading chair and coffee table out of the east aisle.
  boxes.push(obstacle(frame(), 5.2, -2.6, 0.75, 1.2));
  // In a tight layout the chair itself might not have room to roll back.
  const back = origin.world(0, 1.08),
    side = origin.world(0.57, 1.08);
  if (boxes.some((box) => box.blocks(back, side))) return;
  boxes.push(obstacle(origin, 0, 0, 1.26, 0.745), obstacle(origin, 0.568, 0.855, 0.55, 0.62));
  return boxes;
}
// Shortest visible paths to the nearest three stops. Only planned when a break
// starts: layout edits cancel the walk and invalidate the return path.
function route(spaces, origin) {
  const start = origin.world(-0.09, 0.85);
  const boxes = obstacles(spaces, origin);
  if (!boxes || !inside(start)) return;
  const clear = (a, b) => !boxes.some((box) => box.blocks(a, b));
  const nodes = [...boxes.flatMap((box) => box.corners), ...stops].filter(inside).map((p) => ({ p, cost: Infinity }));
  const choices = [];
  let from = { p: start, cost: 0 };
  while (from && from.cost < 10 && choices.length < 3) {
    from.done = true;
    if (from.p.yaw !== undefined && from.cost > 1.25) choices.push(from);
    from = nearest(nodes, from, clear);
  }
  let end = choices[Math.floor(Math.random() * choices.length)];
  const path = [];
  while (end) {
    path.unshift(end.p);
    end = end.parent;
  }
  return path.length ? path : null;
}
function idle({ agent, walking }) {
  return !walking && agent && !agent.working && !agent.held;
}
function turn(pose, yaw, dt) {
  const delta = yaw - pose.yaw;
  const angle = Math.atan2(Math.sin(delta), Math.cos(delta));
  pose.yaw += Math.sign(angle) * Math.min(Math.abs(angle), 5 * dt);
  return Math.abs(angle);
}
function step(pose, target, dt, blocked) {
  const angle = turn(pose, Math.atan2(pose.x - target.x, pose.z - target.z), dt);
  const gap = distance(pose, target);
  const speed = Math.max(0, Math.cos(angle));
  const move = Math.min(gap, dt * speed);
  const fraction = gap ? move / gap : 1;
  const x = pose.x + (target.x - pose.x) * fraction,
    z = pose.z + (target.z - pose.z) * fraction;
  if (blocked(x, z)) {
    pose.stride = 0;
    return false;
  }
  pose.beat += move * 7.4;
  pose.x = x;
  pose.z = z;
  pose.stride += (speed - pose.stride) * Math.min(1, dt * 10);
  return move === gap;
}
function stroll(desk, desks, people) {
  if (desk.reaction.held || Math.abs(desk.turn) > 0.025) return;
  const spaces = desks.map((d) => frame(d.group));
  const space = spaces[desks.indexOf(desk)];
  const path = route(spaces, space);
  if (!path) return;
  const origin = desk.group.parent.position;
  function world(x, z) {
    const p = space.world(x, z);
    p.x += origin.x;
    p.z += origin.z;
    return p;
  }
  const rollback = world(0.29, 1.02);
  if (people.some((p) => distance(p, rollback) < 0.94)) return;
  function blocked(x, z) {
    const next = world(x, z);
    return people.some((p) => distance(p, next) < 0.64 && distance(p, next) < distance(p, desk.tag));
  }
  const look = path.at(-1).yaw - desk.group.rotation.y;
  const points = path.map((p) => space.local(p));
  const pose = { x: 0, z: 0.7, yaw: 0, away: 0, stride: 0, beat: 0 };
  desk.pose = pose;
  let index = 1,
    wait = 4 + Math.random() * 5,
    returning = false;
  function rise(dt) {
    pose.away = Math.max(0, Math.min(1, pose.away + dt / 1.05));
    const ease = pose.away ** 2 * (3 - 2 * pose.away);
    pose.z = 0.7 + 0.15 * ease;
    pose.x = -0.09 * ease;
  }
  function home(dt) {
    if (index === points.length) index--;
    if (index > 0) {
      if (step(pose, points[index - 1], dt, blocked)) index--;
      return;
    }
    pose.stride = 0;
    if (turn(pose, 0, dt) < 0.03) rise(-dt);
  }
  function tick(t, dt, player) {
    if (desk.reaction.held && pose.away === 1) {
      pose.stride = 0;
      turn(pose, Math.atan2(desk.tag.x - player.x, desk.tag.z - player.z) - desk.point.yaw, dt);
      return true;
    }
    if (!idle(desk) || wait <= 0) returning = true;
    if (pose.away < 1) rise(returning ? -dt : dt);
    else if (returning) home(dt);
    else if (index < points.length) {
      if (step(pose, points[index], dt, blocked)) index++;
    } else {
      pose.stride = 0;
      turn(pose, look + 0.23 * Math.sin(t * 1.19), dt);
      wait -= dt;
    }
    return pose.away > 0;
  }
  function valid(current) {
    return (
      !desk.walking &&
      current.includes(desk) &&
      current.length === spaces.length &&
      current.every((d, i) => spaces[i].matches(d.group))
    );
  }
  return { desk, tick, valid };
}
export function breaks() {
  let active,
    delay = 3,
    next = 0;
  const people = [];
  function nearby(player, actors, eye) {
    people.length = 0;
    people.push(player);
    if (player.third && eye.y < 2.2) people.push(eye);
    for (const a of actors) people.push(a.group.position);
  }
  return (desks, { time, dt, player, eye, editing, reduced }, actors) => {
    const paused = editing || reduced;
    nearby(player, actors, eye);
    if (active) {
      if (!paused && active.valid(desks) && active.tick(time, dt, player)) return;
      active.desk.pose = null;
      active = null;
      delay = 4 + Math.random() * 7;
    }
    if (paused || !desks.length) return;
    delay -= dt;
    if (delay > 0) return;
    const desk = desks[next++ % desks.length];
    if (idle(desk)) active = stroll(desk, desks, people);
    delay = 0.24;
  };
}
