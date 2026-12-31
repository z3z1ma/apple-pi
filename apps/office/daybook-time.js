// A day key is a calendar label, not a timestamp. Use UTC fields only as a
// civil calendar calculator: e.g. Monday + 7 days, even across a clock change.
const pad = (n) => String(n).padStart(2, "0");
const keyOf = (date) => date.toISOString().split("T")[0];
const civil = (key) => new Date(`${key}T00:00Z`);

export function dayKey(ms = Date.now()) {
  const date = new Date(ms);
  const year = date.getFullYear();
  return `${String(year).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(key, n) {
  const date = civil(key);
  date.setUTCDate(date.getUTCDate() + n);
  return keyOf(date);
}

export function weekStart(key) {
  return addDays(key, -((civil(key).getUTCDay() + 6) % 7));
}

export function monthStart(key) {
  return `${key.slice(0, -2)}01`;
}

export function addMonths(key, n) {
  const date = civil(key);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + n + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return keyOf(date);
}

// Parse the requested wall clock directly (not midnight + elapsed minutes).
// Date moves a nonexistent time through the gap, and picks the earlier instant
// of a repeated time. A block already has exact instants, including the fold.
export function atMinute(key, minute) {
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440) return NaN;
  const date = civil(key);
  if (Number.isNaN(date.getTime()) || keyOf(date) !== key) return NaN;
  return Date.parse(`${key}T${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`);
}

export function dayStart(key) {
  return atMinute(key, 0);
}

export function minuteOf(ms) {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
}

// All real instants for a wall minute. Probe across a possible rollback,
// then verify the candidate: a changed offset need not repeat this minute
// and the repeated interval can be shorter or longer than an hour.
export function minuteOptions(key, minute) {
  const first = atMinute(key, minute);
  const matches = (ms) => dayKey(ms) === key && minuteOf(ms) === minute;
  if (!Number.isFinite(first) || !matches(first)) return [];
  const shift = new Date(first + 86400000).getTimezoneOffset() - new Date(first).getTimezoneOffset();
  const second = first + shift * 60000;
  return shift > 0 && matches(second) ? [first, second] : [first];
}

export function formatTime(ms) {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function timeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
