import "./dive-swim.css";
import { distance } from "./dive-valley.js";

const { min, max, hypot, sin, cos } = Math;
const clampPitch = (v) => max(-1.53, min(1.53, v));
const damp = (v, goal, rate, dt) => goal + (v - goal) * Math.exp(-rate * dt);

// The eye is a small ball, not a point. Project the proposed step onto the
// wall instead of cancelling it: you can fin along the sand and under arches.
function reefGap(x, y, z, rocks, gap) {
  for (const b of rocks) {
    const dx = x - b.x,
      dy = y - b.y,
      dz = z - b.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < (gap + b.r) ** 2) gap = min(gap, Math.sqrt(d2) - b.r);
  }
  return gap;
}
const clearance = 0.56;
function ocean(ctx) {
  function gap(x, y, z) {
    const world = min(clearance - 0.7 - y, clearance + 32 - hypot(x, z), distance(x, y, z));
    return reefGap(x, y, z, ctx.moving, reefGap(x, y, z, ctx.rocks, world));
  }
  function project(p, x, y, z, attempts) {
    for (let i = 0; i < attempts; i++) {
      const d = gap(x, y, z);
      if (d >= clearance) {
        p.x = x;
        p.y = y;
        p.z = z;
        return true;
      }
      const nx = gap(x + 0.01, y, z) - gap(x - 0.01, y, z);
      const ny = gap(x, y + 0.01, z) - gap(x, y - 0.01, z);
      const nz = gap(x, y, z + 0.01) - gap(x, y, z - 0.01);
      const scale = (clearance + 0.001 - d) / max(0.001, hypot(nx, ny, nz));
      x += nx * scale;
      y += ny * scale;
      z += nz * scale;
    }
    return false;
  }
  return function move(p, dx, dy, dz) {
    // Always check, even at rest: a wing can sweep past a stationary diver.
    // If swimming into a tight crease fails, yield to the animal alone.
    if (!project(p, p.x + dx, p.y + dy, p.z + dz, 8)) project(p, p.x, p.y, p.z, 32);
  };
}

// Each pointer owns exactly one gesture, so a look drag can cross the pad
// while another finger is steering. Lost captures and a cancelled dive retire it.
function hold(el, enabled, start) {
  let active;
  function finish() {
    if (!active) return;
    const { id, end } = active;
    active = null;
    el.classList.remove("diving");
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
    end?.();
  }
  el.onpointerdown = (e) => {
    if (!enabled() || active || e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.classList.add("diving");
    active = { id: e.pointerId, ...start(e) };
  };
  el.onpointermove = (e) => {
    if (active?.id === e.pointerId) active.move?.(e);
  };
  el.onpointerup =
    el.onpointercancel =
    el.onlostpointercapture =
      (e) => {
        if (active?.id === e.pointerId) finish();
      };
  return finish;
}
const arrow = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 11l7-7 7 7M12 4v12M4 20q2-2 4 0t4 0 4 0 4 0"/></svg>`;
function fins(ctx, enabled) {
  const pad = document.createElement("div");
  pad.className = "dive-fins";
  pad.innerHTML = `<div class="dive-stick"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M44 13l6-5 6 5M44 87l6 5 6-5M13 44l-5 6 5 6M87 44l5 6-5 6"/></svg><i></i></div>
  <button type="button" aria-label="Swim up">${arrow}</button><button type="button" aria-label="Swim down">${arrow}</button>`;
  ctx.root.append(pad);
  const [stick, up, down] = pad.children;
  const axis = { x: 0, z: 0 };
  const slide = hold(stick, enabled, (e) => {
    const box = stick.getBoundingClientRect();
    const thumb = stick.lastElementChild;
    function move(event) {
      const x = event.clientX - box.left - box.width / 2;
      const y = event.clientY - box.top - box.height / 2;
      const d = hypot(x, y);
      const k = min(1, max(0, (d - 5) / (box.width * 0.32))) / max(d, 1);
      axis.x = x * k;
      axis.z = y * k;
      thumb.style.transform = `translate(${axis.x * box.width * 0.32}px,${axis.z * box.height * 0.32}px)`;
    }
    move(e);
    return {
      move,
      end() {
        axis.x = axis.z = 0;
        thumb.style.transform = "";
      },
    };
  });
  function press(button) {
    let pressed = false,
      pulse = 0;
    // Also register a short tap between frames or a keyboard activation.
    button.onclick = (e) => {
      if (!e.detail && enabled()) pulse = 0.15;
    };
    const stop = hold(button, enabled, () => {
      pressed = true;
      pulse = 0.08;
      return {
        end: () => {
          pressed = false;
        },
      };
    });
    return {
      read(dt) {
        const on = pressed || pulse > 0;
        pulse = max(0, pulse - dt);
        return Number(on);
      },
      release() {
        stop();
        pulse = 0;
      },
    };
  }
  const rise = press(up),
    sink = press(down);
  return {
    axis,
    lift: (dt) => rise.read(dt) - sink.read(dt),
    release() {
      slide();
      rise.release();
      sink.release();
    },
  };
}

const commands = new Set(["w", "a", "s", "d", " ", "shift", "arrowup", "arrowdown", "arrowleft", "arrowright", "home"]);
function reserved(e) {
  return (
    e.defaultPrevented ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.isComposing ||
    e.target.matches?.("input,textarea,select,[contenteditable]") ||
    document.querySelector("dialog[open]")
  );
}
function keyboard(enabled, reset) {
  const held = new Set(),
    pending = new Set();
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (!enabled() || !commands.has(k) || reserved(e)) return;
    if (k === " " && e.target.closest?.("button")) return;
    if (k !== "shift") e.preventDefault();
    if (e.repeat) return;
    if (k === "home") return reset();
    held.add(k);
    pending.add(k);
  });
  window.addEventListener("keyup", (e) => held.delete(e.key.toLowerCase()));
  return {
    key: (k) => Number(held.has(k) || pending.has(k)),
    flush: () => pending.clear(),
    release() {
      held.clear();
      pending.clear();
    },
  };
}

export function swim(ctx) {
  const p = ctx.pose,
    spawn = { ...p };
  const move = ocean(ctx);
  let visible = false,
    yaw = p.yaw,
    pitch = p.pitch,
    zoom = 1,
    vx = 0,
    vy = 0,
    vz = 0;
  const enabled = () => visible && !ctx.blocked;
  const keys = keyboard(enabled, reset),
    { key } = keys;
  const pad = fins(ctx, enabled);
  const drop = hold(ctx.surface, enabled, (e) => {
    ctx.surface.focus({ preventScroll: true });
    let x = e.clientX,
      y = e.clientY;
    const gain = (e.pointerType === "touch" ? 0.007 : 0.0045) / zoom;
    return {
      move(event) {
        yaw -= (event.clientX - x) * gain;
        pitch = clampPitch(pitch - (event.clientY - y) * gain);
        x = event.clientX;
        y = event.clientY;
      },
    };
  });
  function release() {
    keys.release();
    pad.release();
    drop();
    yaw = p.yaw;
    pitch = p.pitch;
    vx = vy = vz = 0;
  }
  function reset() {
    Object.assign(p, spawn);
    release();
  }
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  document.addEventListener("focusin", (e) => {
    if (visible && !ctx.root.contains(e.target)) release();
  });
  function look(dt) {
    zoom = damp(zoom, ctx.zoom, 14, dt);
    const wide = 62 + min(20, max(0, 1 - innerWidth / innerHeight) * 40);
    p.fov = (Math.atan(Math.tan((wide * Math.PI) / 360) / zoom) * 360) / Math.PI;
    yaw += ((key("arrowleft") - key("arrowright")) * 2.1 * dt) / zoom;
    pitch = clampPitch(pitch + ((key("arrowup") - key("arrowdown")) * 1.55 * dt) / zoom);
    p.yaw = damp(p.yaw, yaw, 22, dt);
    p.pitch = damp(p.pitch, pitch, 22, dt);
  }
  function tick(_t, dt) {
    if (!enabled()) return p;
    look(dt);
    const { x, z } = pad.axis;
    const side = x + key("d") - key("a");
    const fin = z + key("s") - key("w");
    const lift = pad.lift(dt) + key(" ") - key("shift");
    keys.flush();
    const depth = lift - fin * sin(p.pitch),
      back = fin * cos(p.pitch);
    const speed = 4.2 / (max(1, hypot(side, depth, back)) * Math.sqrt(zoom));
    vx = damp(vx, speed * (side * cos(p.yaw) + back * sin(p.yaw)), 8, dt);
    vz = damp(vz, speed * (back * cos(p.yaw) - side * sin(p.yaw)), 8, dt);
    vy = damp(vy, speed * depth, 8, dt);
    move(p, vx * dt, vy * dt, vz * dt);
    return p;
  }
  return {
    tick,
    release,
    reset,
    show(on) {
      visible = on;
      release();
    },
  };
}
