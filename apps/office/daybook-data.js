import { addDays, dayKey, dayStart } from "./daybook-time.js";
import { supportsThread } from "./threads-data.js";

// Instants, not durations. Only short labels cross the frame: no answers,
// transcripts, command text, mail, observation bodies or return messages.
const between = (stamp) => `${stamp}>=?1 AND ${stamp}<?2`;
const columns = "stamp,id,ref,title,action,actor,byName,taskId";

// Find the head *before* applying the date filter: moving or clearing a
// deadline must remove its old mark. An advisory date is not a task result.
const deadlines = `SELECT d.deadline,'due:'||d.id,'task:'||t.id,substr(t.title,1,161),'Due',d.changed_by,NULL,t.id
  FROM deadline_events d JOIN tasks t ON t.id=d.task_id
  WHERE ${between("d.deadline")} AND t.status!='closed'
    AND d.id=(SELECT max(id) FROM deadline_events WHERE task_id=d.task_id)`;

// A closure pins its own result, even after reopening. Other transitions
// point to the current task, as do the task titles shown throughout.
const tasks = `SELECT created_at,'created:'||id,'task:'||id,substr(title,1,161),'Created',created_by,NULL,id
  FROM tasks WHERE ${between("created_at")}
  UNION ALL
  SELECT s.created_at,'status:'||s.id,'task:'||t.id||CASE WHEN s.status='closed' THEN '@'||s.id ELSE '' END,
    substr(t.title,1,161),CASE s.status WHEN 'closed' THEN 'Closed · '||coalesce(c.outcome,'unspecified')
    WHEN 'blocked' THEN 'Blocked' ELSE 'Set '||s.status END,s.changed_by,NULL,t.id
  FROM task_status s JOIN tasks t ON t.id=s.task_id LEFT JOIN task_completion_details c ON c.status_id=s.id
  WHERE ${between("s.created_at")}`;

// The decision and its resolution are separate marks, even at the same
// millisecond. Never project a later answer onto the original request.
const decisions = `SELECT r.created_at,'asked:'||r.decision_id||'@'||r.revision,'decision:'||r.decision_id||'@'||r.revision,
    substr(r.spec->>'$.title',1,161),CASE WHEN r.revision=1 THEN 'Requested' ELSE 'Revised' END,
    CASE WHEN r.author->>'$.kind'='agent' THEN r.author->>'$.id' END,substr(r.author->>'$.name',1,80),d.task_id
  FROM decision_revisions r JOIN elicitations d ON d.id=r.decision_id
  WHERE ${between("r.created_at")} AND d.target_person IS NULL AND octet_length(r.spec)<=262144
  UNION ALL
  SELECT resolved_at,'resolved:'||id,'decision:'||id||'@'||revision,substr(spec->>'$.title',1,161),
    CASE WHEN status='answered' THEN 'Answered' WHEN dismissed THEN 'Dismissed' ELSE 'Cancelled' END,
    NULL,substr(resolved_by->>'$.name',1,80),task_id
  FROM elicitations WHERE ${between("resolved_at")} AND target_person IS NULL AND octet_length(spec)<=262144`;

const notes = `SELECT created_at,'note:'||id,'observation:'||id,
    coalesce(nullif(substr(subject,1,161),''),'Field note #'||id),'Recorded',author_id,NULL,focused_task_id
  FROM observations WHERE ${between("created_at")}`;

const ideas = `SELECT created_at,'idea:'||id,ref,substr(value->>'$.title',1,161),'Published',changed_by,NULL,NULL
  FROM state_events WHERE scope='workspace' AND key GLOB 'ideas/*' AND ${between("created_at")}
    AND octet_length(value)<=262144 AND value->>'$.format'='idea/2'
    AND json_type(value,'$.title')='text' AND json_type(value,'$.markdown')='text'`;

// A silent wait is not a report and a report is not a
// verdict. Use ownership captured at dispatch, never present-day focus.
// Seek both edges of each eighth-day, so the last busy week cannot erase
// the other five. IN deduplicates overlapping edges, leaving all reports
// on days that fit the quota, and enough to detect overflow otherwise.
function seek(order, cap) {
  return `SELECT id FROM (SELECT r.id FROM coordination_runs r CROSS JOIN run_completions c ON c.run_id=r.id
    WHERE r.ended_at >= (slot.value->>0) AND r.ended_at < (slot.value->>1)
      AND octet_length(c.metadata)<=262144
      AND NOT EXISTS (SELECT 1 FROM supervisors WHERE trajectory_id=r.trajectory_id)
      AND json_type(c.metadata,'$.message')='text' AND trim(c.metadata->>'$.message') NOT IN ('','Finished.')
    ORDER BY r.ended_at ${order},r.id ${order} LIMIT ${cap})`;
}
const reports = `SELECT r.ended_at,'report:'||r.id,'run:'||r.id,
    coalesce(substr(t.title,1,161),'Run #'||r.id),'Reported',r.trajectory_id,NULL,o.task_id
  FROM json_each(?1) slot CROSS JOIN coordination_runs r ON r.id IN (
    ${seek("ASC", 16)} UNION ALL ${seek("DESC", 17)})
  LEFT JOIN run_task_owners o ON o.run_id=r.id LEFT JOIN tasks t ON t.id=o.task_id WHERE r.ended_at<?2`;
function slots(dates) {
  const stops = [dates[0], ...dates.slice(2), dates[1]].map(Date.parse);
  const ranges = [];
  for (let i = 1; i < stops.length; i++) {
    const start = stops[i - 1],
      width = stops[i] - start;
    for (let b = 0; b < 8; b++)
      ranges.push([new Date(start + Math.floor((width * b) / 8)), new Date(start + Math.floor((width * (b + 1)) / 8))]);
  }
  return JSON.stringify(ranges);
}

const sources = [
  ["deadline", "deadlines", deadlines, 0],
  ["task", "tasks", tasks, 24],
  ["decision", "decisions", decisions, 16],
  ["observation", "notes", notes, 16],
  ["idea", "ideas", ideas, 8],
  ["run", "reports", reports, 32],
];

// Partition at browser midnights, not the SQL host's timezone or fixed 24 h
// offsets. The candidate cap bounds the window sort on very busy months.
function bounds(start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start > 46 * 86400000)
    throw new Error("Choose a calendar range of up to 45 days.");
  const result = [start, end];
  for (let key = addDays(dayKey(start), 1); dayStart(key) < end; key = addDays(key, 1)) {
    if (result.length >= 46) throw new Error("Choose a calendar range of up to 45 days.");
    result.push(dayStart(key));
  }
  return result.map((ms) => new Date(ms).toISOString());
}
function query(kind, sql, quota, dates) {
  const projection = `SELECT e.*,substr(a.name,1,80) agent FROM ranked e LEFT JOIN trajectories a ON a.id=e.actor`;
  if (!quota) return `WITH ranked(${columns}) AS (${sql}) ${projection} ORDER BY stamp,id LIMIT 513`;
  const tests = dates.slice(2).map((_, i) => `WHEN stamp<?${i + 3} THEN ${i}`);
  const limit = kind === "run" ? "" : "ORDER BY 1 DESC,2 DESC LIMIT 8193";
  const day = tests.length ? `CASE ${tests.join(" ")} ELSE ${tests.length} END` : "0";
  // First, last and evenly spaced ranks in each source/day. The rank
  // crosses a bin boundary when the remainder wraps back below the step.
  return `WITH hits(${columns}) AS MATERIALIZED (${sql} ${limit}),
    ranked AS (SELECT *,row_number() OVER w pos,count(*) OVER w n,(SELECT count(*) FROM hits) total
      FROM hits WINDOW w AS (PARTITION BY ${day} ORDER BY stamp,id ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING))
    ${projection} WHERE n<=${quota} OR pos=1 OR (pos-1)*${quota - 1}%(n-1)<${quota - 1}`;
}
function point(kind, row) {
  const { stamp, id, ref, title, action, agent, actor, byName, taskId } = row;
  const at = Date.parse(stamp);
  if (!Number.isFinite(at) || !supportsThread(ref)) return null;
  const chars = Array.from(title ?? "");
  const label = (chars.length > 160 ? chars.slice(0, 159).join("") + "…" : title)?.replace(/\s+/g, " ").trim();
  return {
    id,
    at,
    kind,
    ref,
    title: label || ref,
    action,
    author: byName || agent || "",
    agentId: agent ? actor : null,
    taskId,
  };
}
async function readSource([kind, name, sql, quota], dates, events, warnings) {
  const params = quota ? dates.slice() : dates.slice(0, 2);
  if (kind === "run") params[0] = slots(dates);
  const rows = await window.applePi.sql(query(kind, sql, quota, dates), params);
  if (!quota && rows.length > 512) {
    rows.length = 512;
    warnings.push("First 512 deadlines");
  }
  if (kind !== "run" && rows.some((r) => r.total > 8192)) warnings.push(`Latest ${name} sampled`);
  else if (rows.some((r) => r.n > quota)) warnings.push(`${name} sampled`);
  for (const row of rows) {
    const event = point(kind, row);
    if (event) events.push(event);
  }
}
export async function readDaybook(start, end, stillCurrent = () => true) {
  const dates = bounds(start, end);
  const events = [],
    warnings = [];
  // The bridge serializes reads. Stop after the in-flight source if the
  // user navigates away. One unavailable source needn't blank the others.
  for (const source of sources) {
    if (!stillCurrent()) throw new Error("Superseded");
    try {
      await readSource(source, dates, events, warnings);
    } catch {
      warnings.push(`${source[1]} unavailable`);
    }
  }
  if (!stillCurrent()) throw new Error("Superseded");
  events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return { events, warning: warnings.join(" · ") };
}
