// Part of the request's exact, replayable host reading, not a delivery or transcript entry.
const marker = " | [maintenance] ";

export function visibleReading(text: string) {
  const at = text.indexOf(marker);
  return at < 0 || !text.startsWith("[host] inference ") ? text : text.slice(0, at);
}

// SDK estimates are taken at the same point on every dispatch, just before
// this reading. Subtract *raw* estimates, never a previous projection.
export type ContextEstimate = {
  tokens: number;
  raw: number;
  baseline: { id: number; raw: number; prompt: number } | undefined;
};

export function estimateContext(raw: number, baseline: ContextEstimate["baseline"]): ContextEstimate {
  if (baseline) {
    const tokens = baseline.prompt + (raw - baseline.raw);
    if (Number.isSafeInteger(tokens) && tokens > 0) return { tokens, raw, baseline };
  }
  return { tokens: raw, raw, baseline: undefined };
}

export function contextReading({ tokens, baseline }: ContextEstimate, window: number) {
  const source = baseline ? `last provider input ${baseline.prompt} incl cache` : "uncalibrated";
  const remaining = window - tokens;
  const room = remaining < 0 ? `${-remaining} over` : `${remaining} remaining`;
  return `context about ${tokens} of ${window} tokens (~${room}; ${source})`;
}

type Sample = { tokens: number; window: number };
type Cursor = { nudgedAt: number; window: number };

function groomingBand(tokens: number, window: number) {
  return (
    Math.floor(tokens / 64_000) +
    [0.5, 0.75, 0.9, 0.95, 0.98, 0.99].filter((fraction) => tokens >= window * fraction).length
  );
}

// Per host lifetime, across session release and reactivation. Neither a timer nor a wake source.
export function maintenanceReminders() {
  const agents = new Map<string, Cursor>();
  function reading(id: string, { tokens, window }: Sample) {
    const previous = agents.get(id);
    const cursor = previous?.window === window ? previous : { nudgedAt: 0, window };
    // A real trim re-arms the next crossing, not small edits around the threshold.
    if (tokens < cursor.nudgedAt * 0.75) cursor.nudgedAt = tokens;
    const crossed = groomingBand(tokens, window) > groomingBand(cursor.nudgedAt, cursor.window);
    if (crossed) cursor.nudgedAt = tokens;
    agents.set(id, cursor);
    if (!crossed) return "";
    return (
      marker +
      (tokens >= window * 0.9
        ? "Context nearly full. Make room before large results or long work; checkpoint with reset:false frees no space. History remains available via introspect."
        : "Review context.json for pruning or checkpointing at a natural break; preserve commitments and evidence.")
    );
  }
  return { reading, forget: (id: string) => agents.delete(id) };
}
