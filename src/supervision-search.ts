import type { DatabaseSync } from "node:sqlite";

// Match activityReader's send window and recipient exclusions, including pending deliveries.
const sent = `FROM messages m WHERE m.sender_id=q.supervisor AND m.kind='message'
  AND m.created_at>=q.started AND m.created_at<=coalesce(q.ended,'9999')`;
const recipients = `FROM deliveries d JOIN trajectories t ON t.id=d.trajectory_id
  WHERE d.message_id=m.id AND t.id NOT IN (SELECT trajectory_id FROM supervisors)`;

function inScope(scope: string) {
  switch (scope) {
    case "workspace":
      return "q.agent IS NULL AND q.publication IS NULL";
    case "agents":
      return "q.agent IS NOT NULL";
    case "steered":
      return `EXISTS (SELECT 1 ${sent} AND EXISTS (SELECT 1 ${recipients}))`;
    case "queued":
      return "q.status='queued'";
    case "active":
      return "q.status IN ('queued','running')";
    case "dismissed":
      return "q.dismissed_by IS NOT NULL";
    case "gaps":
      return "q.status IN ('failed','interrupted','finished') AND q.dismissed_by IS NULL";
    case "past":
      return "q.publication IS NOT NULL";
    default:
      return "1";
  }
}

function dayFormat(locale: string, zone: string) {
  const options: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
  try {
    return new Intl.DateTimeFormat(locale || undefined, { ...options, timeZone: zone || undefined });
  } catch {
    return new Intl.DateTimeFormat(undefined, options);
  }
}

// The caller consumes this predicate synchronously, before the next search on this connection.
export function searchPredicate(db: DatabaseSync, query: string, scope: string, locale: string, zone: string): string {
  const filter = inScope(scope);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return filter;
  const day = dayFormat(locale, zone);
  // SQLite's lower() is ASCII-only. Terms can span different fields or messages.
  db.function("review_matches", { directOnly: true }, (name, requested, task, trigger, status, body, steering) => {
    const date = new Date(String(requested));
    const text = [
      name,
      requested,
      Number.isFinite(+date) ? day.format(date) : "",
      task && `task:${task} #${task}`,
      trigger,
      status,
      body,
      steering,
    ]
      .join(" ")
      .toLowerCase();
    return Number(terms.every((term) => text.includes(term)));
  });
  // Concatenation with NULL skips messages with no eligible recipients, and includes a broadcast's body only once.
  return `${filter} AND review_matches(
    coalesce(q.agentName, 'Agent '||substr(q.agent,1,8), CASE WHEN q.publication IS NULL THEN 'Workspace' ELSE 'Past publication' END),
    q.requested,q.task,
    CASE q.trigger WHEN 'manual' THEN 'By request' WHEN 'settled' THEN 'Agent settled' WHEN 'periodic' THEN 'Activity check'
      WHEN 'output' THEN 'Workspace output' WHEN 'legacy' THEN 'Earlier record' END,
    CASE q.status WHEN 'queued' THEN 'Queued' WHEN 'running' THEN 'In progress' WHEN 'reported' THEN 'Report'
      WHEN 'finished' THEN 'No report' WHEN 'failed' THEN 'Failed' WHEN 'interrupted' THEN
        CASE WHEN q.dismissed_by IS NULL THEN 'Interrupted' ELSE 'Dismissed' END END,
    q.body,(SELECT group_concat(m.body||' '||(SELECT group_concat(t.name,' ') ${recipients}),' ') ${sent}))`;
}
