import { ground } from "./garden-plan.js";
import * as T from "./graphics.js";
const { damp } = T.MathUtils;
const { cos, sin, hypot } = Math;
const walk = 2.65,
  run = 5.8;

export function locomotion(move, touch, onFoot) {
  const player = { x: 0, y: 0, z: 8, yaw: 0, bodyYaw: 0, beat: 0, speed: 0, seated: false, third: false };
  const keys = new Set();
  let vx = 0,
    vz = 0,
    vy = 0,
    altitude = 0,
    effort = 0,
    landing = 0;
  let standAt;
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
  function resetInput() {
    keys.clear();
    touch.reset();
    vx = vz = player.speed = 0;
  }
  function place(x, z, yaw, seat) {
    resetInput();
    altitude = vy = effort = landing = player.beat = 0;
    if (seat && !player.seated) standAt = { x: player.x, z: player.z };
    player.x = x;
    player.z = z;
    player.seated = !!seat;
    player.y = seat ? seat.y - 0.45 : ground(x, z);
    player.bodyYaw = player.yaw = yaw;
  }
  function stand() {
    player.seated = false;
    player.x = standAt.x;
    player.z = standAt.z;
    player.y = ground(player.x, player.z);
  }
  function jump() {
    if (!altitude && !vy) vy = 4.8;
  }
  function vertical(dt) {
    landing = damp(landing, 0, 15, dt);
    if (player.seated || (!vy && !altitude)) return;
    altitude += (vy - 9 * dt) * dt;
    vy -= 18 * dt;
    if (altitude <= 0) {
      altitude = vy = 0;
      landing = 0.049;
      onFoot?.("land");
    }
  }
  function gait(dt, dx, dz) {
    const speed = Math.min(run, hypot(dx, dz) / dt);
    player.speed = speed;
    if (speed < 0.04) return;
    const angle = Math.atan2(-dx, -dz) - player.bodyYaw;
    player.bodyYaw += Math.atan2(sin(angle), cos(angle)) * (1 - Math.exp(-17 * dt));
    if (altitude) return;
    // Longer strides at speed. Contact, camera bob and animation sample
    // the same travelled distance, including while sliding along a wall.
    const before = Math.floor(player.beat / Math.PI + 0.5);
    player.beat += (speed * dt * Math.PI) / (0.44 + speed * 0.19);
    if (Math.floor(player.beat / Math.PI + 0.5) !== before) onFoot?.(before % 2 ? "right" : "left");
  }
  function stride(dt, x, z) {
    const length = hypot(x, z);
    const sprint = keys.has("shift") || hypot(touch.left.x, touch.left.y) > 0.88;
    const speed = (sprint ? run : walk) / Math.max(1, length);
    const c = cos(player.yaw) * speed,
      s = sin(player.yaw) * speed;
    // Integrate the exponential over the whole frame, so acceleration and
    // stopping distance don't depend on the display refresh rate.
    const rate = length ? 15 : 23;
    const tx = x * c + z * s,
      tz = z * c - x * s;
    const nextX = damp(vx, tx, rate, dt),
      nextZ = damp(vz, tz, rate, dt);
    const dx = tx * dt + (vx - nextX) / rate,
      dz = tz * dt + (vz - nextZ) / rate;
    vx = nextX;
    vz = nextZ;
    if (hypot(dx, dz) < 0.00001) {
      player.speed = 0;
      return;
    }
    travel(dt, dx, dz);
  }
  function travel(dt, dx, dz) {
    const next = move(player.x, player.z, dx, dz);
    gait(dt, next.x - player.x, next.z - player.z);
    player.x = next.x;
    player.z = next.z;
    player.y = ground(player.x, player.z) + altitude;
  }
  function step(dt) {
    if (!dt) return;
    vertical(dt);
    const x = axis("d", "a") + touch.left.x,
      z = axis("s", "w") + touch.left.y;
    if (player.seated && (x || z)) stand();
    if (!player.seated) stride(dt, x, z);
    if (!player.seated) player.y = ground(player.x, player.z) + altitude;
    effort = damp(effort, altitude ? 0 : player.speed / run, 12, dt);
  }
  function turn(dt, look) {
    const { x, y } = touch.right;
    const gain = Math.hypot(x, y);
    look(
      (axis("arrowright", "arrowleft") * 2.55 + x * gain * 3.9) * dt,
      (axis("arrowdown", "arrowup") * 1.67 + y * gain * 2.35) * dt,
    );
  }
  return {
    player,
    keys,
    place,
    jump,
    stand,
    resetInput,
    step,
    follow(dt, p) {
      travel(dt, p.x - player.x, p.z - player.z);
      effort = damp(effort, player.speed / run, 12, dt);
    },
    turn,
    get bob() {
      return sin(player.beat * 2) * 0.024 * effort - landing;
    },
    get rush() {
      return Math.max(0, (effort - 0.45) / 0.55);
    },
  };
}
