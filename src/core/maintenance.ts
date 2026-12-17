// Part of the request's exact, replayable host reading, not a delivery or transcript entry.
const marker = " | [maintenance] ";

export function visibleReading(text: string) {
  const at = text.indexOf(marker);
  return at < 0 || !text.startsWith("[host] inference ") ? text : text.slice(0, at);
}

type Sample = { tokens: number; window: number; now: number; revision: string | undefined };
type Cursor = {
  briefing: Omit<Sample, "window">;
  nudgedAt: number;
  window: number;
};

function groomingBand(tokens: number, window: number) {
  return Math.floor(tokens / 64_000) + [0.5, 0.75, 0.9].filter((fraction) => tokens >= window * fraction).length;
}

// Per host lifetime, across session release and reactivation. Neither a timer nor a wake source.
export function maintenanceReminders() {
  const agents = new Map<string, Cursor>();
  function reading(id: string, sample: Sample) {
    const { tokens, window, now, revision } = sample;
    const baseline = { tokens, now, revision };
    const cursor = agents.get(id) ?? { briefing: baseline, nudgedAt: 0, window };
    agents.set(id, cursor);
    const reminders = [];
    if (revision && revision !== cursor.briefing.revision) cursor.briefing = baseline;
    cursor.briefing.tokens = Math.min(cursor.briefing.tokens, tokens);
    if (tokens - cursor.briefing.tokens >= 16_000 || now - cursor.briefing.now >= 10 * 60_000) {
      reminders.push(
        `Check briefing.md (${revision ? "possibly stale" : "missing or unreadable"}); update only for meaningful changes.`,
      );
      cursor.briefing = baseline;
    }
    // A real trim re-arms the next crossing, not small edits around the threshold.
    if (tokens < cursor.nudgedAt * 0.75) cursor.nudgedAt = tokens;
    if (groomingBand(tokens, window) > groomingBand(cursor.nudgedAt, cursor.window)) {
      reminders.push(
        "Review context.json for pruning or checkpointing at a natural break; preserve commitments and evidence.",
      );
      cursor.nudgedAt = tokens;
    }
    cursor.window = window;
    return reminders.length ? marker + reminders.join(" ") : "";
  }
  return { reading, forget: (id: string) => agents.delete(id) };
}
