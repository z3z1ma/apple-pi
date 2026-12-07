// One field that reaches every place and every operation the human has. It only calls existing operations and
// routes; a control that lives elsewhere is opened in its place through the URL (?open=<popover id>).
import { Fragment, useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState, Timeline } from "./api.ts";
import { openNeeds } from "./attention.ts";
import { startAgent, writeTo } from "./composer.tsx";
import { activity, stops, stopsAll, type Ring } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { roster } from "./rail.tsx";
import { Kbd, KEYS, KeyHint } from "./keys.tsx";
import { toggleEven } from "./layout.tsx";
import { go, paths, setParam, type Place } from "./route.ts";
import { openCheckpoint, stopAll, toggleTheme, When } from "./shell.tsx";
import type { ChosenEntry } from "./trajectory.tsx";
import "./palette.css";

type Binding = { keys: string[][]; does: string };
type Line = { id: string; group: string; label: string; hint?: string; op?: string; key?: Binding; mark?: string; ring?: Ring; needs?: boolean; stop?: boolean; at?: string; found?: [number, number]; times?: number; run: () => void };
type Hit = { agent: string | null; task: number | null; entry: string | null; at: string; field: string; role: string | null; line: number; text: string; offset: number; total: number };

// Every typed character must appear in the label, in order.
export const matches = (label: string, query: string) => {
  let at = 0;
  const text = label.toLowerCase();
  for (const c of query.toLowerCase().replace(/\s/g, "")) if ((at = text.indexOf(c, at) + 1) === 0) return false;
  return true;
};

const RECENT = "apple-pi-recent";
const recent = (): Record<string, number> => JSON.parse(localStorage.getItem(RECENT) ?? "{}");

// Opens a popover form of the page, anchored to the control that normally opens it.
function openForm(id: string) {
  const form = document.getElementById(id);
  if (!form) return false;
  const source = document.querySelector(`[popovertarget="${id}"]`);
  (form as any).showPopover(source ? { source } : undefined);
  return true;
}

// The popover a URL names in ?open= opens once its place has drawn it; the parameter is then consumed.
function useOpenParam(where: string) {
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("open");
    if (!id) return;
    const consume = () => {
      if (!openForm(id)) return false;
      const url = new URL(location.href);
      url.searchParams.delete("open");
      history.replaceState(null, "", url.pathname + url.search);
      return true;
    };
    if (consume()) return;
    const watch = new MutationObserver(() => consume() && watch.disconnect());
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [where]);
}

// The leaves of an entry a human reads as someone's words, a command or output; ids, models and the system prompt are not.
const FIELDS = ["text", "thinking", "content", "command", "message", "note", "goal", "query", "private_step", "stdout", "stderr"].map((f) => `'${f}'`).join(", ");
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Entries of every agent and messages on tasks that contain the text, newest first: where it matches, on which line,
// the text around it and how many match in all. In a command's result the recorded stream wins over the text the model
// was given, so the line number is the stream's. The host runs it read-only like any workspace_sql.
function searchSql(text: string, limit: number) {
  const like = `${literal(`%${text.replace(/[\\%_]/g, "\\$&")}%`)} ESCAPE '\\'`;
  return `WITH hits AS (
  SELECT t.name AS agent, NULL AS task, e.id AS entry, json_extract(e.entry, '$.timestamp') AS at, j.key AS field, e.role AS role, j.value AS text, min((j.key NOT IN ('stdout', 'stderr')) * 1000000 + j.id)
  FROM entries e JOIN trajectories t ON t.id = e.trajectory_id JOIN json_tree(e.entry) j
  WHERE e.entry LIKE ${like} AND coalesce(e.role, '') <> 'system' AND NOT (e.type = 'custom_message' AND json_extract(e.entry, '$.details.task') IS NOT NULL)
    AND j.type = 'text' AND j.key IN (${FIELDS}) AND j.value LIKE ${like}
  GROUP BY e.trajectory_id, e.seq
  UNION ALL
  SELECT NULL, m.task_id, NULL, m.created_at, 'message', NULL, m.body, NULL FROM messages m WHERE m.task_id IS NOT NULL AND m.body LIKE ${like}
), placed AS (SELECT *, instr(lower(text), lower(${literal(text)})) AS p FROM hits)
SELECT agent, task, entry, at, field, role,
  1 + length(substr(text, 1, p)) - length(replace(substr(text, 1, p), char(10), '')) AS line,
  substr(text, max(1, p - 160), 320 + ${text.length}) AS text, p - max(1, p - 160) AS offset, count(*) OVER () AS total
FROM placed ORDER BY at DESC LIMIT ${limit}`;
}
const PAGE = 50;

// The matched line out of the text around a hit, cut so the match is in view, and where the match sits in it.
function lineOf(hit: Hit, length: number): { text: string; found: [number, number] } {
  const start = hit.text.lastIndexOf("\n", hit.offset - 1) + 1;
  const end = hit.text.indexOf("\n", hit.offset + length);
  let text = hit.text.slice(start, end < 0 ? undefined : end);
  let at = hit.offset - start;
  if (at > 48) [text, at] = [`…${text.slice(at - 40)}`, 41];
  return { text, found: [at, at + length] };
}

const where = (hit: Hit) => (hit.field === "stdout" || hit.field === "stderr" ? `${hit.field} L${hit.line}` : hit.field === "command" ? "command" : hit.line > 1 ? `line ${hit.line}` : "");

// The output line a hit stands on, as the record reads it from ?line=: the stream when the host recorded one, and the line.
function outputLine(hit: Hit) {
  if (hit.field === "stdout" || hit.field === "stderr") return `${hit.field}:${hit.line}`;
  return hit.role === "toolResult" ? String(hit.line) : undefined;
}

// Runs one search at a time: a newer text cancels the query still running for an older one.
function useSearch(text: string, limit: number) {
  const [found, setFound] = useState<{ text: string; hits: Hit[]; error?: string }>({ text: "", hits: [] });
  useEffect(() => {
    if (!text) return setFound({ text, hits: [] });
    const abort = new AbortController();
    api.workspaceSql(searchSql(text, limit), abort.signal).then(
      (result) =>
        setFound(
          "error" in result
            ? { text, hits: [], error: result.error }
            : { text, hits: result.rows.map(([agent, task, entry, at, field, role, line, text, offset, total]) => ({ agent, task, entry, at, field, role, line, text, offset, total }) as Hit) },
        ),
      () => {},
    );
    return () => abort.abort();
  }, [text, limit]);
  return { ...found, total: found.hits[0]?.total ?? 0, searching: found.text !== text };
}

// What the model saw at an entry and, when the entry follows a stack edit, the inferences before and after it.
function stackAt(read: Timeline, trajectory: string, id: string) {
  const owner = read.trajectories.find((t) => t.name === trajectory);
  const entry = read.entries.find((e) => e.trajectory_id === owner?.id && e.id === id);
  if (!owner || !entry) return {};
  const mine = read.inferences.filter((i) => i.trajectory_id === owner.id);
  const version = read.stack_versions.find((v) => v.id === entry.stack_version_id);
  const edited = version && (version.origin === "edit" || version.origin === "rollback") ? version : undefined;
  const after = edited && mine.find((i) => i.stack_version_id === edited.id);
  return {
    saw: mine.findLast((i) => Date.parse(i.created_at) <= Date.parse(entry.at)),
    after,
    before: after && mine.findLast((i) => i.id < after.id && i.stack_version_id !== edited!.id),
  };
}

export function Palette({
  state,
  place,
  chosen,
  open,
  onClose,
  waiting,
}: {
  state?: HostState;
  place: Place;
  chosen: ChosenEntry | null;
  open: boolean;
  onClose: () => void;
  waiting: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"go" | "search">("go");
  const [active, setActive] = useState(0);
  const [pages, setPages] = useState(1);
  const [stack, setStack] = useState<ReturnType<typeof stackAt>>({});
  const current = place.view === "trajectory" ? place.name : null;
  const picked = chosen && chosen.trajectory === current ? chosen : null;
  useOpenParam(location.pathname + location.search);

  useEffect(() => {
    if (open) {
      if (!dialog.current!.open) dialog.current!.showModal();
      return;
    }
    if (dialog.current!.open) dialog.current!.close();
    setQuery("");
    setMode("go");
    setActive(0);
    setPages(1);
  }, [open]);

  useEffect(() => {
    setStack({});
    if (!open || !picked) return;
    let current = true;
    api.timeline().then((read) => current && setStack(stackAt(read, picked.trajectory, picked.id)), () => {});
    return () => void (current = false);
  }, [open, picked?.id]);

  const now = Date.now();
  const order = state ? roster(state.trajectories).map(({ t }) => t) : [];
  const doing = (name: string) => {
    const t = state!.trajectories.find((x) => x.name === name)!;
    return activity(state!, t, now);
  };
  const path = query.trim();
  const lines: Line[] = [
    ...(/^[~/.]/.test(path) ? [{ id: "file", group: "Go" as const, label: `Open file ${path}`, op: "file", run: () => setParam("panel", `file:${path}`) }] : []),
    { id: "floor", group: "Go", label: "Floor", run: () => go(paths.floor) },
    { id: "time", group: "Go", label: "Time", hint: "the whole session", run: () => go(paths.timeline()) },
    ...(waiting ? [{ id: "needs", group: "Go" as const, label: "Needs you", hint: `${waiting} waiting · oldest first`, key: KEYS.anywhere.needs, needs: true, run: () => openNeeds() }] : []),
    ...order.map((t) => {
      const { words, ring, needs } = doing(t.name);
      return { id: `go:${t.name}`, group: "Go" as const, label: t.name, hint: words, mark: t.name, ring, needs, run: () => go(paths.trajectory(t.name)) };
    }),
    ...(stack.saw ? [{ id: "saw", group: "Go" as const, label: `What it saw at #${picked!.seq}`, hint: `inference ${stack.saw.id}`, op: "stack", run: () => setParam("panel", `stack:${stack.saw!.id}`) }] : []),
    ...(state?.tasks.map((task) => ({ id: `task:${task.id}`, group: "Go" as const, label: `Task ${task.id}: ${task.goal}`, hint: task.status, run: () => go(paths.task(task.id)) })) ?? []),
    ...(state?.terminals.map((term) => ({ id: `term:${term.id}`, group: "Go" as const, label: `Terminal ${term.id.slice(0, 8)}`, hint: `opened by ${term.opened_by}`, run: () => go(paths.terminal(term.id)) })) ?? []),

    { id: "start", group: "Do", label: "Start an agent", op: "start", run: startAgent },
    ...order.map((t) => ({
      id: `write:${t.name}`,
      group: "Do" as const,
      label: `Write to ${t.name}`,
      op: "send",
      key: t.name === current ? KEYS.anywhere.write : undefined,
      mark: t.name,
      run: () => writeTo(t.name),
    })),
    ...(picked
      ? [
          { id: "fork", group: "Do" as const, label: `Fork ${picked.trajectory} from #${picked.seq}`, op: "fork", key: KEYS.record.fork, run: () => openForm("fork-form") },
          { id: "send-entry", group: "Do" as const, label: `Send #${picked.seq} to another agent`, op: "send", key: KEYS.record.send, run: () => openForm("send-form") },
        ]
      : []),
    ...(stack.before && stack.after
      ? [{ id: "compare", group: "Do" as const, label: `Compare the stack edit at #${picked!.seq}`, hint: `inference ${stack.before.id} → ${stack.after.id}`, op: "compare", run: () => setParam("panel", `compare:${stack.before!.id}:${stack.after!.id}`) }]
      : []),
    ...order.map((t) => ({ id: `model:${t.name}`, group: "Do" as const, label: `Model for ${t.name}`, hint: `${t.model} · effort ${t.effort}`, op: "model", mark: t.name, run: () => go(`${paths.trajectory(t.name)}?open=model-form`) })),
    ...order.map((t) => ({
      id: `stop:${t.name}`,
      group: "Do" as const,
      label: `Stop ${t.name}`,
      hint: stops(state!, t.name),
      op: "stop",
      key: t.name === current ? KEYS.anywhere.stop : undefined,
      mark: t.name,
      stop: true,
      run: () => api.stopTrajectory(t.name),
    })),
    ...(state ? [{ id: "stop-all", group: "Do" as const, label: "Stop all", hint: stopsAll(state), op: "stop", stop: true, run: () => void stopAll(state) }] : []),
    { id: "task", group: "Do", label: "Create a task", op: "create_task", run: () => openForm("new-task") },
    { id: "checkpoint", group: "Do", label: "Write a checkpoint", op: "checkpoint", run: openCheckpoint },
    { id: "theme", group: "Do", label: "Light or dark theme", op: "theme", run: toggleTheme },
    ...(new URLSearchParams(location.search).has("panel") ? [{ id: "even", group: "Do" as const, label: "Side panel: share the page evenly, or back", op: "layout", run: toggleEven }] : []),
    { id: "search", group: "Do", label: path ? `Search every record for “${path}”` : "Search every record", key: KEYS.palette.search, run: () => setMode("search") },
  ];
  const search = useSearch(mode === "search" ? path : "", PAGE * pages);
  const used = recent();
  const groups = [...new Set(search.hits.map((hit) => hit.agent ?? `Task ${hit.task}`))];
  const older = search.total - search.hits.length;
  const collapsed = new Map<string, Line>();
  for (const [i, hit] of search.hits.entries()) {
    const { text, found } = lineOf(hit, path.length);
    const group = hit.agent ?? `Task ${hit.task}`;
    const same = collapsed.get(`${group}\n${text}`);
    if (same) {
      same.times = (same.times ?? 1) + 1;
      continue;
    }
    const run = () => (hit.agent ? go(paths.trajectory(hit.agent, hit.entry!, outputLine(hit))) : go(paths.task(hit.task!)));
    collapsed.set(`${group}\n${text}`, { id: `hit:${i}`, group, mark: hit.agent ?? undefined, label: text, found, hint: where(hit), at: hit.at, run });
  }
  const shown: Line[] =
    mode === "search"
      ? [
          ...[...collapsed.values()].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)),
          ...(older > 0 ? [{ id: "more", group: "", label: `${older} older ${older === 1 ? "match" : "matches"} · show more`, run: () => setPages((n) => n + 1) }] : []),
        ]
      : lines
          .filter((line) => line.id === "search" || matches(line.label, query))
          .map((line, i) => ({ line, i }))
          .sort((a, b) => (a.line.group === b.line.group ? (used[b.line.id] ?? 0) - (used[a.line.id] ?? 0) || a.i - b.i : a.line.group === "Go" ? -1 : 1))
          .map(({ line }) => line);
  const at = Math.min(active, shown.length - 1);

  function run(line: Line | undefined) {
    if (!line) return;
    if (line.id === "search") return (setMode("search"), setActive(0));
    if (line.id === "more") return line.run();
    if (mode === "go") localStorage.setItem(RECENT, JSON.stringify({ ...recent(), [line.id]: Date.now() }));
    onClose();
    requestAnimationFrame(line.run);
  }

  return (
    <dialog ref={dialog} className="palette" data-mode={mode} aria-label="Go to or do anything" onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()}>
      <div className="palette-head">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
        {mode === "search" && <span className="scope">Search</span>}
        <input
          className="palette-field"
          value={query}
          autoFocus
          placeholder={mode === "search" ? "Words, commands and output of every agent, and task messages" : "Go to an agent, task, terminal or file; start, send, fork, stop…"}
          aria-label={mode === "search" ? "Search every record" : "Go to or do"}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-lines"
          aria-activedescendant={shown.length ? `palette-line-${at}` : undefined}
          onChange={(e) => (setQuery(e.target.value), setActive(0), setPages(1))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(shown[at]);
            } else if (e.key === "Tab" && mode === "go" && !e.shiftKey) {
              e.preventDefault();
              setMode("search");
              setActive(0);
            } else if (mode === "search" && (e.key === "Escape" || (e.key === "Backspace" && !query))) {
              e.preventDefault();
              setMode("go");
              setActive(0);
            }
          }}
        />
        <Kbd of={KEYS.anywhere.close} />
      </div>
      {mode === "search" && (
        <p className="palette-status" role="status">
          {!path
            ? "Type to search every agent's words, commands and output, and task messages."
            : search.searching
              ? "searching"
              : search.error
                ? `The host refused the search: ${search.error}`
                : search.total === 0
                  ? `nothing found for “${path}”`
                  : `${search.total} ${search.total === 1 ? "entry" : "entries"} · ${groups.length}${older > 0 ? "+" : ""} ${groups.length === 1 && older === 0 ? "place" : "places"} · newest first`}
        </p>
      )}
      <ul id="palette-lines" role="listbox" className="palette-lines">
        {mode === "go" && shown.length === 0 && <li className="empty">Nothing matches. A path that starts with / opens as a file.</li>}
        {shown.map((line, i) => (
          <Fragment key={line.id}>
            {line.group && line.group !== shown[i - 1]?.group && (
              <li role="presentation" className={`label group-h${mode === "search" ? " place" : ""}`} data-agent={mode === "search" ? line.mark : undefined}>
                {mode === "search" && line.mark && <Mark state={state} name={line.mark} size="xs" />}
                {line.group === "Go" ? "Go to" : line.group}
              </li>
            )}
            <li id={`palette-line-${i}`} role="option" aria-selected={i === at} data-line={line.id} className={line.stop ? "stopping" : line.id === "more" ? "more" : ""} onMouseMove={() => setActive(i)} onClick={() => run(line)}>
              {mode === "go" && (line.mark ? <Mark state={state} name={line.mark} size="xs" ring={line.ring} needs={line.needs} /> : <span className={`glyph${line.needs ? " needs" : ""}`} />)}
              {line.found ? (
                <span className="what found">
                  {line.label.slice(0, line.found[0])}
                  <mark>{line.label.slice(...line.found)}</mark>
                  {line.label.slice(line.found[1])}
                </span>
              ) : (
                <span className="what">{line.label}</span>
              )}
              {line.hint && <span className={`hint${line.needs ? " attn-fact" : ""}`}>{line.hint}</span>}
              {line.times && <span className="times">{line.times} times</span>}
              {line.op && <span className="op">{line.op}</span>}
              {line.at && <When at={line.at} />}
              {line.key && <Kbd of={line.key} />}
            </li>
          </Fragment>
        ))}
      </ul>
      <p className="palette-keys">
        <KeyHint of={KEYS.palette.choose} /> · <KeyHint of={mode === "go" ? KEYS.palette.run : KEYS.palette.open} /> · <KeyHint of={mode === "go" ? KEYS.palette.search : KEYS.palette.back} />
        {mode === "go" && <span className="note">recent first</span>}
      </p>
    </dialog>
  );
}
