// Shared by recording, historical replay and the instrument’s local preview.
export function boundsValid({ min, max }) {
  return [min, max].every((n) => n === null || Number.isFinite(n)) && (min === null || max === null || min <= max);
}
export function classify(n, { min, max }) {
  if (min === null && max === null) return "unknown";
  if (min !== null && n < min) return "low";
  if (max !== null && n > max) return "high";
  return "within";
}
