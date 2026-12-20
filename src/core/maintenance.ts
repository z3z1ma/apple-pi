// Part of the request's exact, replayable host reading, not a delivery or transcript entry.
const marker = " | [maintenance] ";

export function visibleReading(text: string) {
  const at = text.indexOf(marker);
  return at < 0 || !text.startsWith("[host] inference ") ? text : text.slice(0, at);
}

type Sample = { tokens: number; window: number };
type Cursor = { nudgedAt: number; window: number };

function groomingBand(tokens: number, window: number) {
  return Math.floor(tokens / 64_000) + [0.5, 0.75, 0.9].filter((fraction) => tokens >= window * fraction).length;
}

// Per host lifetime, across session release and reactivation. Neither a timer nor a wake source.
export function maintenanceReminders() {
  const agents = new Map<string, Cursor>();
  function reading(id: string, { tokens, window }: Sample) {
    const cursor = agents.get(id) ?? { nudgedAt: 0, window };
    // A real trim re-arms the next crossing, not small edits around the threshold.
    if (tokens < cursor.nudgedAt * 0.75) cursor.nudgedAt = tokens;
    const crossed = groomingBand(tokens, window) > groomingBand(cursor.nudgedAt, cursor.window);
    if (crossed) cursor.nudgedAt = tokens;
    cursor.window = window;
    agents.set(id, cursor);
    return crossed
      ? marker +
          "Review context.json for pruning or checkpointing at a natural break; preserve commitments and evidence."
      : "";
  }
  return { reading, forget: (id: string) => agents.delete(id) };
}
