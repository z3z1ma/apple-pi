import * as T from "./graphics.js";
import { paint } from "./ops-model.js";

// Each drum has two stationary half-cards and one leaf that falls across
// the hinge. A strip of type serves all of them, even while a count changes.
const type = " 0123456789—k+";
function cards(c) {
  c.font = "bold 148px monospace";
  c.textAlign = "center";
  c.textBaseline = "middle";
  const surface = c.createLinearGradient(0, 0, 0, 180);
  surface.addColorStop(0, "#485561");
  surface.addColorStop(0.49, "#303a42");
  surface.addColorStop(0.5, "#242e35");
  surface.addColorStop(1, "#39444c");
  for (const ch of type) {
    c.fillStyle = "#080e12";
    c.fillRect(0, 0, 128, 180);
    c.fillStyle = surface;
    c.beginPath();
    c.roundRect(2, 2, 124, 176, 9);
    c.fill();
    c.fillStyle = "#f8f3e6";
    c.fillText(ch, 64, 99, 98);
    c.fillStyle = "#0a1014";
    c.fillRect(0, 88, 128, 4);
    c.translate(128, 0);
  }
}
function drums(parent, n) {
  const geo = new T.BufferGeometry();
  const capacity = n * 3 * 4;
  const pos = new T.BufferAttribute(new Float32Array(capacity * 3), 3);
  const uv = new T.BufferAttribute(new Float32Array(capacity * 2), 2);
  geo.setAttribute("position", pos);
  geo.setAttribute("uv", uv);
  const triangles = [];
  for (let i = 0; i < capacity; i += 4) triangles.push(i, i + 2, i + 1, i + 2, i + 3, i + 1);
  geo.setIndex(triangles);
  parent.add(new T.Mesh(geo, paint(type.length * 128, 180, cards)));
  let i = 0;
  function half(x, y, ch, rise, depth = 0) {
    const u = type.indexOf(ch) / type.length;
    const v = rise > 0 ? 1 : 0;
    // Reverse winding as the card passes horizontal; its back carries
    // the lower half of the incoming figure, never a mirrored digit.
    const a = rise > 0 ? i : i + 2;
    const b = rise > 0 ? i + 2 : i;
    for (let j = 0; j < 2; j++) {
      const side = x + (j - 0.5) * 0.128;
      pos.setXYZ(a + j, side, y + rise, depth);
      pos.setXYZ(b + j, side, y, depth ? 0.001 : 0);
      uv.setXY(a + j, u + j / type.length, v);
      uv.setXY(b + j, u + j / type.length, 0.5);
    }
    i += 4;
  }
  function digit(x, y, previous, next, t) {
    half(x, y, next, 0.09);
    half(x, y, t === 1 ? next : previous, -0.09);
    if (t === 1 || previous === next) return;
    const angle = t * Math.PI;
    half(x, y, t < 0.5 ? previous : next, 0.09 * Math.cos(angle), 0.002 + 0.09 * Math.sin(angle));
  }
  function finish() {
    geo.setDrawRange(0, (i * 3) / 2);
    pos.needsUpdate = uv.needsUpdate = true;
    i = 0;
  }
  return { digit, finish };
}
function counts(people, states) {
  const totals = new Map(states.map((s) => [s, 0]));
  for (const { subtitle } of people) {
    if (totals.has(subtitle)) totals.set(subtitle, totals.get(subtitle) + 1);
  }
  return Array.from(totals.values(), (n) => (n > 9999 ? "10k+" : String(n).padStart(4))).join("");
}
function snapshot(data) {
  return data?.errors?.people ? null : data?.people;
}
export function splitFlaps(parent, states, rowY) {
  const blank = "   —".repeat(states.length);
  const { digit, finish } = drums(parent, blank.length);
  let before = blank,
    after = blank,
    roster,
    started = 0,
    moving = true;
  return ({ data, time, reduced }) => {
    const people = snapshot(data);
    if (people !== roster) {
      roster = people;
      const next = people?.length ? counts(people, states) : blank;
      if (next !== after) {
        before = after;
        after = next;
        started = time;
        moving = true;
      }
    }
    if (!moving) return;
    const t = reduced || after === blank ? 1 : Math.min(1, (time - started) / 0.38);
    for (let i = 0; i < after.length; i++) digit(0.057 + (i % 4) * 0.139, rowY(i >> 2), before[i], after[i], t);
    finish();
    moving = t < 1;
  };
}
