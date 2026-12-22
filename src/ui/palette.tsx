import { useDesktopTabs } from "./desktop-driver.ts";
import { localBrowser } from "./local-browser.tsx";
import { session, canReadUnderstanding } from "./identity.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { machines } from "./remote-rail.tsx";
import { useDirectory } from "./remote-directory.tsx";
import { chooseMachine } from "./remote-start.tsx";
import { projectDestination, projectPath, useViewRoot } from "./view-root.ts";
import { personalKey } from "./identity.ts";
// One field that reaches every place and every operation the human has. It only calls existing operations and
// routes; a control that lives elsewhere is opened in its place through the URL (?open=<popover id>).
import { Fragment, type KeyboardEvent as ReactKeyboardEvent, useContext, useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import type { HostState, Instrument } from "./api.ts";
import { isArchived, openNeeds, useTiers, type Need, type Tiers } from "./attention.ts";
import { releaseComposer } from "./composer-anchor.tsx";
import { choosePrompt, startAgentIn, writeTo } from "./composer.tsx";
import { listDrafts } from "./drafts.ts";
import { activity, indexOf, stops, stopsAll, type Ring } from "./facts.ts";
import {
  CatchUpGlyph,
  FloorGlyph,
  TimeGlyph,
  TasksGlyph,
  NucleusGlyph,
  DecisionsGlyph,
  ObservationsGlyph,
  SupervisorGlyph,
  CodebaseGlyph,
  GitGlyph,
  SideGlyph,
  ReopenGlyph,
  Mark,
  viewTitle,
} from "./marks.tsx";
import { openPlace, openView, Workspace } from "./instruments.tsx";
import { searchAgents } from "./agent-search.ts";
import { roster } from "./rail.tsx";
import { Kbd, KEYS } from "./keys.tsx";
import { toggleEven } from "./layout.tsx";
import { decodePreference, numberMap } from "./preferences.ts";
import { usePromptRoot, usePrompts } from "./prompts.ts";
import { writeRoute, go, chooseSplit, openSplit, paths, reopenSide, setParam, type Place } from "./route.ts";
import { isDark, toggleTheme, When } from "./shell.tsx";
import { paletteId } from "../core/desktop-preferences.ts";
import { palettes } from "./palettes.ts";
import { openSettings, setPalette } from "./settings.tsx";
import { pane } from "./pane.ts";
import { openBrowser } from "./browser.tsx";
import { openTerminal } from "./terminal.tsx";
import type { ChosenEntry } from "./trajectory.tsx";
import { useGrowing } from "./windowing.ts";
import { searchableFields, searchLike, searchPhrase } from "./record-find-model.ts";
import "./palette.css";

type Binding = { keys: string[][]; does: string };
type Line = {
  id: string;
  group: string;
  label: string;
  sub?: string | undefined;
  alias?: string;
  spellNames?: string[];
  hint?: string | undefined;
  key?: Binding | undefined;
  ended?: boolean;
  mark?: string | undefined;
  ring?: Ring;
  needs?: boolean;
  stop?: boolean;
  at?: string;
  found?: [number, number];
  times?: number;
  run: () => void;
};
// address: the agent's name, or a retired agent's id.
type Hit = {
  agent: string | null;
  task: number | null;
  entry: string | null;
  at: string;
  field: string;
  role: string | null;
  line: number;
  text: string;
  offset: number;
  total: number;
  address: string | null;
};

// Every typed character must appear in the label, in order.
const matches = (label: string, query: string) => {
  let at = 0;
  const text = label.toLowerCase();
  for (const c of query.toLowerCase().replace(/\s/g, "")) if ((at = text.indexOf(c, at) + 1) === 0) return false;
  return true;
};

// How well a label answers the query: it starts with it, holds it whole, or holds its characters apart.
const fit = (label: string, query: string) => {
  const at = label.toLowerCase().indexOf(query.toLowerCase().trim());
  return at === 0 ? 0 : at > 0 ? 1 : 2;
};

function focusComposer() {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("form.composer textarea")?.focus());
}

const RECENT = "apple-pi-recent";
const recent = (): Record<string, number> => decodePreference(localStorage.getItem(personalKey(RECENT)), numberMap, {});

// Opens a popover form of the page, anchored to the control that normally opens it.
function openForm(id: string) {
  const form = document.getElementById(id);
  if (!form) return false;
  const source = document.querySelector(`[popovertarget="${id}"]`);
  (form as any).showPopover(source ? { source } : undefined);
  return true;
}

// Acts on the chosen entry as its own key does, so the entry's form knows which entry it is for.
function pressOnChosen({ keys }: { keys: string[][] }) {
  const key = keys[0]?.[0] ?? "";
  return () =>
    void document
      .querySelector("article.entry.chosen")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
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
      writeRoute(url, true);
      return true;
    };
    if (consume()) return;
    const watch = new MutationObserver(() => consume() && watch.disconnect());
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [where]);
}

// The leaves of an entry a human reads as someone's words, a command or output; ids, models and the system prompt are not.
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Entries of every agent and messages on tasks that contain the text, newest first: where it matches, on which line,
// the text around it and how many match in all. In a command's result the recorded stream wins over the text the model
// was given, so the line number is the stream's. The host runs it read-only like any introspect.
function searchSql(text: string, limit: number) {
  const like = `${literal(searchLike(text))} ESCAPE '\\'`;
  // The host's word index finds the entries, newest first; only those are read to place the match.
  const words = literal(searchPhrase(text));
  return `WITH found AS (SELECT rowid FROM entry_text WHERE entry_text MATCH ${words} ORDER BY rowid DESC LIMIT ${limit}), hits AS (
  SELECT t.name AS agent, NULL AS task, e.id AS entry, json_extract(e.entry, '$.timestamp') AS at, j.key AS field, e.role AS role, j.value AS text, IIF(t.retired_at IS NULL, t.name, t.id) AS address, min((j.key NOT IN ('stdout', 'stderr')) * 1000000 + j.id)
  FROM found f JOIN entries e ON e.rowid = f.rowid JOIN trajectories t ON t.id = e.trajectory_id JOIN json_tree(e.entry) j
  WHERE j.type = 'text' AND j.key IN (${searchableFields}) AND j.value LIKE ${like}
  GROUP BY e.trajectory_id, e.seq
  UNION ALL
  SELECT NULL, m.task_id, NULL, m.created_at, 'message', NULL, m.body, NULL, NULL FROM messages m WHERE m.task_id IS NOT NULL AND m.body LIKE ${like}
), placed AS (SELECT *, instr(lower(text), lower(${literal(text)})) AS p FROM hits)
SELECT agent, task, entry, at, field, role,
  1 + length(substr(text, 1, p)) - length(replace(substr(text, 1, p), char(10), '')) AS line,
  substr(text, max(1, p - 160), 320 + ${text.length}) AS text, p - max(1, p - 160) AS offset, (SELECT count(*) FROM entry_text WHERE entry_text MATCH ${words}) + sum(task IS NOT NULL) OVER () AS total, address
FROM placed ORDER BY at DESC LIMIT ${limit}`;
}
const GROUPS = ["Go", "Machines", "Drafts", "Spells", "Do"];
const words = ({ label, sub, alias }: Line) => (sub || alias ? `${label} ${sub ?? alias}` : label);

// The matched line out of the text around a hit, cut so the match is in view, and where the match sits in it.
function lineOf(hit: Hit, length: number): { text: string; found: [number, number] } {
  const start = hit.text.lastIndexOf("\n", hit.offset - 1) + 1;
  const end = hit.text.indexOf("\n", hit.offset + length);
  let text = hit.text.slice(start, end < 0 ? undefined : end);
  let at = hit.offset - start;
  if (at > 48) [text, at] = [`…${text.slice(at - 40)}`, 41];
  return { text, found: [at, at + length] };
}

const where = (hit: Hit) =>
  hit.field === "stdout" || hit.field === "stderr"
    ? `${hit.field} L${hit.line}`
    : hit.field === "command"
      ? "command"
      : hit.line > 1
        ? `line ${hit.line}`
        : "";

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
    api.introspect(searchSql(text, limit), abort.signal).then(
      (result) =>
        setFound(
          "error" in result
            ? { text, hits: [], error: result.error }
            : {
                text,
                hits: result.rows.map(
                  ([agent, task, entry, at, field, role, line, text, offset, total, address]) =>
                    ({ agent, task, entry, at, field, role, line, text, offset, total, address }) as Hit,
                ),
              },
        ),
      () => {},
    );
    return () => abort.abort();
  }, [text, limit]);
  if (found.text !== text) return { text, hits: [], total: 0, searching: true };
  return { ...found, total: found.hits[0]?.total ?? 0, searching: false };
}

// The lines a query finds for the text, read again as the text changes.
function useQueried(text: string, query: string, params: unknown[], line: (row: any[]) => Line) {
  const [found, setFound] = useState<Line[]>([]);
  useEffect(() => {
    setFound([]);
    if (!text) return;
    const abort = new AbortController();
    api.introspect(query, abort.signal, params).then(
      (result) => void ("error" in result || setFound(result.rows.map(line))),
      () => {},
    );
    return () => abort.abort();
  }, [text]);
  return found;
}

// Retired agents whose name or purpose holds the text, latest retired first.
const useRetired = (text: string, navigate: typeof go) =>
  useQueried(
    text,
    "SELECT id, name, purpose, retired_at FROM trajectories WHERE retired_at IS NOT NULL AND (name LIKE ?1 OR purpose LIKE ?1) ORDER BY retired_at DESC LIMIT ?2",
    [`%${text}%`, api.PAGE],
    ([id, name, purpose, at]) => ({
      id: `retired:${id}`,
      group: "Go",
      label: name,
      sub: purpose ?? undefined,
      hint: `retired ${at.slice(0, 10)}`,
      ended: true,
      run: () => navigate(paths.trajectory(id)),
    }),
  );

// Ended terminals whose line holds the text's characters in order, as matches reads it, latest ended first.
const useEndedTerminals = (text: string, navigate: typeof go) =>
  useQueried(
    text,
    `SELECT x.id, 'Terminal ' || coalesce(t.name, 'human') || ' · ' || x.cwd AS label, x.ended_at FROM terminals x LEFT JOIN trajectories t ON t.id = x.opened_by
     WHERE x.ended_at IS NOT NULL AND label LIKE ?1 ESCAPE '\\' ORDER BY x.ended_at DESC LIMIT ?2`,
    [`%${Array.from(text.replace(/\s/g, ""), (c) => c.replace(/[\\%_]/g, "\\$&")).join("%")}%`, api.PAGE],
    ([id, label, at]) => ({
      id: `term:${id}`,
      group: "Go",
      label,
      hint: `ended ${at.slice(0, 10)}`,
      ended: true,
      run: () => navigate(paths.terminal(id)),
    }),
  );

// What the model saw at an entry and, when the entry follows a stack edit, the inferences before and after it.
// What the model saw at an entry, and the inferences around the stack edit it was recorded under.
async function stackAt(trajectory: string, id: string) {
  const [entries, inferences, edits] = await Promise.all([
    api.entriesWindow(trajectory, { around: id }),
    api.inferences(trajectory),
    api.stackEdits(trajectory),
  ]);
  const entry = entries.find((e) => e.entry.id === id);
  if (!entry) return {};
  const edit = edits.find((v) => v.id === entry.stack_version_id);
  return {
    saw: inferences.findLast((i) => Date.parse(i.created_at) <= Date.parse(entry.entry.timestamp)),
    after: inferences.find((i) => i.id === edit?.after),
    before: inferences.find((i) => i.id === edit?.before),
  };
}

type Stack = Awaited<ReturnType<typeof stackAt>>;
type Order = ReturnType<typeof roster>[number]["t"][];
type TaskView = Instrument & { task: number };

function reopenDraft(kind: string, value: string) {
  releaseComposer();
  if (kind === "agent") return writeTo(value);
  if (kind === "codebase" || kind === "changes") go(`${paths[kind]}?${value}`);
  else go(kind === "task" ? paths.task(Number(value)) : paths.floor);
  focusComposer();
}

function draftLines(open: boolean): Line[] {
  return open
    ? listDrafts().map(({ context, draft }): Line => {
        const colon = context.indexOf(":");
        const kind = colon < 0 ? context : context.slice(0, colon);
        const value = context.slice(colon + 1);
        const to =
          kind === "agent"
            ? value
            : kind === "task"
              ? `task ${value}`
              : draft.fresh
                ? "a new agent"
                : draft.to.join(" + ") || "the floor";
        const run = () => reopenDraft(kind, value);
        return {
          id: `draft:${context}`,
          group: "Drafts",
          label: `Draft to ${to}`,
          hint: [draft.text.replace(/\s+/g, " "), ...draft.attachments.map((file) => file.name)]
            .filter(Boolean)
            .join(" · "),
          mark: kind === "agent" ? value : undefined,
          run,
        };
      })
    : [];
}
function contextLines(picked: ChosenEntry | null, stack: Stack): Line[] {
  return stack.saw
    ? [
        {
          id: "saw",
          group: "Go" as const,
          label: `Context at #${picked!.seq}`,
          hint: `inference ${stack.saw.id}`,
          run: () => setParam("panel", `stack:${stack.saw!.id}`),
        },
      ]
    : [];
}
function compareLines(picked: ChosenEntry | null, stack: Stack): Line[] {
  return stack.before && stack.after
    ? [
        {
          id: "compare",
          group: "Do" as const,
          label: `Compare the stack edit at #${picked!.seq}`,
          hint: `inference ${stack.before.id} → ${stack.after.id}`,
          run: () => setParam("panel", `compare:${stack.before!.id}:${stack.after!.id}`),
        },
      ]
    : [];
}
function splitLines(split: boolean, home: string): Line[] {
  const lines: Line[] = [];
  if (!split)
    lines.push(
      { id: "side-views", group: "Go", label: "Split right", alias: "Side views", run: chooseSplit },
      { id: "side-reopen", group: "Go", label: "Reopen closed tab", alias: "Reopen closed side view", run: reopenSide },
    );
  if (session()?.person.role === "member") return lines;
  const navigate = split ? openSplit : go;
  if (split)
    lines.push({
      id: "new-terminal",
      group: "Go",
      label: "New terminal",
      run: async () => {
        const id = await openTerminal(home);
        if (id) openSplit(paths.terminal(id));
      },
    });
  lines.push({
    id: "new-browser",
    group: "Go",
    label: localBrowser ? "Open browser" : "New browser",
    alias: localBrowser ? "New browser" : "Open Chrome",
    run: async () => {
      const id = await openBrowser();
      if (id) navigate(paths.browser(id));
    },
  });
  return lines;
}
function sessionLines(state: HostState | undefined, navigate: (path: string) => void): Line[] {
  if (!state) return [];
  return [
    ...state.terminals.map((term) => ({
      id: `term:${term.id}`,
      group: "Go" as const,
      label: `Terminal ${term.opened_by} · ${term.foreground}`,
      hint: term.id.slice(0, 8),
      mark: state.trajectories.some((t) => t.name === term.opened_by) ? term.opened_by : undefined,
      run: () => navigate(paths.terminal(term.id)),
    })),
    ...(state.browsers?.map((b) => ({
      id: `browser:${b.id}`,
      group: "Go" as const,
      label: `Browser ${b.opened_by} · ${b.title || b.url}`,
      hint: b.id.slice(0, b.id.startsWith("native-") ? 15 : 8),
      mark: state.trajectories.some((t) => t.name === b.opened_by) ? b.opened_by : undefined,
      run: () => navigate(paths.browser(b.id)),
    })) ?? []),
  ];
}
function placeLines(state: HostState | undefined, views: TaskView[], split: boolean): Line[] {
  const navigate = split ? openSplit : go;
  return [
    ...(state?.tasks.map((task) => ({
      id: `task:${task.id}`,
      group: "Go" as const,
      label: `Task ${task.id}: ${task.title}`,
      hint: task.status,
      ended: task.status === "closed",
      run: () => navigate(paths.task(task.id)),
    })) ?? []),
    ...views.map((v) => {
      const task = state?.tasks.find((t) => t.id === v.task);
      return {
        id: `view:${v.path}`,
        group: "Go" as const,
        label: viewTitle(v.path),
        hint: `task ${v.task}`,
        ended: task?.status === "closed",
        run: () => (split ? openSplit(paths.task(v.task, v.path)) : openView(v.task, v.path)),
      };
    }),
    ...(state?.views.map((v) => ({
      id: `view:${v.path}`,
      group: "Go" as const,
      label: viewTitle(v.path),
      hint: v.agent,
      run: () => (split ? openSplit(paths.place(v.agent, v.path)) : openPlace(v.agent, v.path)),
    })) ?? []),
    ...sessionLines(state, navigate),
    ...(state?.commands.map((c) => ({
      id: `cmd:${c.id}`,
      group: "Go" as const,
      label: `${c.trajectory} $ ${c.command.split("\n")[0]}`,
      hint: c.state,
      mark: c.trajectory,
      run: () => navigate(paths.trajectory(c.trajectory)),
    })) ?? []),
  ];
}
function recordLines(navigate: (path: string) => void): Line[] {
  return [
    ...(canReadUnderstanding()
      ? [
          {
            id: "supervisor",
            group: "Go" as const,
            label: "Supervisor",
            hint: "Reports and activity",
            run: () => navigate(paths.supervisor()),
          },
        ]
      : []),
    { id: "observations", group: "Go", label: "Observations", run: () => navigate(paths.observations()) },
  ];
}

function goLines(
  state: HostState | undefined,
  order: Order,
  path: string,
  waiting: number,
  picked: ChosenEntry | null,
  stack: Stack,
  views: TaskView[],
  tiers: Tiers | null,
  split: boolean,
  root: string,
): Line[] {
  const navigate = split ? openSplit : go;
  const now = Date.now();
  const doing = (name: string) => activity(state!, indexOf(state!).byName.get(name)!, now);
  return [
    ...(!split && /^[~/.]/.test(path)
      ? [
          {
            id: "file",
            group: "Go" as const,
            label: `Open file ${path}`,
            run: () => setParam("panel", `file:${path.startsWith(".") ? `${root}/${path}` : path}`),
          },
        ]
      : []),
    { id: "catchUp", group: "Go", label: "Catch up", hint: "Results · Needs you", run: () => navigate(paths.catchUp) },
    { id: "floor", group: "Go", label: "Floor", run: () => navigate(paths.floor) },
    { id: "nucleus", group: "Go", label: "Nucleus", run: () => navigate(paths.nucleus()) },
    {
      id: "codebase",
      group: "Go",
      label: "Codebase",
      sub: "Explore and edit files",
      run: () => navigate(projectPath(paths.codebase, projectDestination(root))),
    },
    {
      id: "git-changes",
      group: "Go",
      label: "Git changes",
      sub: "Workspace changes",
      run: () => navigate(projectPath(paths.changes, projectDestination(root))),
    },
    ...splitLines(split, state?.home ?? root),
    { id: "time", group: "Go", label: "Time", run: () => navigate(paths.timeline()) },
    {
      id: "tasks",
      group: "Go",
      label: "Tasks",
      key: split ? undefined : KEYS.anywhere.tasks,
      run: () => navigate(paths.tasks),
    },
    { id: "decisions", group: "Go", label: "Decisions", run: () => navigate(paths.decisions) },
    ...recordLines(navigate),
    ...(!split && waiting
      ? [
          {
            id: "needs",
            group: "Go" as const,
            label: "Needs you",
            hint: String(waiting),
            key: KEYS.anywhere.needs,
            needs: true,
            run: () => openNeeds(),
          },
        ]
      : []),
    ...order.map((t) => {
      const { words, ring, needs } = doing(t.name);
      const purpose = (t as { purpose?: string | null }).purpose ?? undefined;
      return {
        id: `go:${t.name}`,
        group: "Go" as const,
        label: t.name,
        sub: purpose,
        hint: tiers && isArchived(tiers, t) ? `on leave · ${words}` : words,
        mark: t.name,
        ring,
        needs,
        run: () => navigate(paths.trajectory(t.name)),
      };
    }),
    ...(split ? [] : contextLines(picked, stack)),
    ...placeLines(state, views, split),
  ];
}
function agentControlLines(state: HostState | undefined, order: Order, current: string | null): Line[] {
  const working = (name: string) =>
    state!.trajectories.some((t) => t.name === name && t.state === "running") ||
    state!.commands.some((c) => c.trajectory === name);
  return [
    ...(state
      ? [
          {
            id: "stop-all",
            group: "Do" as const,
            label: state.network ? `Stop all on ${state.host.hostname}` : "Stop all",
            hint: stopsAll(state),
            stop: true,
            run: () => void api.stopAll(),
          },
        ]
      : []),
    ...order
      .filter((t) => working(t.name))
      .map((t) => ({
        id: `stop:${t.name}`,
        group: "Do" as const,
        label: `Stop ${t.name}`,
        hint: stops(state!, t.name),
        key: t.name === current ? KEYS.anywhere.stop : undefined,
        mark: t.name,
        stop: true,
        run: () => api.stopTrajectory(t.name),
      })),
    ...order.map((t) => ({
      id: `model:${t.name}`,
      group: "Do" as const,
      label: `Model for ${t.name}`,
      hint: `${(t.model ?? state!.model).split("/").pop()} · effort ${t.effort ?? "default"}`,
      mark: t.name,
      run: () => go(`${paths.trajectory(t.name)}?open=model-form`),
    })),
  ];
}
function extensionLines(
  state: HostState | undefined,
  path: string,
  workspace: React.ContextType<typeof Workspace>,
): Line[] {
  return (state?.extensions ?? [])
    .filter((e) => e.kind === "operation" && e.state !== "refused")
    .map((e) => {
      const typed = path.startsWith(`${e.name} `) ? path.slice(e.name.length + 1) : "";
      const params = (() => {
        try {
          return typed ? JSON.parse(typed) : {};
        } catch {
          return null;
        }
      })();
      return {
        id: `made:${e.name}`,
        group: "Do" as const,
        label: `${e.name}${typed ? ` ${typed}` : ""}`,
        hint: e.owner ?? undefined,
        mark: e.owner ?? undefined,
        run: () =>
          params && workspace.propose({ task: null, path: e.path, revision: e.revision, operation: e.name, params }),
      };
    });
}
function themeLines(path: string, open: boolean): Line[] {
  return [
    { id: "themes", group: "Do", label: "Choose color theme…", run: pane?.settings ?? openSettings },
    ...(path.length >= 3 && !pane
      ? paletteId.options.map((id) => ({
          id: `theme:${id}`,
          group: "Do" as const,
          label: `Use theme ${palettes[id].name}`,
          alias: id.replaceAll("-", " "),
          run: () => setPalette(id),
        }))
      : []),
    { id: "theme", group: "Do", label: open && isDark() ? "Light theme" : "Dark theme", run: toggleTheme },
  ];
}

function doLines(
  suggested: string,
  state: HostState | undefined,
  order: Order,
  current: string | null,
  picked: ChosenEntry | null,
  stack: Stack,
  path: string,
  open: boolean,
  workspace: React.ContextType<typeof Workspace>,
  search: () => void,
): Line[] {
  return [
    {
      id: "start",
      group: "Do",
      label: "Start an agent",
      run: () => (state?.network ? chooseMachine(() => startAgentIn({ suggested })) : startAgentIn({ suggested })),
    },
    ...searchAgents(open ? order : [], path.replace(/^write(?: to)?(?: |$)/i, ""), suggested).map(({ agent: t }) => ({
      id: `write:${t.name}`,
      group: "Do" as const,
      label: `Write to ${t.name}`,
      key: t.name === current ? KEYS.anywhere.write : undefined,
      mark: t.name,
      run: () => writeTo(t.name),
    })),
    ...(picked
      ? [
          {
            id: "fork",
            group: "Do" as const,
            label: `Fork ${picked.trajectory} from #${picked.seq}`,
            key: KEYS.record.fork,
            run: pressOnChosen(KEYS.record.fork),
          },
          {
            id: "send-entry",
            group: "Do" as const,
            label: `Send #${picked.seq} to another agent`,
            key: KEYS.record.send,
            run: pressOnChosen(KEYS.record.send),
          },
        ]
      : []),
    ...compareLines(picked, stack),
    ...agentControlLines(state, order, current),
    ...extensionLines(state, path, workspace),
    { id: "settings", group: "Do", label: "Settings", run: pane?.settings ?? openSettings },
    ...themeLines(path, open),
    ...(new URLSearchParams(location.search).has("panel")
      ? [{ id: "even", group: "Do" as const, label: "Split the page evenly with the panel", run: toggleEven }]
      : []),
    {
      id: "search",
      group: "Do",
      label: path ? `Search every record for “${path}”` : "Search every record",
      key: KEYS.palette.search,
      run: search,
    },
  ];
}
function searchLines(hits: Hit[], path: string, groups: string[], older: number, more: () => void): Line[] {
  const collapsed = new Map<string, Line>();
  for (const [i, hit] of hits.entries()) {
    const { text, found } = lineOf(hit, path.length);
    const group = hit.agent ?? `Task ${hit.task}`;
    const same = collapsed.get(`${group}\n${text}`);
    if (same) {
      same.times = (same.times ?? 1) + 1;
      continue;
    }
    const run = () =>
      hit.address ? go(paths.trajectory(hit.address, hit.entry!, outputLine(hit))) : go(paths.task(hit.task!));
    collapsed.set(`${group}\n${text}`, {
      id: `hit:${i}`,
      group,
      mark: hit.agent ?? undefined,
      label: text,
      found,
      hint: where(hit),
      at: hit.at,
      run,
    });
  }
  return [
    ...[...collapsed.values()].sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group)),
    ...(older > 0
      ? [
          {
            id: "more",
            group: "",
            label: `${older} older ${older === 1 ? "match" : "matches"} · show more`,
            run: more,
          },
        ]
      : []),
  ];
}
function lineFit(line: Line, query: string) {
  if (line.id === "search") return 3;
  const score = Math.min(fit(line.label, query), fit(words(line), query) + 1);
  if (!line.spellNames) return score;
  const exact = query.toLowerCase().trim().replace(/^\//, "");
  if (line.spellNames.some((name) => name.toLowerCase() === `/${exact}`)) return 0;
  return Math.min(score, ...line.spellNames.map((name) => fit(name, query)));
}

function rankedLines(lines: Line[], query: string, path: string, used: Record<string, number>): Line[] {
  return lines
    .filter(
      (line) =>
        line.id === "search" || matches(words(line), query) || line.spellNames?.some((name) => matches(name, query)),
    )
    .map((line, i) => ({
      line,
      i,
      fit: lineFit(line, query),
      group: GROUPS.indexOf(line.group),
    }))
    .sort(
      (a, b) =>
        a.fit - b.fit ||
        Number(a.line.ended ?? 0) - Number(b.line.ended ?? 0) ||
        a.group - b.group ||
        (path ? 0 : (used[b.line.id] ?? 0) - (used[a.line.id] ?? 0)) ||
        a.i - b.i,
    )
    .map(({ line }) => line);
}
type Mode = "go" | "search" | "split";
function exitsSearch(key: string, query: string) {
  return key === "Escape" || (key === "Backspace" && !query);
}
function keyDown(
  e: ReactKeyboardEvent<HTMLInputElement>,
  mode: Mode,
  query: string,
  shown: Line[],
  at: number,
  setActive: (i: number) => void,
  setMode: (mode: Mode) => void,
  run: (line: Line | undefined) => void,
) {
  switch (e.key) {
    case "ArrowDown":
    case "ArrowUp":
      e.preventDefault();
      setActive((at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
      return;
    case "Enter":
      e.preventDefault();
      run(shown[at]);
      return;
    case "Tab":
      if (mode !== "go" || e.shiftKey) return;
      e.preventDefault();
      setMode("search");
      setActive(0);
      return;
    default:
      if (mode === "search" && exitsSearch(e.key, query)) {
        e.preventDefault();
        setMode("go");
        setActive(0);
      }
  }
}
function SearchStatus({
  search,
  groups,
  older,
}: {
  search: ReturnType<typeof useSearch>;
  groups: string[];
  older: number;
}) {
  return (
    <p className="palette-status" role="status">
      {search.searching
        ? "searching"
        : search.error
          ? search.error
          : search.total === 0
            ? "nothing found"
            : `${search.total} ${search.total === 1 ? "entry" : "entries"} · ${groups.length}${older > 0 ? "+" : ""} ${groups.length === 1 && older === 0 ? "place" : "places"}`}
    </p>
  );
}
function lineClass(line: Line) {
  return line.stop ? "stopping" : line.id === "more" ? "more" : line.ended ? "ended" : "";
}
const placeGlyphs = new Map([
  ["nucleus", NucleusGlyph],
  ["catchUp", CatchUpGlyph],
  ["floor", FloorGlyph],
  ["time", TimeGlyph],
  ["tasks", TasksGlyph],
  ["decisions", DecisionsGlyph],
  ["observations", ObservationsGlyph],
  ["supervisor", SupervisorGlyph],
  ["codebase", CodebaseGlyph],
  ["git-changes", GitGlyph],
  ["side-views", SideGlyph],
  ["side-reopen", ReopenGlyph],
]);
function LineContent({ line, state, mode }: { line: Line; state: HostState | undefined; mode: Mode }) {
  const Icon = placeGlyphs.get(line.id);
  return (
    <>
      {mode !== "search" &&
        (line.mark ? (
          <Mark
            {...(state ? { state } : {})}
            name={line.mark}
            size="xs"
            ring={line.ring ?? null}
            needs={line.needs ?? false}
          />
        ) : (
          <span className={`glyph${line.needs ? " needs" : ""}`}>{Icon && <Icon />}</span>
        ))}
      {line.found ? (
        <span className="what found">
          <span className="before">
            <bdi>{line.label.slice(0, line.found[0])}</bdi>
          </span>
          <mark>{line.label.slice(...line.found)}</mark>
          <span>{line.label.slice(line.found[1])}</span>
        </span>
      ) : line.sub ? (
        <span className="what">
          {line.label}
          <span className="sub">{line.sub}</span>
        </span>
      ) : (
        <span className="what">{line.label}</span>
      )}
    </>
  );
}
function LineHeading({
  line,
  state,
  mode,
  priorGroup,
}: {
  line: Line;
  state: HostState | undefined;
  mode: Mode;
  priorGroup: string | undefined;
}) {
  return (
    <>
      {line.group && line.group !== priorGroup && (
        <li
          role="presentation"
          className={`label group-h${mode === "search" ? " place" : ""}`}
          data-agent={mode === "search" ? line.mark : undefined}
        >
          {mode === "search" && line.mark && <Mark {...(state ? { state } : {})} name={line.mark} size="xs" />}
          {line.group === "Go" ? (mode === "split" ? "Split right" : "Go to") : line.group}
        </li>
      )}
    </>
  );
}
function PaletteItem({
  line,
  state,
  mode,
  i,
  at,
  setActive,
  run,
}: {
  line: Line;
  state: HostState | undefined;
  mode: Mode;
  i: number;
  at: number;
  setActive: (i: number) => void;
  run: (line: Line) => void;
}) {
  return (
    <li
      id={`palette-line-${i}`}
      role="option"
      aria-selected={i === at}
      data-line={line.id}
      className={lineClass(line)}
      onMouseMove={() => setActive(i)}
      onClick={() => run(line)}
    >
      <LineContent line={line} state={state} mode={mode} />
      {line.hint && <span className={`hint${line.needs ? " attn-fact" : ""}`}>{line.hint}</span>}
      {line.times && <span className="times">{line.times} times</span>}
      {line.at && <When at={line.at} />}
      {line.key && <Kbd of={line.key} />}
    </li>
  );
}

type Navigation = {
  mode: Mode;
  shown: Line[];
  at: number;
  setActive: (i: number) => void;
  run: (line: Line | undefined) => void;
};
const fields = {
  go: { placeholder: "Go to or do anything", label: "Go to or do" },
  search: { placeholder: "Search records", label: "Search every record" },
  split: { placeholder: "Find a destination", label: "Split right" },
};
function PaletteHead({
  mode,
  query,
  shown,
  at,
  setQuery,
  setActive,
  setPages,
  setMode,
  run,
  close,
}: Navigation & {
  query: string;
  setQuery: (q: string) => void;
  setPages: (n: number) => void;
  setMode: (m: Mode) => void;
  close: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  function navigate(index: number) {
    setActive(index);
    requestAnimationFrame(() => document.getElementById(`palette-line-${index}`)?.scrollIntoView({ block: "nearest" }));
  }
  return (
    <div className="palette-head">
      {mode === "split" ? (
        <SideGlyph />
      ) : (
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5 14 14" />
        </svg>
      )}
      <input
        ref={input}
        className="palette-field"
        autoComplete="off"
        spellCheck={false}
        placeholder={fields[mode].placeholder}
        value={query}
        autoFocus
        aria-label={fields[mode].label}
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-lines"
        aria-activedescendant={shown.length ? `palette-line-${at}` : undefined}
        onChange={(e) => (setQuery(e.target.value), navigate(0), setPages(1))}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing) keyDown(e, mode, query, shown, at, navigate, setMode, run);
        }}
      />
      {query && (
        <button
          type="button"
          className="palette-clear"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setPages(1);
            navigate(0);
            input.current?.focus();
          }}
        >
          Clear
        </button>
      )}
      {mode !== "split" && (
        <button
          type="button"
          className="btn small palette-scope"
          aria-pressed={mode === "search"}
          onClick={() => {
            setMode(mode === "search" ? "go" : "search");
            navigate(0);
            input.current?.focus();
          }}
        >
          Records
          {mode === "go" && (
            <span aria-hidden="true">
              <Kbd of={KEYS.palette.search} />
            </span>
          )}
        </button>
      )}
      <button type="button" className="palette-close" aria-label="Close command palette" onClick={close}>
        <Kbd of={KEYS.anywhere.close} />
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  );
}
function PaletteList({ state, mode, shown, at, setActive, run }: Navigation & { state: HostState | undefined }) {
  const { marker, drawn } = useGrowing<HTMLLIElement>(shown.length);
  const listed = shown.slice(0, Math.max(drawn, at + 1));
  return (
    <ul id="palette-lines" role="listbox" className="palette-lines">
      {mode !== "search" && shown.length === 0 && <li className="empty">Nothing matches</li>}
      {listed.map((line, i) => (
        <Fragment key={line.id}>
          <LineHeading line={line} state={state} mode={mode} priorGroup={shown[i - 1]?.group} />
          <PaletteItem line={line} state={state} mode={mode} i={i} at={at} setActive={setActive} run={run} />
        </Fragment>
      ))}
      {listed.length < shown.length && <li ref={marker} role="presentation" />}
    </ul>
  );
}
function useTaskViews(open: boolean, state: HostState | undefined) {
  const [views, setViews] = useState<TaskView[]>([]);
  useEffect(() => {
    if (!open || !state) return;
    let current = true;
    Promise.all(
      state.tasks.map((task) =>
        api
          .instruments(task.id)
          .then((list) => list.map((view) => ({ ...view, task: task.id })))
          .catch(() => []),
      ),
    ).then((lists) => current && setViews(lists.flat()));
    return () => void (current = false);
  }, [open]);

  return views;
}
function usePickedStack(open: boolean, picked: ChosenEntry | null) {
  const [stack, setStack] = useState<Stack>({});
  useEffect(() => {
    setStack({});
    if (!open || !picked) return;
    let current = true;
    stackAt(picked.trajectory, picked.id).then(
      (found) => current && setStack(found),
      () => {},
    );
    return () => void (current = false);
  }, [open, picked?.id]);

  return stack;
}
function chooseLines(open: boolean, mode: Mode, search: () => Line[], go: () => Line[]) {
  return !open ? [] : mode === "search" ? search() : go();
}

function usePromptLines(open: boolean, mode: Mode, place: Place): Line[] {
  const root = usePromptRoot();
  const prompts = usePrompts(open && mode === "go" && place.view !== "terminal" && place.view !== "browser", root);
  return (prompts ?? []).map((prompt) => ({
    id: `prompt:${prompt.id}`,
    group: "Spells",
    label: `/${prompt.name}`,
    sub: prompt.description,
    spellNames: prompt.names.map((name) => `/${name}`),
    hint: `${prompt.source} · insert in draft`,
    run: () => choosePrompt(prompt.id, root),
  }));
}

const palettePlaceQuery = (open: boolean, mode: Mode, path: string) => (open && mode !== "search" ? path : "");

function useRemoteLines(state: HostState | undefined, enabled: boolean, split: boolean): Line[] {
  const owners = useOwners();
  const navigate = split ? openSplit : go;
  const { data, error } = useDirectory();
  if (!enabled || !state?.network) return [];
  const lines: Line[] = [];
  for (const host of machines(data, !!error, owners)) {
    if (host.owned)
      lines.push({
        id: `machine:${host.id}`,
        group: "Machines",
        label: `Open ${host.name}`,
        sub: host.id,
        hint: host.status,
        run: () => navigate(paths.remote(host.id)),
      });
    for (const a of host.agents) {
      const address = `${host.id}/${a.id}`;
      lines.push({
        id: `remote:${address}`,
        group: "Machines",
        label: `${a.name} · ${host.name}`,
        sub: `${host.label} · ${host.id}`,
        hint: host.live ? a.state : host.status,
        run: () => navigate(paths.remote(address)),
      });
    }
  }
  return lines;
}
function useDesktopDestinations(state: HostState | undefined) {
  const desktopTabs = useDesktopTabs();
  const destinations =
    state && desktopTabs.length ? { ...state, browsers: [...(state.browsers ?? []), ...desktopTabs] } : state;
  return destinations;
}

function usePaletteLines(
  state: HostState | undefined,
  place: Place,
  chosen: ChosenEntry | null,
  waiting: number,
  tiers: Tiers | null,
  open: boolean,
  mode: Mode,
  path: string,
  search: () => void,
) {
  const split = mode === "split";
  const current = place.view === "trajectory" ? place.name : null;
  const picked = chosen && chosen.trajectory === current ? chosen : null;
  const stack = usePickedStack(open && !split, picked);
  const views = useTaskViews(open, state);
  const prompts = usePromptLines(open, mode, place);
  const workspace = useContext(Workspace);
  const order = state ? roster(state).map(({ t }) => t) : [];
  const root = useViewRoot();
  const destinations = useDesktopDestinations(state);
  const lines = goLines(destinations, order, path, waiting, picked, stack, views, tiers, split, root);
  lines.push(...useRemoteLines(state, open, split));
  if (!split)
    lines.push(
      ...draftLines(open),
      ...prompts,
      ...doLines(root, state, order, current, picked, stack, path, open, workspace, search),
    );
  const placeQuery = palettePlaceQuery(open, mode, path);
  const navigate = split ? openSplit : go;
  lines.push(...useRetired(placeQuery, navigate), ...useEndedTerminals(placeQuery, navigate));
  return lines;
}

export function Palette({
  state,
  place,
  chosen,
  split = false,
  open,
  onClose,
  waiting,
  needs = [],
}: {
  state?: HostState;
  place: Place;
  chosen: ChosenEntry | null;
  split?: boolean;
  open: boolean;
  onClose: () => void;
  waiting: number;
  needs?: Need[];
}) {
  const tiers = useTiers(state, needs);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setMode] = useState<Mode>("go");
  const mode = split ? "split" : scope;
  const [active, setActive] = useState(0);
  const [pages, setPages] = useState(1);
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

  const path = query.trim();
  const lines = usePaletteLines(state, place, chosen, waiting, tiers, open, mode, path, () => setMode("search"));
  const search = useSearch(mode === "search" ? path : "", api.PAGE * pages);
  const used = recent();
  const groups = [...new Set(search.hits.map((hit) => hit.agent ?? `Task ${hit.task}`))];
  const older = search.total - search.hits.length;
  const shown = chooseLines(
    open,
    mode,
    () => searchLines(search.hits, path, groups, older, () => setPages((n) => n + 1)),
    () => rankedLines(lines, query, path, used),
  );
  const at = Math.min(active, shown.length - 1);

  function run(line: Line | undefined) {
    if (!line) return;
    if (line.id === "search") return (setMode("search"), setActive(0));
    if (line.id === "more") return line.run();
    if (mode === "go")
      localStorage.setItem(personalKey(RECENT), JSON.stringify({ ...recent(), [line.id]: Date.now() }));
    onClose();
    requestAnimationFrame(line.run);
  }

  return (
    <dialog
      ref={dialog}
      className="palette"
      data-mode={mode}
      aria-label={split ? "Split right" : "Go to or do anything"}
      onCancel={onClose}
      onClick={(e) => e.target === dialog.current && onClose()}
    >
      <PaletteHead
        mode={mode}
        query={query}
        shown={shown}
        at={at}
        setQuery={setQuery}
        setActive={setActive}
        setPages={setPages}
        setMode={setMode}
        run={run}
        close={onClose}
      />
      {mode === "search" && path && <SearchStatus search={search} groups={groups} older={older} />}
      <PaletteList state={state} mode={mode} shown={shown} at={at} setActive={setActive} run={run} />
    </dialog>
  );
}
