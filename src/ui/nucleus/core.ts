import { Gestures, type Cue } from "./core-gestures.ts";
import { light, mesh, shell, type Tint } from "./core-mesh.ts";
import { lunar } from "./lunar-core.ts";
import type { Status } from "./model.ts";

type Point = { x: number; y: number };
type Frame = Point & {
  radius: number;
  /** Unscaled seconds, independent of the orbit's hover clock. */
  dt: number;
  mood: Status;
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

  private target(f: Frame) {
    if (f.listening) return { x: 0, y: 0.86 };
    if (f.reduced) return { x: 0, y: 0 };
    const p = this.hold > 0 ? this.event : this.pointer;
    if (p && (this.hold > 0 || this.interest > 0)) {
      const x = p.x - f.x,
        y = p.y - f.y;
      const distance = Math.hypot(x, y, f.radius * 0.88);
      return { x: x / distance, y: y / distance };
    }
    if (f.mood === "needs") return { x: 0.64, y: -0.36 };
    return this.wander;
  }

  look(frame: Frame, dt: number) {
    this.observe(frame, dt);
    const p = this.target(frame);
    const speed = p === this.wander ? 10 : 22;
    this.x.step(p.x, speed, dt, frame.reduced);
    this.y.step(p.y, speed, dt, frame.reduced);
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

// Palette in sRGB. Travel through electric lilac and peach instead of the
// muddy grey directly between cyan and orange.
function mix(a: string, b: string, t: number) {
  let result = "#";
  for (const i of [1, 3, 5]) {
    const channel = lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), clamp(t));
    result += Math.round(channel).toString(16).padStart(2, "0");
  }
  return result;
}
function palette(heat: number, listen: number, alarm: number, thought: number, running: number): Tint {
  const color = (ice: string, lilac: string, coral: string, ember: string, mint: string, rose: string) => {
    const warm = heat < 0.72 ? mix(lilac, coral, (heat - 0.43) / 0.29) : mix(coral, ember, (heat - 0.72) / 0.28);
    const wire = heat < 0.43 ? mix(ice, lilac, heat / 0.43) : warm;
    return mix(mix(wire, rose, alarm), mint, listen * 0.86);
  };
  // Activity has a hue independent of heat. Thinking and tool use are
  // equally hot, but the iris of thought must open distinctly into amber.
  const dye = (wire: string, iris: string, jade: string) =>
    mix(mix(wire, iris, thought * (1 - listen)), jade, running * (1 - listen));
  return {
    light: dye(color("#b2fbff", "#e0e1ff", "#ffe2d9", "#ffedb2", "#d0fff5", "#ffd6ce"), "#e5f7ff", "#d7fff8"),
    rim: dye(color("#4ddcff", "#ae99ff", "#ff937a", "#ffac54", "#59ffd9", "#ff776b"), "#b29bff", "#56ebc8"),
    base: dye(color("#657aff", "#9466f7", "#ff5985", "#ff5561", "#3bafff", "#ff447e"), "#7c4eed", "#008fa3"),
  };
}

function face(ctx: Context, tint: Tint, open: number, tilt: number, smile: number, alpha: number, day: boolean) {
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
    // Compress first, then unfold sideways into two arches. Never sweep
    // through a diagonal slash in the middle of a blink.
    const h = ((11 * Math.max(0, open - 0.15)) / 0.85) * (1 + tilt * x * 0.065) * clamp(1 - 2 * smile);
    const arch = clamp(smile * 2 - 1);
    const w = 0.02 + arch * 8 + 4 * clamp(1 - open / 0.15);
    const width = lerp(3.5, 11, open) * (1 - 0.38 * smile);
    light(ctx, x, 0, 32, day ? "#ffffff" : tint.rim, alpha * (0.21 + 0.31 * open));
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x - w, h + arch * 2);
    ctx.quadraticCurveTo(x, -arch * 12, x + w, -h + arch * 2);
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
  private body = mesh();
  private gaze = new Attention();
  private eyes = new Eyelids();
  private heat = new Spring();
  private listen = new Spring();
  private wait = new Spring();
  private thought = new Spring();
  private running = new Spring();
  private alarm = new Spring();
  private beacon = new Spring();
  private detail = new Spring();
  private gestures = new Gestures();
  private yaw = 0.32;
  private fresh = true;

  react(cue: Cue) {
    if (this.gestures.react(cue) && (cue === "human" || cue === "focus")) this.eyes.blink();
  }
  private motion(f: Frame) {
    const still = !!f.reduced;
    const dt = still ? 0 : Math.min(0.06, Math.max(0, f.dt));

    const snap = this.fresh || still;
    this.fresh = false;
    this.gaze.look(f, dt);
    const heat = this.heat.step(clamp(f.heat), 3.3, dt, snap);
    const listen = this.listen.step(+f.listening, 9, dt, snap);
    const thought = this.thought.step(+(f.mood === "thinking"), 7, dt, snap);
    const running = this.running.step(+(f.mood === "running"), 7, dt, snap);
    const waiting = this.wait.step(+(f.mood === "waiting"), 5, dt, snap);
    const beacon = this.beacon.step(+(f.mood === "needs"), 7, dt, snap);
    const alarm = this.alarm.step(+(f.mood === "error"), 5, dt, snap);
    const detail = this.detail.step(clamp(0.45 + 0.49 * (f.context ?? 0.36) + heat * 0.35), 4, dt, snap);
    this.yaw += dt * (0.095 + heat * 0.36) * (1 - listen * 0.96) * (1 - 0.56 * waiting);
    const idle = (f.mood === "idle" || f.mood === "done") && !f.listening;
    const pose = this.gestures.step(dt, idle, still);
    return {
      heat,
      listen,
      waiting,
      beacon,
      alarm,
      detail,
      thought,
      running,
      pose,
      open: this.eyes.openness(dt, still),
    };
  }

  draw(ctx: Context, f: Frame) {
    if (f.radius <= 0) return;
    const { heat, listen, waiting, beacon, alarm, detail, thought, running, pose, open } = this.motion(f);
    const { t, tumble, fold, spark, smile } = pose;
    const concern = Math.max(alarm, pose.error);
    // The draft can stay focused throughout a reply. Keep the listening
    // posture, but let active work own the pigment (running heat is 0.68).
    const mint = Math.max(listen, pose.welcome) * (1 - 0.92 * clamp(heat / 0.68));
    const tint = palette(heat, mint, concern, thought, running);
    const x = this.gaze.x.value,
      y = this.gaze.y.value;
    const wave = 0.5 + 0.5 * Math.sin(t * 2.65);
    const r = f.radius / 100;
    const alpha = ctx.globalAlpha;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(r, r);
    ctx.translate(0, Math.sin(t * 1.44) * 1.9 + listen * 3 - pose.lift);
    if (f.lightMode) light(ctx, 4, 34, 136, "#346999", alpha * 0.54);
    light(ctx, 0, 0, 219, tint.base, alpha * (0.28 + spark * 0.14));
    light(ctx, 0, 0, 143, tint.rim, alpha * (0.28 + 0.08 * wave + heat * 0.06));
    if (beacon > 0.01) {
      light(ctx, 0, 0, 191, "#ffac55", alpha * beacon * (0.19 + 0.34 * wave));
      ring(ctx, 110 + wave * 7, "#ffd583", alpha * beacon * (0.3 + 0.44 * wave));
    }
    if (fold > 0) ring(ctx, 130 - 124 * fold, tint.light, alpha * Math.sqrt(fold), 0.31);
    ctx.save();
    const size = (1 + 0.013 * Math.sin(t * 2) + 0.04 * spark + 0.06 * pose.focus) * (1 - 0.97 * fold);
    ctx.scale(size * (1 - pose.stretch * 0.58), size * (1 + pose.stretch));
    ctx.rotate(0.21 + 0.055 * Math.sin(t * 0.47) + tumble * 0.45 + 0.08 * x + pose.sideways * 0.012);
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
    if (f.lightMode) lunar(ctx, tint, surface, heat);
    else shell(ctx, this.body, tint, surface, f.radius);
    ctx.restore();
    ctx.translate(x * 20 + pose.sideways, y * 15 - 2 + pose.nod);
    const tilt = -0.19 * concern + 0.048 * x + pose.tilt;
    const aperture = 1 + listen * 0.12 + beacon * 0.1 + spark * 0.07 - concern * 0.18 - fold * 0.46 - pose.squint;
    face(ctx, tint, open * Math.max(0, aperture), tilt, smile, alpha, f.lightMode);
    ctx.restore();
  }
}
