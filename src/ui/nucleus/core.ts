import { activity, type Accent } from "./activity.ts";
import { relief } from "./planet.ts";
import type { Crystal } from "./crystal.ts";
import { Gestures, type Cue } from "./core-gestures.ts";
import { light, mesh, shell, type Pose, type Tint } from "./core-mesh.ts";
import { lunar } from "./lunar-core.ts";
import type { Status } from "./model.ts";

type Point = { x: number; y: number };
type Frame = Point & {
  crystal: Crystal;
  radius: number;
  /** Unscaled seconds, independent of the orbit's hover clock. */
  dt: number;
  mood: Status;
  accent?: Accent | undefined;
  heat: number;
  context?: number;
  listening: boolean;
  pointer?: Point | null;
  glance?: Point | null;
  reduced?: boolean;
  lightMode: boolean;
};
export { releaseDelay } from "./core-gestures.ts";
type Context = CanvasRenderingContext2D;
const clamp = (x: number) => Math.max(0, Math.min(x, 1));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const range = (a: number, b: number) => lerp(a, b, Math.random());
const tau = 2 * Math.PI;

// Exact critically damped response, including the velocity at the previous
// target. No frame-rate dependence or overshoot when a glance is interrupted.
class Spring {
  value = 0;
  private velocity = 0;
  step(target: number, speed: number, dt: number, snap = false) {
    const delta = this.value - target;
    const slope = this.velocity + speed * delta;
    const decay = snap ? 0 : Math.exp(-speed * dt);
    this.value = target + (delta + slope * dt) * decay;
    this.velocity = (this.velocity - speed * slope * dt) * decay;
    return this.value;
  }
}

class Attention {
  x = new Spring();
  y = new Spring();
  private pointer: Point | null = null;
  private interest = 0;
  private event: Point | null = null;
  private hold = 0;
  private wander = { x: 0, y: 0 };
  private next = range(1.7, 3.4);

  private observe(frame: Frame, dt: number) {
    this.interest -= dt;
    this.hold -= dt;
    const p = frame.pointer;
    if (!p) this.pointer = null;
    else if (!this.pointer || Math.hypot(p.x - this.pointer.x, p.y - this.pointer.y) > 2) {
      this.pointer = { x: p.x, y: p.y };
      this.interest = 1.9;
    }
    if (frame.glance && this.hold < 0.38) {
      this.event = { x: frame.glance.x, y: frame.glance.y };
      this.hold = 0.72;
    }
    this.next -= dt;
    if (this.next <= 0) {
      this.wander = Math.random() < 0.45 ? { x: 0, y: 0 } : { x: range(-0.69, 0.69), y: range(-0.55, 0.4) };
      this.next = range(1.1, 4.3);
    }
  }

  private rest(f: Frame, t: number) {
    switch (f.mood) {
      case "thinking":
        return { x: 0.38 + 0.19 * Math.sin(t * 1.1), y: -0.66 };
      case "running":
        return { x: 0.45, y: 0 };
      case "tool":
        return { x: 0.34, y: 0.61 };
      case "needs":
        return { x: 0, y: -0.16 };
      case "waiting":
        return { x: -0.28, y: 0.12 };
      case "error":
        return { x: -0.15, y: 0.46 };
      case "cancelled":
        return { x: 0, y: 0.38 };
      case "idle":
        return f.reduced ? { x: 0, y: 0 } : this.wander;
      default:
        return { x: 0, y: 0 };
    }
  }
  private target(f: Frame, t: number) {
    if (f.mood === "held") return { x: 0, y: 0 };
    if (f.listening) return { x: 0, y: 0.86 };
    if (f.reduced) return this.rest(f, 0);
    const p = this.hold > 0 ? this.event : this.pointer;
    if (p && (this.hold > 0 || this.interest > 0)) {
      const x = p.x - f.x,
        y = p.y - f.y;
      const distance = Math.hypot(x, y, f.radius * 0.88);
      return { x: x / distance, y: y / distance };
    }
    return this.rest(f, t);
  }

  get engaged() {
    return !!this.pointer && this.interest > 0;
  }

  look(frame: Frame, dt: number, t: number, snap: boolean) {
    this.observe(frame, dt);
    const p = this.target(frame, t);
    const speed = p === this.wander ? 10 : 22;
    this.x.step(p.x, speed, dt, snap);
    this.y.step(p.y, speed, dt, snap);
  }
}

class Eyelids {
  private next = range(2.4, 5.3);
  private second = false;
  private lid = new Spring();
  blink() {
    this.next = 0;
  }
  openness(dt: number, still: boolean) {
    if (still) {
      this.next = Math.max(this.next, 1);
      this.lid.step(0, 35, 0, true);
      return 1;
    }
    this.next -= dt;
    if (this.next < -0.22) {
      this.second = !this.second && Math.random() < 0.15;
      this.next = this.second ? 0.095 : range(2.8, 7);
    }
    const shut = this.next <= 0 && this.next > -0.092;
    return 1 - this.lid.step(shut ? 1 : 0, shut ? 80 : 35, dt);
  }
}

type Look = { open: number; tilt: number; smile: number; worry: number; intent: number; ask: number };
function face(ctx: Context, tint: Tint, look: Look, alpha: number, day: boolean) {
  const { tilt, smile, worry, intent, ask } = look;
  ctx.rotate(tilt);
  ctx.save();
  ctx.scale(1, 0.82);
  // A feathered well lets the face float in the lattice without a visible
  // circular cut-out or wires crossing the eyes as the shell turns.
  const well = ctx.createRadialGradient(0, 0, 19, 0, 0, 63);
  well.addColorStop(0, day ? "#f4fcffad" : "#06111afa");
  well.addColorStop(0.42, day ? "#edfaff7a" : "#06111ae8");
  well.addColorStop(1, day ? "#edfaff00" : "#06111a00");
  ctx.globalAlpha = alpha;
  ctx.fillStyle = well;
  ctx.fillRect(-64, -64, 128, 128);
  ctx.restore();
  for (const x of [-19, 19]) {
    const side = x / 19;
    const open = look.open * (1 + side * 0.16 * ask);
    // Compress first, then unfold sideways into two arches. Never sweep
    // through a diagonal slash in the middle of a blink.
    const h = ((11 * Math.max(0, open - 0.15)) / 0.85) * (1 + tilt * x * 0.065) * clamp(1 - 2 * smile);
    const arch = clamp(smile * 2 - 1);
    const w = 0.02 + arch * 8 + 6 * clamp(1 - open / 0.15) * (1 - arch);
    const width = lerp(4.5, 11, open) * (1 - 0.38 * smile);
    light(ctx, x, 0, 32, day ? "#ffffff" : tint.rim, alpha * (0.21 + 0.31 * open));
    ctx.lineCap = "round";
    ctx.beginPath();
    // Let the tops tip in toward one another when concerned, out when focused.
    const slant = side * h * (0.39 * worry - 0.22 * intent);
    ctx.moveTo(x - w + slant, h + arch * 2);
    ctx.quadraticCurveTo(x, -arch * 12, x + w - slant, -h + arch * 2);
    ctx.strokeStyle = day ? "#ffffff" : tint.rim;
    ctx.globalAlpha = alpha * 0.22;
    ctx.lineWidth = width + 6;
    ctx.stroke();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = day ? "#0a2949" : tint.light;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.strokeStyle = day ? "#123c62" : "#ffffff";
    ctx.lineWidth = width * 0.74;
    ctx.stroke();
  }
}

function ring(ctx: Context, r: number, color: string, alpha: number, aspect = 1) {
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * aspect, -0.25, 0, tau);
  ctx.stroke();
}

export class NucleusCore {
  private terrain?: ReturnType<typeof relief>;
  private body?: ReturnType<typeof mesh>;
  private gaze = new Attention();
  private eyes = new Eyelids();
  private heat = new Spring();
  private listen = new Spring();
  private wait = new Spring();
  private thought = new Spring();
  private running = new Spring();
  private tool = new Spring();
  private alarm = new Spring();
  private beacon = new Spring();
  private detail = new Spring();
  private gestures = new Gestures();
  private yaw = 0.32;
  private content = new Spring();
  private held = new Spring();
  private stopped = new Spring();
  private previous?: Status;
  private seed?: string;
  private age = 0;
  private clock = 0;

  // A state change is a single gesture, not one per tool delta. Don't replay
  // the celebration when opening an already-finished conversation.
  private enter(f: Frame, dt: number, snap: boolean) {
    if (snap) this.age = 1;
    else if (this.previous !== f.mood) {
      this.age = 0;
      if (f.mood === "done") this.react("success");
    }
    this.previous = f.mood;
    this.seed = f.crystal.seed;
    this.age += dt;
    const a = clamp(this.age / 0.47);
    return a * a * (3 - 2 * a);
  }

  react(cue: Cue) {
    if (this.gestures.react(cue) && (cue === "human" || cue === "focus")) this.eyes.blink();
  }
  private motion(f: Frame) {
    const still = !!f.reduced;
    const dt = still ? 0 : Math.min(0.06, Math.max(0, f.dt));

    const snap = this.seed !== f.crystal.seed || still;
    const entrance = this.enter(f, dt, snap);
    const held = this.held.step(+(f.mood === "held"), 10, dt, snap);
    this.gaze.look(f, dt, this.clock, snap);
    const resting = f.mood === "done" && !f.listening && (still || !this.gaze.engaged);
    const content = this.content.step(+resting, 10, dt, snap);
    const heat = this.heat.step(clamp(f.heat), 3.3, dt, snap);
    const listen = this.listen.step(+f.listening * (1 - held), 9, dt, snap);
    const thought = this.thought.step(+(f.mood === "thinking"), 7, dt, snap);
    const running = this.running.step(+(f.mood === "running"), 7, dt, snap);
    const tool = this.tool.step(+(f.mood === "tool"), 8, dt, snap);
    const waiting = this.wait.step(+(f.mood === "waiting"), 5, dt, snap);
    const beacon = this.beacon.step(+(f.mood === "needs"), 7, dt, snap);
    const alarm = this.alarm.step(+(f.mood === "error"), 5, dt, snap);
    const detail = this.detail.step(clamp(0.45 + 0.49 * (f.context ?? 0.36) + heat * 0.35), 4, dt, snap);
    const stopped = this.stopped.step(+(f.mood === "cancelled"), 8, dt, snap);
    const pace = clamp(1 - held - 0.8 * stopped - 0.64 * waiting - 0.69 * alarm - 0.7 * beacon) * (1 - 0.9 * listen);
    const elapsed = dt * pace;
    this.clock += elapsed;
    this.yaw += elapsed * (0.059 + heat * 0.22);
    const idle = f.mood === "idle" && !f.listening;
    const pose = this.gestures.step(dt, idle, still || f.mood === "held");
    return {
      held,
      content,
      stopped,
      entrance,
      heat,
      listen,
      waiting,
      beacon,
      alarm,
      detail,
      thought,
      running,
      tool,
      pose,
      open: this.eyes.openness(dt, still || resting),
    };
  }

  private geometry(identity: Crystal) {
    if (this.body?.seed !== identity.seed) this.body = mesh(identity);
    return this.body;
  }

  private paintSurface(ctx: Context, f: Frame, tint: Tint, surface: Pose) {
    const { alpha } = surface;
    if (f.lightMode) {
      if (this.terrain?.seed !== f.crystal.seed) this.terrain = relief(f.crystal.seed, 448);
      lunar(ctx, tint, surface, this.terrain.tile, f.crystal.phase);
      if (f.accent) activity(ctx, f.accent, 100, alpha);
    } else {
      const body = this.geometry(f.crystal);
      shell(ctx, body, tint, surface, f.radius);
      if (f.accent) activity(ctx, f.accent, 100, alpha, body.wires);
    }
  }

  draw(ctx: Context, f: Frame) {
    if (f.radius <= 0) return;
    const {
      held,
      content,
      stopped,
      entrance,
      heat,
      listen,
      waiting,
      beacon,
      alarm,
      detail,
      thought,
      running,
      tool,
      pose,
      open,
    } = this.motion(f);
    const { tumble, fold, spark } = pose;
    const smile = Math.max(pose.smile, 0.92 * content) * (1 - held) * (1 - alarm);
    const t = this.clock;
    // A brief, precise downward stroke with a long rest between presses.
    const tap = Math.max(0, Math.sin(2.8 * t)) ** 8 * tool;
    const ask = beacon * (1 - entrance);
    const stride = running * Math.sin(2.4 * t);
    const concern = Math.max(alarm, pose.error);
    const tint = f.lightMode ? f.crystal.day : f.crystal.night;
    const x = this.gaze.x.value,
      y = this.gaze.y.value;
    const wave = 0.5 + 0.5 * Math.sin(t * 2.65);
    const r = f.radius / 100;
    const alpha = ctx.globalAlpha;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(r, r);
    ctx.translate(
      0,
      Math.sin(t * 1.44) * 1.55 + listen * 3 - pose.lift + 5 * held + 3 * waiting - 4 * thought - 7 * ask + 2 * tap,
    );
    if (f.lightMode) light(ctx, 4, 34, 136, tint.base, alpha * 0.54);
    light(ctx, 0, 0, 219, tint.base, alpha * (0.28 + spark * 0.14 + running * 0.12));
    light(ctx, 0, 0, 143, tint.rim, alpha * (0.28 + 0.08 * wave + heat * 0.06 + 0.1 * Math.max(listen, pose.welcome)));
    if (concern > 0.01) light(ctx, 0, 56, 108, "#ff738d", alpha * concern * 0.48);
    if (beacon > 0.01) light(ctx, 52, -54, 108, "#ffac55", alpha * beacon * 0.42);
    if (fold > 0) ring(ctx, 130 - 124 * fold, tint.light, alpha * Math.sqrt(fold), 0.31);
    ctx.save();
    const size = (1 + 0.013 * Math.sin(t * 2) + 0.04 * spark + 0.06 * pose.focus) * (1 - 0.97 * fold);
    const stretch = f.lightMode ? 0 : pose.stretch;
    ctx.scale(size * (1 - stretch * 0.58), size * (1 + stretch));
    ctx.rotate(
      0.21 +
        0.055 * Math.sin(t * 0.47) +
        0.12 * running -
        0.13 * thought +
        0.035 * stride +
        0.045 * tap +
        tumble * 0.45 +
        0.08 * x +
        pose.sideways * 0.012,
    );
    const surface = {
      time: t,
      thought,
      yaw: this.yaw + 0.125 * x + tumble * 0.54,
      pitch: 0.27 + 0.32 * Math.sin(t * 0.31) + 0.16 * y + tumble * 0.74,
      detail: clamp(detail + smile * 0.49),
      waiting,
      sweep: 142 - 284 * ((t * 0.29) % 1),
      spark,
      alpha,
    };
    this.paintSurface(ctx, f, tint, surface);
    ctx.restore();
    ctx.translate(x * 20 + pose.sideways + stride * 2, y * 15 - 2 + pose.nod + tap * 3 - 3 * beacon);
    const tilt =
      -0.12 * concern + 0.048 * x + pose.tilt - 0.16 * thought + 0.17 * beacon + 0.09 * tool - 0.08 * waiting;
    const aperture =
      1 +
      listen * 0.12 +
      beacon * 0.13 +
      spark * 0.07 -
      concern * 0.24 -
      fold * 0.46 -
      pose.squint -
      0.46 * waiting -
      0.3 * stopped -
      0.22 * tool -
      0.13 * tap -
      0.09 * running;
    face(
      ctx,
      tint,
      {
        open: open * Math.max(0, aperture) * (1 - held),
        tilt,
        smile,
        worry: concern,
        intent: tool + 0.58 * running,
        ask: beacon,
      },
      alpha,
      f.lightMode,
    );
    ctx.restore();
  }
}
