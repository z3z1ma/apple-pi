import { addressedDelivery } from "./message-routing.ts";
import { recordedCommandNames } from "./core/operation-names.ts";
import type { DatabaseSync } from "node:sqlite";
import { entryHeaders } from "./record-headers.ts";
import { runOrigin } from "./work-returns.ts";
import type { MessageKind } from "./store.ts";

// Dispatch records every eligible wake, not necessarily the only input a reply
// addressed. Keep bodies behind the authenticated message detail route.
export function runWakes(db: DatabaseSync) {
  const query = db.prepare(`SELECT m.id,m.kind,json_array_length(r.wake_ids) AS total,
    coalesce(n.sender,t.name,p.person_name,CASE WHEN m.kind IN ('message','notice') THEN 'human' ELSE 'Host' END) AS sender
    FROM coordination_runs r CROSS JOIN json_each(r.wake_ids) w CROSS JOIN messages m ON m.id=w.value
    LEFT JOIN trajectories t ON t.id=m.sender_id LEFT JOIN network_attribution n ON n.message_id=m.id
    LEFT JOIN message_people p ON p.message_id=m.id
    WHERE r.trajectory_id=? AND r.id=? LIMIT 12`);
  const origin = db.prepare(`${runOrigin(":run")} SELECT cast(min(id) AS TEXT) AS prior FROM origin WHERE id<:run`);
  // A delivery, not its send time, determines which replies could see it.
  // The original run and its explicit select resumes are contiguous on this agent.
  const inputs = db.prepare(`SELECT d.message_id AS id,coalesce(p.person_name,'human') AS sender,
    EXISTS (SELECT 1 FROM json_each(r.wake_ids) WHERE value=d.message_id) AS starter
    FROM coordination_runs r CROSS JOIN entries e INDEXED BY entries_by_role
    CROSS JOIN deliveries d LEFT JOIN message_people p ON p.message_id=d.message_id
    WHERE r.id=? AND r.trajectory_id=? AND e.trajectory_id=r.trajectory_id AND e.role IS NULL
      AND e.seq>r.start_seq AND e.seq<? AND e.source='human' AND e.type='custom_message'
      AND d.trajectory_id=e.trajectory_id AND d.entry_id=e.id AND ${addressedDelivery} ORDER BY e.seq`);
  function humanInputs(id: string, start: string | null, before: number) {
    const rows = inputs.all(start, id, before) as { id: number; sender: string; starter: number }[];
    return { humanCount: rows.length, humans: rows.length > 12 ? [rows[0]!, ...rows.slice(-11)] : rows };
  }
  function read(id: string, run: string | null) {
    const rows = query.all(id, run) as { id: number; kind: MessageKind; sender: string; total: number }[];
    return { wakeCount: rows[0]?.total ?? 0, wakes: rows.map(({ id, kind, sender }) => ({ id, kind, sender })) };
  }
  return (id: string, run: string | null, before?: number) => {
    const prior = origin.get({ run })?.prior as string | null;
    const { wakes: originWakes, wakeCount: originWakeCount } = read(id, prior);
    return {
      ...read(id, run),
      originWakes,
      originWakeCount,
      ...(before !== undefined && run ? humanInputs(id, prior ?? run, before) : {}),
    };
  };
}

interface Edge {
  id: number;
  at: string;
  direction: "in" | "out";
  peer: string;
  request: boolean;
  pending: boolean;
}
interface Run {
  runId: string;
  startedAt: string;
  endedAt: string | null;
  outcome: string | null;
  settled: "replied" | "waiting" | "yielded" | null;
}
interface Step {
  at: string;
  seq: number;
  output: number;
  cost: number;
  tools: string[];
}

// Local mail edges, not sends: a broadcast may reach multiple peers. Count arrivals at
// delivery (including the wake message), not at send time. Pending is a live inbox gauge.
function mail(db: DatabaseSync, id: string, run: Run, from: number, through: number) {
  const inbox = db.prepare(`WITH incoming AS (
      SELECT id FROM entries WHERE trajectory_id=? AND role IS NULL
        AND seq>? AND seq<=? AND type='custom_message'
      UNION ALL SELECT NULL)
    SELECT m.id,m.created_at AS at,coalesce(t.name,n.sender,'human') AS peer,
      m.is_request AS request,d.entry_id IS NULL AS pending
    FROM incoming i CROSS JOIN deliveries d ON d.trajectory_id=? AND d.entry_id IS i.id
    JOIN messages m ON m.id=d.message_id
    LEFT JOIN trajectories t ON t.id=m.sender_id LEFT JOIN network_attribution n ON n.message_id=m.id
    WHERE m.kind='message'`);
  const peers = new Map<string, { name: string; sent: number; received: number }>();
  const recent: Record<Edge["direction"], Edge[]> = { in: [], out: [] };
  let sent = 0,
    received = 0,
    pending = 0;
  function add(row: Record<string, unknown>, direction: Edge["direction"]) {
    const peer = String(row.peer);
    const counts = peers.get(peer) ?? { name: peer, sent: 0, received: 0 };
    if (row.pending && direction === "in") pending++;
    else if (direction === "in") {
      received++;
      counts.received++;
    } else {
      sent++;
      counts.sent++;
    }
    if (counts.sent || counts.received) peers.set(peer, counts);
    const messages = recent[direction];
    messages.push({
      id: Number(row.id),
      at: String(row.at),
      peer,
      direction,
      request: !!row.request,
      pending: !!row.pending,
    });
    messages.sort((a, b) => a.id - b.id);
    if (messages.length > 12) messages.shift();
  }
  for (const row of inbox.iterate(id, from, through, id)) add(row, "in");
  const outgoing = db.prepare(`WITH sent AS MATERIALIZED (
      SELECT id,created_at AS at,is_request AS request FROM messages
      WHERE sender_id=? AND kind='message' AND created_at>=? AND created_at<=?)
    SELECT s.*,t.name AS peer,d.entry_id IS NULL AS pending FROM sent s
    CROSS JOIN deliveries d ON d.message_id=s.id JOIN trajectories t ON t.id=d.trajectory_id
    UNION ALL SELECT s.*,'human',0 FROM sent s CROSS JOIN human_mail_addresses h
      ON h.message_id=s.id AND h.direction='to'`);
  for (const row of outgoing.iterate(id, run.startedAt, run.endedAt ?? "9999")) add(row, "out");
  return {
    sent,
    received,
    pending,
    messages: [...recent.in, ...recent.out].sort((a, b) => a.id - b.id),
    peers: [...peers.values()].sort((a, b) => b.sent + b.received - a.sent - a.received).slice(0, 24),
  };
}

function steps(db: DatabaseSync, id: string, first: number, last: number) {
  const usage = db
    .prepare(`SELECT count(*) AS steps,total(input_tokens) AS input,total(output_tokens) AS output,
    total(cache_read_tokens) AS cacheRead,total(cache_write_tokens) AS cacheWrite,total(cost) AS cost
    FROM entry_usage WHERE trajectory_id=? AND seq>? AND seq<=?`)
    .get(id, first, last) as Record<"steps" | "input" | "output" | "cacheRead" | "cacheWrite" | "cost", number>;
  const timeline: Step[] = [];
  let tools = 0;
  const responses = db.prepare(`SELECT seq,at,calls FROM (${entryHeaders})
    WHERE trajectory_id=? AND role='assistant' AND seq>? AND seq<=? ORDER BY seq DESC`);
  const detail = db.prepare("SELECT output_tokens,cost FROM entry_usage WHERE trajectory_id=? AND seq=?");
  for (const step of responses.iterate(id, first, last)) {
    const names = step.calls ? String(step.calls).split(" ") : [];
    tools += names.length;
    if (timeline.length >= 96) continue;
    const u = detail.get(id, step.seq!);
    timeline.push({
      seq: Number(step.seq),
      at: String(step.at),
      tools: names,
      output: Number(u?.output_tokens ?? 0),
      cost: Number(u?.cost ?? 0),
    });
  }
  return { ...usage, tools, timeline: timeline.reverse() };
}

// Only a short cue, never raw argument objects, terminal input or message bodies.
function cue(tool: string, args: Record<string, unknown>) {
  if (recordedCommandNames.includes(tool)) return args.command;
  if (tool === "introspect") return args.query;
  if (tool === "send") return mailCue(args);
  if (tool === "elicit") return decisionCue(args);
  if (tool === "task" && typeof args.action === "string") return `${args.action} ${args.id}`;
  if (tool === "record") return recordCue(args);
  if (tool === "select") return waitCue(args);
  return argumentLabel(args);
}
function mailCue(args: Record<string, unknown>) {
  if (!Array.isArray(args.to)) return argumentLabel(args);
  return `→ ${args.to.slice(0, 3).join(", ")}${args.to.length > 3 ? "…" : ""}`;
}
function decisionCue(args: Record<string, unknown>) {
  if (typeof args.notice === "string") return `→ ${args.to ?? "human"}`;
  if (typeof args.get === "number") return `get decision:${args.get}`;
  if (typeof args.cancel === "number") return `cancel decision:${args.cancel}`;
  return argumentLabel(args);
}
function recordCue(args: Record<string, unknown>) {
  if (typeof args.decision === "string") return `${args.kind} ${args.decision}`;
  if (typeof args.relation === "string") return `link · ${args.relation}`;
  return args.subject ?? "observation";
}
function argumentLabel(args: Record<string, unknown>) {
  for (const key of [
    "name",
    "agent",
    "request",
    "search",
    "path",
    "resource",
    "key",
    "ref",
    "title",
    "subject",
    "status",
    "task",
    "id",
  ]) {
    const value = args[key];
    if (typeof value === "string") return value;
    if (typeof value === "number") return `${key} ${value}`;
  }
  return undefined;
}
function waitCue(args: Record<string, unknown>) {
  const group = args.events ?? args.any ?? args.all;
  if (!Array.isArray(group)) return typeof args.timeout_ms === "number" ? `${args.timeout_ms} ms` : undefined;
  const names = group
    .slice(0, 3)
    .map((item) => Object.keys(item ?? {})[0])
    .join(", ");
  return args.mode === "all" || args.all ? `all: ${names}` : names;
}
function hint(tool: string, args: Record<string, unknown>) {
  const value = cue(tool, args);
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/g, " ");
  return text.length > 72 ? `${text.slice(0, 71)}…` : text || undefined;
}

// Results from parallel calls share an assistant entry. Read just the originating
// step for each recent batch, and match by call ID, not result order or name.
function actionHints(db: DatabaseSync, id: string, first: number) {
  const source = db.prepare(`SELECT seq, json_extract(entry,'$.message.content') AS content FROM entries
    WHERE trajectory_id=? AND role='assistant' AND seq>? AND seq<? ORDER BY seq DESC LIMIT 1`);
  type Call = { type: string; id: string; name: string; arguments?: Record<string, unknown> };
  let seq = Infinity;
  let calls: Call[] = [];
  return (result: number, tool: string, call: unknown) => {
    if (result <= seq) {
      const row = source.get(id, first, result);
      seq = Number(row?.seq ?? first);
      calls = JSON.parse(String(row?.content ?? "[]"));
    }
    const block = calls.find((b) => b.type === "toolCall" && b.id === call && b.name === tool);
    return block?.arguments && hint(tool, block.arguments);
  };
}

export function readTurn(db: DatabaseSync, id: string) {
  const row = db
    .prepare(`SELECT cast(r.id AS TEXT) AS runId,r.started_at AS startedAt,r.ended_at AS endedAt,
    c.outcome,CASE WHEN c.outcome='suspended' THEN CASE
      WHEN e.role='assistant' AND json_type(c.metadata,'$.message')='text' THEN 'replied'
      WHEN c.detail='Select armed.' AND json_type(c.metadata,'$.message') IS NULL THEN 'waiting'
    END END AS settled,r.start_seq AS first,coalesce(r.end_seq,9007199254740991) AS last
    FROM coordination_runs r LEFT JOIN run_completions c ON c.run_id=r.id
    LEFT JOIN entries e ON e.trajectory_id=r.trajectory_id AND e.seq=r.end_seq AND e.seq>r.start_seq
    WHERE r.trajectory_id=? ORDER BY r.id DESC LIMIT 1`)
    .get(id) as (Run & { first: number; last: number }) | undefined;
  if (!row) return null;
  const { first, last, ...run } = row;
  const preview = actionHints(db, id, first);
  const actions = db
    .prepare(`SELECT id,seq,at,tool,is_error,call_id FROM (${entryHeaders})
    WHERE trajectory_id=? AND role='toolResult' AND seq>? AND seq<=? ORDER BY seq DESC LIMIT 12`)
    .all(id, first, last)
    .map((r) => ({
      entry: String(r.id),
      seq: Number(r.seq),
      at: String(r.at),
      name: String(r.tool),
      error: !!r.is_error,
      hint: preview(Number(r.seq), String(r.tool), r.call_id),
    }))
    .reverse();
  const terminal = actions.at(-1);
  if (run.outcome === "suspended" && terminal?.seq === last && terminal.name === "yield" && !terminal.error)
    run.settled = "yielded";
  return {
    ...run,
    ...runWakes(db)(id, run.runId),
    ...steps(db, id, first, last),
    actions,
    ...mail(db, id, run, first, last),
  };
}
