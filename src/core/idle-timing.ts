// Shared timing policy for scheduling and for informational browser estimates.
export const QUIESCENCE_DELAY_MS = 10 * 60_000;
export const QUIESCENCE_COOLDOWN_MS = 30 * 60_000;

const timestamp = (value: string | null) => (value === null ? -Infinity : Date.parse(value));

export function idleWakeDue(since: string | null, lastWake: string | null, intervalMs: number) {
  if (since === null && lastWake === null) return Infinity;
  return Math.max(timestamp(since), timestamp(lastWake)) + intervalMs;
}

export function quiescenceWakeDue(since: string | null, lastWake: string | null) {
  if (since === null) return Infinity;
  return Math.max(timestamp(since) + QUIESCENCE_DELAY_MS, timestamp(lastWake) + QUIESCENCE_COOLDOWN_MS);
}
