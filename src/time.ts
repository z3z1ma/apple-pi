// Advisory wall-clock targets: precise UTC instants, not timers or cancellation.
export function normalizeDeadline(value: string | null): string | null {
  if (value === null) return null;
  // Require a timezone and a real Gregorian date instead of Date.parse's permissive rollover.
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match)
    throw new Error(
      "Deadline must be an ISO 8601 date/time with timezone (e.g. 2026-12-08T21:30:00Z), or null to clear it.",
    );
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const h = Number(match[4]);
  const min = Number(match[5]);
  const sec = Number(match[6]);
  const year = new Date(0);
  year.setUTCFullYear(y, m - 1, d);
  if (
    year.getUTCFullYear() !== y ||
    year.getUTCMonth() !== m - 1 ||
    year.getUTCDate() !== d ||
    h > 23 ||
    min > 59 ||
    sec > 59 ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error("Invalid deadline date/time.");
  return new Date(value).toISOString();
}

export function deadlineText(deadline: string, now: number): string {
  const ms = Date.parse(deadline) - now;
  const seconds = Math.ceil(Math.abs(ms) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  const duration = [hours && `${hours}h`, minutes && `${minutes}m`, `${remainder}s`].filter(Boolean).join(" ");
  return `${deadline} (${duration} ${ms < 0 ? "overdue" : "remaining"})`;
}
