import type { DatabaseSync } from "node:sqlite";

type Agent = { id: string; name: string; parent_id: string | null; started_by: string | null; created_at: string };
type Entry = { lane: string; seq: number; id: string; at: number };
type Timed = { trajectory_id: string; created_at: string };
type InferenceRow = Timed & {
  id: number;
  stop_reason: string | null;
  ended_at: string | null;
  model: string;
  error: string | null;
};
type CommandRow = {
  id: number;
  trajectory_id: string;
  command: string;
  background: number;
  expect: string | null;
  state: string;
  exit_code: number | null;
  mismatch: number | null;
  queued_at: string;
  ended_at: string | null;
};
type ScriptRow = Timed & { id: number; name: string };
type EditRow = Timed & { id: number; base_seq: number; origin: string; note: string | null };
type MessageRow = {
  id: number;
  sender_id: string | null;
  task_id: number | null;
  is_request: number;
  created_at: string;
  line: string;
  entry_id: string | null;
  to_id: string | null;
};
type HoldRow = { created_at: string; next_at: string | null };
type HostRow = { hostname: string; pid: number; started_at: string; stopped_at: string | null; stop: string | null };
type Run = {
  lane: string;
  kind: "work" | "command" | "background" | "private";
  from: number;
  to: number;
  words: string;
  count: number;
};
type Mark = {
  lane: string | null;
  kind: string;
  at: number;
  open?: boolean;
  until?: number;
  from?: string;
  entry?: Entry | undefined;
  label: string;
  fact: string;
  count: number;
};

// The idle tails of a trailing window fold on the client. Do not spend the
// entire resolution budget on time before the first or after the last entry.
function visibleBuckets(db: DatabaseSync, from: number, to: number, buckets: number) {
  const [lo, hi] = [new Date(from).toISOString(), new Date(to).toISOString()];
  const visible = db
    .prepare(`SELECT
    (SELECT at FROM entry_times WHERE at BETWEEN ? AND ? ORDER BY at LIMIT 1) AS first,
    (SELECT at FROM entry_times WHERE at BETWEEN ? AND ? ORDER BY at DESC LIMIT 1) AS last`)
    .get(lo, hi, lo, hi) as { first: string | null; last: string | null };
  const bucketFrom = visible.first === null ? from : Date.parse(visible.first);
  const bucketTo = visible.last === null ? to : Date.parse(visible.last);
  return { bucketFrom, size: Math.max(1, bucketTo - bucketFrom) / Math.max(1, buckets) };
}

// The score of [from, to], reduced to what a strip `buckets` wide can draw: each agent's work as runs no finer than
// one bucket, its first entry in each bucket to point at, and its marks merged when they fall in one bucket of
// `pitch` buckets. Times are ms; an open span ends at Infinity.
export function readScore(
  db: DatabaseSync,
  span: { from?: number; to?: number },
  buckets: number,
  pitch: number,
  agentDetachments: (ids: string[]) => Map<string, boolean>,
) {
  const all = <Row>(query: string, ...params: (string | number)[]) => db.prepare(query).all(...params) as Row[];
  const bounds = db
    .prepare("SELECT (SELECT min(at) FROM entry_times) AS first, (SELECT max(at) FROM entry_times) AS last")
    .get() as {
    first: string | null;
    last: string | null;
  };
  const ms = (iso: string | null) => (iso === null ? Infinity : Date.parse(iso));
  const first = Math.min(ms(bounds.first), Date.now());
  const last = bounds.last === null ? first : ms(bounds.last);
  const from = span.from ?? first;
  const to = Math.max(span.to ?? Date.now(), from + 1);
  const [lo, hi] = [new Date(from).toISOString(), new Date(to).toISOString()];
  const { bucketFrom, size } = visibleBuckets(db, from, to, buckets);
  const bucket = (t: number) => Math.floor((Math.max(t, from) - bucketFrom) / size);
  const agents = all<Agent>(
    "SELECT id, name, parent_id, started_by, created_at FROM trajectories WHERE id != 'workspace' ORDER BY created_at",
  );
  const detachments = agentDetachments(agents.map((t) => t.id));
  agents.forEach((t) => {
    if (detachments.get(t.id)) t.parent_id = t.started_by = null;
  });
  const name = new Map(agents.map((t) => [t.id, t.name]));
  const who = (id: string | null) => (id ? name.get(id)! : "you");
  const clock = (iso: string) => new Date(iso).toISOString().slice(11, 19);
  const lanes = new Set<string>();

  const entries = all<{ trajectory_id: string; seq: number; id: string; at: string }>(
    `SELECT x.trajectory_id, x.seq, x.at, e.id FROM (SELECT trajectory_id, min(seq) AS seq, min(at) AS at FROM entry_times WHERE at BETWEEN ? AND ?
     GROUP BY trajectory_id, CAST((julianday(at) - julianday(?)) * 86400000 / ? AS INTEGER)) x JOIN entries e ON e.trajectory_id = x.trajectory_id AND e.seq = x.seq ORDER BY x.at`,
    lo,
    hi,
    new Date(bucketFrom).toISOString(),
    size,
  ).map((row) => ({
    lane: name.get(row.trajectory_id)!,
    seq: row.seq,
    id: row.id,
    at: ms(row.at),
  }));
  const own = new Map<string, typeof entries>();
  const entryIndex = new Map<string, Map<string, Entry>>();
  for (const e of entries) {
    const list = own.get(e.lane);
    if (list) list.push(e);
    else own.set(e.lane, [e]);
    const index = entryIndex.get(e.lane) ?? new Map<string, Entry>();
    if (!index.has(e.id)) index.set(e.id, e);
    entryIndex.set(e.lane, index);
    lanes.add(e.lane);
  }
  const nearest = (lane: string, t: number) => {
    const list = own.get(lane) ?? [];
    let [low, high] = [0, list.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid]!.at < t) low = mid + 1;
      else high = mid;
    }
    const before = list[low - 1];
    const after = list[low];
    if (!before) return after;
    if (!after) return before;
    return Math.abs(before.at - t) <= Math.abs(after.at - t) ? before : after;
  };

  const runs: Run[] = [];
  const lastRun = new Map<string, Run>();
  const run = (r: Omit<Run, "count">) => {
    if (r.from > to || r.to < from) return;
    r = { ...r, from: Math.max(from, r.from) };
    lanes.add(r.lane);
    const before = lastRun.get(`${r.lane} ${r.kind}`);
    if (before && bucket(r.from) <= bucket(before.to) + 1) {
      before.to = Math.max(before.to, r.to);
      before.count++;
    } else {
      runs.push({ ...r, count: 1 });
      lastRun.set(`${r.lane} ${r.kind}`, runs.at(-1)!);
    }
  };
  const marks = new Map<string, Mark>();
  const mark = (m: Omit<Mark, "count">) => {
    if (m.at > to || (m.at < from && !(m.kind === "wait" && m.until! >= from))) return;
    m = { ...m, at: Math.max(from, m.at) };
    if (m.lane) lanes.add(m.lane);
    const key = `${m.lane} ${m.kind} ${Boolean(m.open)} ${Math.floor(bucket(m.at) / pitch)}`;
    const same = marks.get(key);
    if (same) same.count++;
    else marks.set(key, { ...m, count: 1 });
  };

  function collectInferences() {
    const inferences = all<InferenceRow>(
      // Keep the time seek bounded even with unfinished work older than the window.
      `WITH visible AS (
        SELECT id FROM inferences WHERE created_at BETWEEN ? AND ?
        UNION ALL SELECT id FROM inferences WHERE stop_reason IS NULL AND created_at < ?
      )
      SELECT i.id, i.trajectory_id, i.created_at, i.stop_reason, i.error, i.model,
     (SELECT min(x.at) FROM entry_times x WHERE x.trajectory_id = i.trajectory_id AND x.role = 'assistant' AND x.at >= i.created_at) AS ended_at
   FROM visible v JOIN inferences i ON i.id=v.id ORDER BY i.created_at, i.id`,
      lo,
      hi,
      lo,
    );
    for (const i of inferences) {
      const lane = name.get(i.trajectory_id)!;
      if (i.stop_reason === null || i.ended_at)
        run({
          lane,
          kind: "work",
          from: ms(i.created_at),
          to: i.stop_reason === null ? Infinity : ms(i.ended_at),
          words: "inferring",
        });
      if (i.stop_reason === "error")
        mark({
          lane,
          kind: "fail",
          at: ms(i.created_at),
          entry: nearest(lane, ms(i.created_at)),
          label: "inference failed",
          fact: `inference ${i.id} · ${lane} · ${clock(i.created_at)} · ${String(i.model).split("/").pop()} · failed: ${i.error}`,
        });
    }
    return inferences.some((i) => i.stop_reason === null);
  }
  function collectCommands() {
    const commands = all<CommandRow>(
      `SELECT id, trajectory_id, command, background, expect, state, exit_code, mismatch, queued_at, started_at, ended_at FROM commands
   WHERE queued_at <= ? AND (ended_at IS NULL OR ended_at >= ?) ORDER BY queued_at`,
      hi,
      lo,
    );
    for (const c of commands) {
      const lane = name.get(c.trajectory_id)!;
      const end = ms(c.ended_at);
      const line = c.command.split("\n")[0] ?? "";
      run({
        lane,
        kind: c.background ? "background" : "command",
        from: ms(c.queued_at),
        to: end,
        words: c.background ? `monitor · ${line}` : line,
      });
      const outcome = c.exit_code !== null ? `exit ${c.exit_code}` : String(c.state).replace("_", " ");
      if (["failed", "timed_out"].includes(c.state) || (c.exit_code && c.mismatch !== 0))
        mark({
          lane,
          kind: "fail",
          at: end,
          entry: nearest(lane, end),
          label: outcome,
          fact: `command ${c.id} · ${lane} · ${clock(c.queued_at)} · ${line} · ${outcome}${c.expect ? ` · expected ${c.expect}` : ""}`,
        });
    }
    return commands.some((c) => !c.background && (c.state === "running" || c.state === "queued"));
  }
  function collectScriptFailures() {
    for (const s of all<ScriptRow>(
      "SELECT id, trajectory_id, name, created_at FROM script_calls WHERE is_error AND trajectory_id IS NOT NULL AND created_at BETWEEN ? AND ? ORDER BY id",
      lo,
      hi,
    )) {
      const lane = name.get(s.trajectory_id)!;
      mark({
        lane,
        kind: "fail",
        at: ms(s.created_at),
        entry: nearest(lane, ms(s.created_at)),
        label: `agent ${s.name} failed`,
        fact: `script call ${s.id} · ${lane} · ${s.name} · ${clock(s.created_at)} · failed`,
      });
    }
  }
  function collectEdits() {
    for (const v of all<EditRow>(
      "SELECT id, trajectory_id, base_seq, origin, note, created_at FROM stack_versions WHERE origin IN ('edit', 'rollback') AND created_at BETWEEN ? AND ? ORDER BY id",
      lo,
      hi,
    )) {
      const lane = name.get(v.trajectory_id)!;
      mark({
        lane,
        kind: "edit",
        at: ms(v.created_at),
        entry: nearest(lane, ms(v.created_at)),
        label: v.origin,
        fact: `stack version ${v.id} · ${v.origin} · ${lane} · ${clock(v.created_at)} · stands for the stack through #${v.base_seq}${v.note ? ` · ${v.note}` : ""}`,
      });
    }
  }
  function messageFact(m: MessageRow) {
    const target = m.to_id ? name.get(m.to_id) : m.task_id !== null ? `task ${m.task_id}` : "nobody";
    return `${m.is_request ? "request" : "message"} ${m.id} · ${who(m.sender_id)} → ${target} · ${clock(m.created_at)} · “${m.line}”`;
  }
  function deliveredEntry(m: MessageRow, at: number) {
    const lane = m.to_id ? name.get(m.to_id) : undefined;
    return lane ? (entryIndex.get(lane)?.get(m.entry_id ?? "") ?? nearest(lane, at)) : undefined;
  }
  function collectMessages() {
    const messages = all<MessageRow>(
      `SELECT m.id, m.sender_id, m.task_id, m.is_request, m.created_at, substr(m.body, 1, instr(m.body || char(10), char(10)) - 1) AS line,
       (SELECT d.entry_id FROM deliveries d WHERE d.message_id = m.id AND d.entry_id IS NOT NULL LIMIT 1) AS entry_id,
       (SELECT d.trajectory_id FROM deliveries d WHERE d.message_id = m.id AND d.entry_id IS NOT NULL LIMIT 1) AS to_id
       FROM messages m WHERE kind='message' AND sender_id IS NULL AND created_at BETWEEN ? AND ? ORDER BY m.id`,
      lo,
      hi,
    );
    for (const m of messages) {
      const at = ms(m.created_at);
      mark({ lane: "human", kind: "said", at, entry: deliveredEntry(m, at), label: "you wrote", fact: messageFact(m) });
    }
  }
  function collectQuestions() {
    // Only decisions can still be open. Keep old settled mail on the historical timeline,
    // without also drawing a second interval for any migrated question.
    const questions = all<{
      ref: string;
      author: string;
      title: string;
      start: string;
      end: string | null;
      status: string;
    }>(
      `SELECT 'decision:' || id AS ref, requester_id AS author, json_extract(spec,'$.title') AS title,
        created_at AS start,resolved_at AS end,CASE WHEN dismissed THEN 'dismissed' ELSE status END AS status
       FROM elicitations WHERE requester_id IS NOT NULL AND created_at<=? AND (resolved_at IS NULL OR resolved_at>=?)
       UNION ALL
       SELECT 'message:' || m.id,m.sender_id,substr(m.body,1,instr(m.body || char(10),char(10))-1),m.created_at,
         coalesce(x.dismissed_at,a.created_at),CASE WHEN x.dismissed_at IS NOT NULL THEN 'dismissed' ELSE 'answered' END
       FROM messages m LEFT JOIN request_dismissals x ON x.message_id=m.id
       LEFT JOIN messages a ON a.id=(SELECT min(id) FROM messages WHERE answers=m.id)
       WHERE m.is_request AND m.responder_id IS NULL AND m.sender_id IS NOT NULL AND m.created_at<=?
         AND coalesce(x.dismissed_at,a.created_at)>=?
         AND NOT EXISTS (SELECT 1 FROM legacy_request_decisions WHERE message_id=m.id) ORDER BY start`,
      hi,
      lo,
      hi,
      lo,
    );
    for (const q of questions) {
      const lane = name.get(q.author)!;
      const at = ms(q.start);
      mark({
        lane,
        kind: "wait",
        at,
        open: !q.end,
        until: ms(q.end),
        entry: nearest(lane, at),
        label: q.end ? `${lane} asked you` : `${lane} asks you`,
        fact: `${q.ref} · ${lane} asks you · ${clock(q.start)} · “${q.title}” · ${q.end ? `${q.status} ${clock(q.end)}` : "open"}`,
      });
    }
  }
  function collectHolds() {
    // A human's hold of a terminal is private: drawn as an unrecorded run on the human's lane.
    // Walk each terminal backwards once instead of rescanning all later events
    // for each hold. Keep the earliest subsequent release *time*, even under
    // clock reversal and even if the release falls beyond the visible window.
    const holds = all<HoldRow>(
      `WITH starts AS MATERIALIZED (
         SELECT id,terminal_id,created_at FROM terminal_events
         WHERE actor IS NULL AND event IN ('opened','took control') AND created_at<=?
       ), events AS (
         SELECT *,0 AS closing FROM starts UNION ALL
         SELECT id,terminal_id,created_at,1 FROM terminal_events
          WHERE event IN ('released control','ended') AND terminal_id IN (SELECT terminal_id FROM starts)
       ), spans AS (
         SELECT id,created_at,closing,min(created_at) FILTER (WHERE closing) OVER (
           PARTITION BY terminal_id ORDER BY id DESC ROWS UNBOUNDED PRECEDING
         ) AS next_at FROM events
       ) SELECT created_at,next_at FROM spans WHERE NOT closing ORDER BY id`,
      hi,
    ).filter((s) => ms(s.next_at) >= from);
    for (const s of holds)
      run({ lane: "human", kind: "private", from: ms(s.created_at), to: ms(s.next_at), words: "terminal" });
  }
  function collectEdges() {
    const edges: { kind: "fork" | "start"; from: string; to: string; at: number }[] = [];
    for (const t of agents.filter(
      (t) => (t.parent_id || t.started_by) && ms(t.created_at) >= from && ms(t.created_at) <= to,
    )) {
      const up = name.get((t.parent_id ?? t.started_by)!)!;
      edges.push({ kind: t.parent_id ? "fork" : "start", from: up, to: t.name, at: ms(t.created_at) });
      if (t.parent_id)
        mark({
          lane: t.name,
          kind: "fork",
          at: ms(t.created_at),
          from: up,
          entry: nearest(t.name, ms(t.created_at)),
          label: `fork of ${up}`,
          fact: `fork · ${t.name} forked from ${up} by ${who(t.started_by)} · ${clock(t.created_at)}`,
        });
    }
    return edges;
  }
  function collectHosts() {
    for (const h of all<HostRow>(
      "SELECT hostname, pid, started_at, stopped_at, stop FROM hosts WHERE started_at BETWEEN ? AND ? OR stopped_at BETWEEN ? AND ?",
      lo,
      hi,
      lo,
      hi,
    )) {
      if (ms(h.started_at) >= from)
        mark({
          lane: null,
          kind: "host",
          at: ms(h.started_at),
          label: "host started",
          fact: `host ${h.hostname} pid ${h.pid} started · ${clock(h.started_at)}`,
        });
      if (h.stop && h.stop !== "crash" && h.stopped_at && ms(h.stopped_at) <= to)
        mark({
          lane: null,
          kind: "host",
          at: ms(h.stopped_at),
          label: "host stopped",
          fact: `host ${h.hostname} pid ${h.pid} stopped · ${clock(h.stopped_at)}`,
        });
    }
  }

  const inferring = collectInferences();
  const commanding = collectCommands();
  collectScriptFailures();
  collectEdits();
  collectMessages();
  collectQuestions();
  collectHolds();
  const edges = collectEdges();
  collectHosts();
  return {
    from,
    to,
    first,
    last,
    working: inferring || commanding,
    agents: agents.filter((t) => lanes.has(t.name)),
    runs,
    marks: [...marks.values()].sort((a, b) => a.at - b.at),
    entries,
    edges,
  };
}
