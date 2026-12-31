import { addDays, dayKey, dayStart, formatTime, minuteOf, minuteOptions } from "./daybook-time.js";

// The same wall minute lines up across columns, even on a clock change.
export const scale = 1.2;
export const height = 1440 * scale;
export const clamp = (x, low, high) => Math.max(low, Math.min(x, high));
export function column(key) {
  const start = dayStart(key),
    end = dayStart(addDays(key, 1));
  return { key, start, end };
}

export function clock(ms) {
  const label = formatTime(ms),
    options = minuteOptions(dayKey(ms), minuteOf(ms));
  if (options.length < 2) return label;
  return `${label} (${ms < options[1] ? "first" : "second"})`;
}

export function range({ start, end }) {
  const prefix = dayKey(start) === dayKey(end) ? "" : `${dayKey(end).slice(5)} `;
  return `${clock(start)}–${prefix}${clock(end)}`;
}

export function segment(block, day) {
  if (block.end <= day.start || block.start >= day.end || day.start === day.end) return null;
  const before = block.start < day.start,
    after = block.end > day.end;
  const first = minuteOf(Math.max(block.start, day.start));
  const last = block.end >= day.end ? 1440 : minuteOf(block.end);
  const top = Math.min(first * scale, height - 18);
  // Keep even a one-minute plan operable. Collision packing uses this drawn
  // footprint, not a claim that the underlying plans conflict.
  return { block, before, after, top, bottom: Math.min(height, Math.max(top + 18, last * scale)) };
}

export function pack(blocks, day) {
  const pieces = blocks
    .map((b) => segment(b, day))
    .filter(Boolean)
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  let group,
    edge = -1;
  for (const p of pieces) {
    if (p.top >= edge) group = [];
    const hole = group.findIndex((end) => end <= p.top);
    p.index = hole === -1 ? group.length : hole;
    group[p.index] = p.bottom;
    p.group = group;
    edge = Math.max(edge, p.bottom);
  }
  return pieces;
}

export function clusters(events) {
  const groups = [];
  for (const event of events.toSorted((a, b) => minuteOf(a.at) - minuteOf(b.at) || a.at - b.at)) {
    const top = clamp(minuteOf(event.at) * scale - 10, 0, height - 20);
    const last = groups.at(-1);
    if (!last || top >= last.top + 21) groups.push({ top, events: [event] });
    else last.events.push(event);
  }
  return groups;
}

function shift(ms, days, minutes) {
  if (!days && !minutes) return ms;
  const sum = minuteOf(ms) + minutes;
  const key = addDays(dayKey(ms), days + Math.floor(sum / 1440));
  const options = minuteOptions(key, ((sum % 1440) + 1440) % 1440);
  const offset = new Date(ms).getTimezoneOffset();
  return options.find((t) => new Date(t).getTimezoneOffset() === offset) ?? options[0];
}

export function change(block, edge, days, minutes) {
  const { start, end } = block;
  if (edge === "end") return { start, end: shift(end, days, minutes) };
  const next = shift(start, days, minutes);
  return { start: next, end: edge === "start" ? end : next + (end - start) };
}

export function validate({ start, end }) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "That local time doesn’t exist. Choose another time.";
  if (end - start < 60000) return "The end must be after the start.";
  return "";
}

export function create(key, minute, length = 60) {
  const start = minuteOptions(key, minute)[0];
  return { start, end: start + length * 60000 };
}
