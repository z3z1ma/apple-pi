import type { Body, Field, Point } from "./orbital.ts";

type Axis = { offset: number; velocity: number };
// Analytic damped oscillator in a moving satellite's local frame.
function spring(axis: Axis, dt: number) {
  const decay = Math.exp(-5 * dt),
    c = Math.cos(8 * dt),
    s = Math.sin(8 * dt);
  const { offset, velocity } = axis;
  axis.offset = decay * (offset * c + ((velocity + 5 * offset) * s) / 8);
  axis.velocity = decay * (velocity * c - ((89 * offset + 5 * velocity) * s) / 8);
}
function fit(axis: Axis, home: number, limit: number, margin: number) {
  const raw = home + axis.offset;
  const pos = Math.max(margin, Math.min(limit - margin, raw));
  if (pos !== raw) {
    axis.offset = pos - home;
    if ((raw - pos) * axis.velocity > 0) axis.velocity *= -0.42;
  }
  return pos;
}
export class Sling {
  private id = "";
  private point: Point | null = null;
  private last = 0;
  private x = { offset: 0, velocity: 0 };
  private y = { offset: 0, velocity: 0 };
  private grab = { x: 0, y: 0 };
  get held() {
    return !!this.point;
  }
  begin(b: Body, p: Point, now: number) {
    if (this.id !== b.agent.id) this.x.offset = this.y.offset = 0;
    this.id = b.agent.id;
    this.point = p;
    this.grab = { x: b.x - p.x, y: b.y - p.y };
    this.last = now;
    this.x.velocity = this.y.velocity = 0;
  }
  move(p: Point, now: number) {
    if (!this.point) return;
    const ms = Math.max(5, now - this.last);
    const velocity = (delta: number, v: number) => v + ((1000 * delta) / ms - v) * (1 - Math.exp(-ms / 28));
    // A quick flick can begin and end between two animation frames.
    this.x.offset += p.x - this.point.x;
    this.y.offset += p.y - this.point.y;
    this.x.velocity = velocity(p.x - this.point.x, this.x.velocity);
    this.y.velocity = velocity(p.y - this.point.y, this.y.velocity);
    this.last = now;
    this.point = p;
  }
  release(now: number, cancel = false) {
    const speed = Math.hypot(this.x.velocity, this.y.velocity);
    const gain = cancel ? 0 : Math.exp(-Math.max(0, now - this.last) / 50) * Math.min(1, 2100 / (speed || 1));
    this.x.velocity *= gain;
    this.y.velocity *= gain;
    this.point = null;
  }
  apply(crew: Body[], f: Field, dt: number, still: boolean) {
    if (!this.id) return;
    const b = crew.find((agent) => agent.agent.id === this.id);
    if (!b || (still && !this.point)) {
      this.id = "";
      this.point = null;
      return;
    }
    if (this.point) {
      this.x.offset = this.point.x + this.grab.x - b.x;
      this.y.offset = this.point.y + this.grab.y - b.y;
    } else {
      spring(this.x, dt);
      spring(this.y, dt);
      if (Math.hypot(this.x.offset, this.y.offset, this.x.velocity, this.y.velocity) < 0.15) {
        this.id = "";
        return;
      }
    }
    b.x = fit(this.x, b.x, 2 * f.x, b.radius);
    b.y = fit(this.y, b.y, 2 * f.y, b.radius);
    b.z = 2;
  }
}
