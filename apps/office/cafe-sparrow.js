import { ink, brass, walnut, oak, paper } from "./cafe-craft.js";

function sparrow(k) {
  const { oval, rod, round, mobile } = k;
  const body = mobile(5.485, 1.57, -2.72),
    head = mobile(),
    wings = [];
  oval(body, walnut, 0, 0.127, 0, 0.107, 0.108, 0.144, 13);
  oval(body, paper, 0, 0.113, 0.043, 0.104, 0.094, 0.117, 12);
  oval(body, ink, 0, 0.132, -0.15, 0.052, 0.017, 0.115).rotation.x = 0.38;
  oval(head, oak, 0, 0, 0, 0.111, 0.103, 0.108, 14);
  oval(head, paper, 0, -0.015, 0.046, 0.109, 0.08, 0.08, 12);
  oval(head, walnut, 0, 0.041, 0, 0.112, 0.075, 0.104, 12);
  round(head, ink, 0, -0.021, 0.137, 0.003, 0.053, 0.025, 8).rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) {
    const x = s * 0.053;
    oval(head, ink, x, 0, 0.111, 0.016, 0.021, 0.012);
    oval(head, paper, x + 0.003, 0.008, 0.121, 0.004, 0.005, 0.003);
    oval(head, 0xe78357, x * 1.39, -0.028, 0.099, 0.016, 0.011, 0.009);
    rod(body, brass, [x, 0.062, 0], [x, 0.008, 0.03], 0.009);
    rod(body, brass, [x - 0.013 * s, 0.008, 0.019], [x + 0.019 * s, 0.008, 0.062], 0.009);
    const wing = mobile(s * 0.087, 0.153, 0);
    wings.push(wing);
    oval(wing, walnut, s * 0.025, -0.033, -0.034, 0.025, 0.064, 0.107, 10).rotation.x = -0.25;
    for (let i = 0; i < 2; i++)
      oval(wing, oak, s * 0.041, -0.012 - i * 0.023, -0.044, 0.013, 0.011, 0.068).rotation.x = -0.25;
  }
  return { body, head, wings };
}
function pose(bird, flap, bow, time) {
  const { head, wings, body } = bird;
  head.position
    .set(0, 0.218 - 0.078 * bow, 0.064 + 0.054 * bow)
    .applyQuaternion(body.quaternion)
    .add(body.position);
  head.rotation.set(0.95 * bow, body.rotation.y + 0.14 * Math.sin(time * 3), 0.096 * Math.cos(time * 2.1), "YXZ");
  for (let i = 0; i < 2; i++) {
    const side = i * 2 - 1;
    wings[i].position
      .set(side * 0.087, 0.153, 0)
      .applyQuaternion(body.quaternion)
      .add(body.position);
    wings[i].rotation.set(0, body.rotation.y, side * flap * (1.65 + Math.sin(time * 35)), "YXZ");
  }
}
// Lives on the left speaker. The bell calls it over; a second tap sends
// it back after its snack. Flight clears the top and front of the post rack.
export function service(k) {
  const { kit, room, round, oval, mobile, timers } = k,
    cap = mobile(1.6, 1.08, -2.59);
  round(room, ink, 1.6, 1.05, -2.59, 0.136, 0.06, 0.144);
  oval(cap, brass, 0, 0, 0, 0.117, 0.113, 0.117, 14);
  round(cap, ink, 0, 0.12, 0, 0.015, 0.043);
  round(cap, 0xd84828, 0, 0.149, 0, 0.037, 0.019);
  k.occlusion(room, 1.6, 1.02, -2.59, 0.47, 0.47);
  const bird = sparrow(k),
    crumbs = mobile(1.84, 1.03, -2.473);
  for (let i = 0; i < 7; i++)
    oval(crumbs, walnut, 0.043 * Math.cos(i * 3.41), 0, 0.026 * Math.sin(i * 3.41), 0.009, 0.009, 0.012, 6);
  let visit = false,
    ring = 0,
    progress = 0,
    feed = 0;
  function run() {
    if (feed > 0) return;
    if (progress === 1) {
      feed = 1;
      kit.sound("bird");
      return "A crumb for the house sparrow.";
    }
    ring = 1;
    kit.sound("bell");
    visit = true;
  }
  kit.action({
    id: "bell",
    kind: "inspect",
    label: () => (progress === 1 ? "Feed the sparrow" : "Ring the service bell"),
    x: 1.77,
    y: 1.185,
    z: -2.59,
    w: 0.745,
    h: 0.4,
    d: 0.49,
    run,
  });
  timers.push(({ dt, time, reduced }) => {
    ring = Math.max(0, ring - dt * 1.9);
    cap.rotation.z = reduced ? 0 : Math.sin(ring * 36) * ring * 0.22;
    if (feed > 0) {
      feed = Math.max(0, feed - dt * 0.61);
      visit = feed > 0;
    }
    crumbs.visible = feed > 0.16;
    crumbs.scale.setScalar(feed);
    progress = reduced ? Number(visit) : Math.max(0, Math.min(1, progress + (visit ? 1 : -1) * dt * 0.59));
    const u = progress * progress * (3 - 2 * progress),
      arc = Math.sin(Math.PI * u);
    bird.body.position.set(5.485 - 3.535 * u, 1.57 - 0.55 * u + 1.13 * arc, -2.72 + 0.103 * u + 0.69 * arc);
    const clock = reduced ? 0 : time;
    bird.body.rotation.y = -0.66 + 0.19 * Math.sin(clock * 2) + (visit ? -0.84 : 2.12) * arc;
    // Keep time only at the speaker; interrupt the head bob for the bell.
    const bob = !reduced && progress === 0 && k.beat != null ? 0.29 * Math.sin(k.beat * Math.PI) ** 4 : 0;
    pose(bird, Math.min(1, arc * 5), Math.abs(Math.sin(feed * 3 * Math.PI)) + bob, clock);
  });
}
