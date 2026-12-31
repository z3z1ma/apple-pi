// The dateline is local, the ledger is UTC. Use the timestamp of the event,
// not the object's last edit. Each desk can still publish if another fails.
const perDesk = 16;
const cap = perDesk + 1;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const between = (column) => `${column}>=? AND ${column}<?`;

// Resolutions are separate events, never a retroactive answer on the request.
// Select prose, not the spec (which may contain interactive HTML).
const decisions = `SELECT 'decision:'||r.decision_id||'@'||r.revision ref,r.created_at stamp,
    CASE WHEN json_extract(r.author,'$.kind')='agent' THEN json_extract(r.author,'$.id') END actor,
    json_extract(r.author,'$.name') author,d.task_id task,
    CASE WHEN r.revision=1 THEN 'Requested' ELSE 'Revised' END action,
    json_extract(r.spec,'$.title') title,
    substr(coalesce(r.reason||char(10)||char(10),'')||coalesce(json_extract(r.spec,'$.description'),
      (SELECT group_concat(json_extract(value,'$.label'),char(10)) FROM json_each(r.spec,'$.fields')),''),1,2401) body,
    d.status='pending' AND d.revision=r.revision attention
  FROM decision_revisions r JOIN elicitations d ON d.id=r.decision_id WHERE ${between("r.created_at")}
  UNION ALL
  SELECT 'decision:'||id||'@'||revision,resolved_at,NULL,json_extract(resolved_by,'$.name'),task_id,
    CASE WHEN status='answered' THEN 'Answered' WHEN dismissed THEN 'Dismissed' ELSE 'Cancelled' END,
    json_extract(spec,'$.title'),CASE WHEN status='answered' THEN
      substr('Submitted answer:'||char(10)||coalesce((SELECT group_concat(j.key||': '||
        CASE WHEN j.type IN ('true','false') THEN j.type ELSE j.value END,char(10)) FROM json_each(answer) j),
        '(No fields supplied.)'),1,2401)
      ELSE 'No answer was submitted.' END,0
  FROM elicitations WHERE ${between("resolved_at")} ORDER BY attention DESC,stamp DESC,ref DESC LIMIT ${cap}`;

// A task can close more than once. Preserve the result of that particular
// closure, without projecting its present status onto a historical issue.
const projects = `SELECT 'task:'||t.id ref,t.created_at stamp,t.created_by actor,a.name author,'Created' action,
    substr(t.title,1,201) title,'Task #'||t.id||' was created.' body
  FROM tasks t LEFT JOIN trajectories a ON a.id=t.created_by WHERE ${between("t.created_at")}
  UNION ALL
  SELECT 'task:'||t.id||CASE WHEN s.status='closed' THEN '@'||s.id ELSE '' END,s.created_at,s.changed_by,a.name,
    CASE WHEN s.status='blocked' THEN 'Blocked' ELSE 'Closed · '||coalesce(c.outcome,'unspecified') END,
    substr(t.title,1,201),substr(coalesce(s.reason,s.outcome,
      CASE json_type(c.result) WHEN 'text' THEN json_extract(c.result,'$') WHEN 'object' THEN
        coalesce(json_extract(c.result,'$.summary'),json_extract(c.result,'$.status'),c.result)
        ELSE nullif(c.result,'null') END,'Task #'||t.id||' was closed.'),1,2401)
  FROM task_status s JOIN tasks t ON t.id=s.task_id LEFT JOIN task_completion_details c ON c.status_id=s.id
  LEFT JOIN trajectories a ON a.id=s.changed_by WHERE ${between("s.created_at")} AND s.status IN ('closed','blocked')
  ORDER BY stamp DESC,ref DESC LIMIT ${cap}`;

const dispatches = `SELECT 'observation:'||o.id ref,o.created_at stamp,o.author_id actor,a.name author,
    o.focused_task_id task,'Recorded' action,substr(o.body,1,2401) body,substr(o.subject,1,201) subject
  FROM observations o LEFT JOIN trajectories a ON a.id=o.author_id
  WHERE ${between("o.created_at")} ORDER BY o.created_at DESC,o.id DESC LIMIT ${cap}`;

const ideas = `SELECT s.ref,s.created_at stamp,s.changed_by actor,a.name author,'Published' action,
    substr(json_extract(s.value,'$.title'),1,201) title,
    substr(coalesce(nullif(json_extract(s.value,'$.summary'),''),json_extract(s.value,'$.markdown')),1,2401) body,
    nullif(json_extract(s.value,'$.summary'),'') IS NOT NULL summary
  FROM state_events s LEFT JOIN trajectories a ON a.id=s.changed_by
  WHERE s.scope='workspace' AND s.key GLOB 'ideas/*' AND ${between("s.created_at")}
    AND json_extract(s.value,'$.format')='idea/2' AND json_type(s.value,'$.title')='text'
    AND json_type(s.value,'$.markdown')='text' ORDER BY s.created_at DESC,s.id DESC LIMIT ${cap}`;

const direction = `SELECT s.ref,s.created_at stamp,s.changed_by actor,
    coalesce(a.name,json_extract(s.value,'$.author')) author,
    CASE WHEN json_extract(s.value,'$.retired') THEN 'Retired' WHEN d.lane='proposal' THEN 'Proposed'
      WHEN d.lane='inquiry' THEN 'Inquiry' ELSE 'Adopted' END action,
    json_extract(s.value,'$.body.title') title,
    substr(json_extract(s.value,'$.body.statement')||coalesce(char(10)||char(10)||
      coalesce(json_extract(s.value,'$.body.result'),json_extract(s.value,'$.body.reasons[0].why')),''),1,2401) body
  FROM direction_editions d JOIN state_events s ON s.id=d.revision LEFT JOIN trajectories a ON a.id=s.changed_by
  WHERE ${between("s.created_at")} ORDER BY s.created_at DESC,s.id DESC LIMIT ${cap}`;

// Authored reports only: not automatic completion details, private correspondence,
// command output, or a guessed success based on the end of a run.
const work = `SELECT 'run:'||run_id ref,ended_at stamp,trajectory_id actor,agent author,task_id task,
    'Reported' action,substr(body,1,2401) body FROM work_returns
  WHERE ${between("ended_at")} AND authored AND length(trim(body))>=80
    AND trajectory_id NOT IN (SELECT trajectory_id FROM supervisors)
  ORDER BY ended_at DESC,run_id DESC LIMIT ${cap}`;

const desks = [
  ["decisions", "Decisions", decisions, 2],
  ["board", "Projects", projects, 2],
  ["observations", "Dispatches", dispatches],
  ["ideas", "Ideas", ideas],
  ["direction", "Direction", direction],
  ["work", "Field reports", work],
];

function headline(text) {
  const first = text
    .trim()
    .split("\n", 1)[0]
    .replace(/^#+\s+/, "")
    .replace(/\*\*|`/g, "")
    .trim();
  const sentence = first.match(/^.{12,92}?[.!?](?=\s|$)/u)?.[0] || first;
  const chars = Array.from(sentence);
  if (chars.length <= 94) return sentence;
  return (
    chars
      .slice(0, 93)
      .join("")
      .replace(/\s+\S{0,24}$/u, "") + "…"
  );
}

function extract(text) {
  const chars = Array.from(String(text ?? ""));
  const clipped = chars.length > 2400;
  const body = chars.slice(0, 2400).join("").trim() + (clipped ? "…" : "");
  return { body, clipped };
}

function titleFor(row, body) {
  if (row.title) {
    const title = Array.from(row.title.trim());
    return title.length > 200 ? title.slice(0, 199).join("") + "…" : title.join("");
  }
  // A subject is often just a file path or a pointer. Lead with the actual report.
  const subject = row.subject?.replace(/^[\w-]+:\S+\s*/u, "");
  return headline(subject || body) || row.ref;
}

function story(kind, section, row) {
  const { ref, stamp, action, actor, task } = row;
  const author = row.author?.replace(/^person:\S+ \((.*)\)$/u, "$1");
  const { body, clipped } = extract(row.body);
  const title = titleFor(row, body);
  const subtitle = [
    action,
    author,
    when.format(new Date(stamp)),
    task && `Task #${task}`,
    row.attention && "Pending at press time",
    row.summary && "Summary",
    clipped && "Excerpt",
  ]
    .filter(Boolean)
    .join(" · ");
  const agents = actor && actor !== "workspace" ? [actor] : [];
  return { ref, kind, section, title, subtitle, body, agents, stamp, action, author, attention: !!row.attention };
}

export async function edition(date, stillCurrent = () => true) {
  const start = new Date(date),
    end = new Date(date);
  start.setHours(0, 0, 0, 0);
  end.setDate(end.getDate() + 1);
  end.setHours(0, 0, 0, 0);
  const bounds = [start.toISOString(), end.toISOString()];
  const cards = [],
    errors = [],
    limited = [];
  // The frame serializes SQL. A fast page turn should discard the old issue
  // after its in-flight desk, rather than queue every remaining read.
  for (const [kind, section, query, periods] of desks) {
    if (!stillCurrent()) throw new Error("Superseded");
    try {
      const rows = await window.applePi.sql(query, periods === 2 ? [...bounds, ...bounds] : bounds);
      const items = rows.slice(0, perDesk).map((r) => story(kind, section, r));
      if (rows.length > perDesk) limited.push(section);
      cards.push(...items);
    } catch {
      errors.push(`${section} unavailable`);
    }
  }
  if (!stillCurrent()) throw new Error("Superseded");
  if (errors.length === desks.length) throw new Error("No sections available.");
  return { cards, errors, limits: selectionNote(cards, limited) };
}

function selectionNote(cards, limited) {
  return [
    limited.length && `Latest ${perDesk} items per section in ${limited.join(", ")}.`,
    limited.includes("Decisions") && "Pending questions take precedence.",
    cards.some((c) => c.kind === "work") && "Reports from agents: 80+ characters, excluding supervisor reviews.",
    cards.some((c) => c.kind === "board") && "Task titles as of compilation.",
  ]
    .filter(Boolean)
    .join(" ");
}
