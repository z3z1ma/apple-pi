import { AppGlyph } from "./navigation.tsx";
import { appResumeLabel } from "./views/app-memory.ts";
import { useTaskViews } from "./task-views.ts";
import { useDesktopTabs } from "./desktop-driver.ts";
import { localBrowser } from "./local-browser.tsx";
import { personalKey, session, localOwner } from "./identity.ts";
import { useOwners } from "./owner-snapshots.tsx";
import { machines } from "./remote-rail.tsx";
import { useDirectory } from "./remote-directory.tsx";
import { chooseMachine } from "./remote-start.tsx";
import { projectDestination, projectPath, useViewRoot } from "./view-root.ts";
// One field that reaches every place and every operation the human has. It only calls existing operations and
// routes; a control that lives elsewhere is opened in its place through the URL (?open=<popover id>).
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  useContext,
  useMemo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import * as api from "./api.ts";
import type { HostState, App } from "./api.ts";
import { isArchived, openNeeds, useTiers, type Need, type Tiers } from "./attention.ts";
import { releaseComposer } from "./composer-anchor.tsx";
import { choosePrompt, startAgentIn, writeTo } from "./composer.tsx";
import { DraftDetail, resumeReply, type DraftPreview } from "./palette-drafts.tsx";
import { useReplyDrafts, type ReplyDraft } from "./notification-reply.tsx";
import { focusDraft } from "./reading-composer.ts";
import { revealCodebaseComposer } from "./codebase-compose-events.ts";
import { listDrafts } from "./drafts.ts";
import { summary } from "./reply-summary.ts";
import { actionTitle } from "./action-title.ts";
import { Live, focusOf, activity, indexOf, stops, stopsAll, type Ring } from "./facts.ts";
import {
  CatchUpGlyph,
  TimeGlyph,
  TasksGlyph,
  NucleusGlyph,
  DecisionsGlyph,
  SupervisorGlyph,
  CanvasGlyph,
  DirectionGlyph,
  IdeasGlyph,
  CodebaseGlyph,
  GitGlyph,
  SideGlyph,
  ReopenGlyph,
  Mark,
  viewTitle,
} from "./marks.tsx";
import { openPlace, openView, Workspace } from "./apps.tsx";
import { searchAgents } from "./agent-search.ts";
import { roster } from "./rail.tsx";
import { Kbd, KEYS, openKeySheet } from "./keys.tsx";
import { toggleEven } from "./layout.tsx";
import { decodePreference, numberMap } from "./preferences.ts";
import { usePromptRoot, usePrompts } from "./prompts.ts";
import { writeRoute, go, chooseSplit, openSplit, paths, reopenSide, setParam, type Place } from "./route.ts";
import { fullTime, isDark, toggleTheme, When } from "./shell.tsx";
import { paletteId } from "../core/desktop-preferences.ts";
import { palettes } from "./palettes.ts";
import { useRememberWork, recentWork } from "./recent-work.ts";
import { settingsSections, openSettings, setPalette } from "./settings.tsx";
import { pane, paneGeneration } from "./pane.ts";
import { nextPaneFrame } from "./pane-effects.ts";
import { openBrowser } from "./browser.tsx";
import { openTerminal } from "./terminal.tsx";
import type { ChosenEntry } from "./trajectory.tsx";
import { useGrowing } from "./windowing.ts";
import { useSearch, type Hit } from "./workspace-search.ts";
import "./palette.css";

type Binding = { keys: string[][]; does: string };
type Line = {
  id: string;
  group: string;
  command?: "action" | "spell" | "launch";
  label: string;
  sub?: string | undefined;
  alias?: string;
  spellNames?: string[];
  hint?: string | undefined;
  key?: Binding | undefined;
  ended?: boolean;
  mark?: string | undefined;
  appIcon?: string | undefined;
  ring?: Ring;
  needs?: boolean;
  stop?: boolean;
  at?: string;
  found?: [number, number];
  hit?: Hit;
  draft?: DraftPreview;
  task?: HostState["tasks"][number];
  beside?: () => void;
  times?: number;
  run: () => void;
};
// Headers describe presentation, not eligibility for the Commands filter.
const action = { group: "Do", command: "action" } as const;
// A destination carries both navigation actions. Commands never acquire one implicitly.
function destination(navigate: (path: string) => void, path: string) {
  return { run: () => navigate(path), beside: () => openSplit(path) };
}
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

// Queued palette commands belong to the location that offered them. Even
// without switching tabs, editing a filter can supersede pending navigation.
function paletteSource() {
  const generation = paneGeneration();
  const href = location.href;
  return () => generation === paneGeneration() && href === location.href;
}
function focusComposer() {
  nextPaneFrame(() => {
    if (!revealCodebaseComposer(true))
      focusDraft(document.querySelector<HTMLTextAreaElement>("form.composer textarea"));
  });
}

const RECENT = "apple-pi-recent";
function recent(state?: HostState): Record<string, number> {
  const used = decodePreference(localStorage.getItem(personalKey(RECENT)), numberMap, {});
  // Legacy preference IDs identify agents by reusable names. A visit in this
  // session is the only reliable signal for agent and task recency.
  for (const id of Object.keys(used)) {
    if (workItem(id) || id.startsWith("draft:")) delete used[id];
    if (!id.startsWith("view:")) continue;
    const app = id.replace(/\/instruments\/(?=[^/]+$)/, "/apps/");
    if (app === id) continue;
    used[app] ??= used[id]!;
    delete used[id];
  }
  if (state) for (const { id, at } of recentWork(state)) used[id] = at;
  return used;
}

function workItem(id: string) {
  return /^(go|task):/.test(id);
}
function remember(line: Line) {
  if (line.stop || line.draft || workItem(line.id)) return;
  const id = line.id;
  try {
    localStorage.setItem(personalKey(RECENT), JSON.stringify({ ...recent(), [id]: Date.now() }));
  } catch {
    // A full preference store shouldn't disable navigation.
  }
}

function findRecordForm(id: string) {
  const model = id === "model-form" || id.startsWith("model-form-");
  const form = document.getElementById(model ? "model-form" : id);
  if (!form) return null;
  const facts = form.closest<HTMLElement>(".record-head .head-facts[popover]");
  if (!facts || (model && id !== "model-form" && facts.id !== `agent-settings-${id.slice(11)}`)) return null;
  return { model, form, facts };
}

// Opens a popover form of the page, anchored to the control that normally opens it.
function openForm(id: string) {
  // Opening the parent during a child's beforetoggle can crash the renderer.
  // Reveal the record first, then use its ordinary button for the nested form.
  const record = findRecordForm(id);
  if (!record) return false;
  const { model, form, facts } = record;
  const trigger = facts.closest(".record-head")?.querySelector<HTMLButtonElement>(".head-more");
  const child = facts.querySelector<HTMLButtonElement>(".model-fact");
  if (!trigger || (model && !child)) return false;
  if (!facts.matches(":popover-open")) trigger.click();
  if (model && !form.matches(":popover-open")) child!.click();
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
    const current = paletteSource();
    const consume = () => {
      if (!current() || !openForm(id)) return false;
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

const filters = ["All", "Agents", "Tasks", "Commands", "Drafts", "Apps"] as const;
type Filter = (typeof filters)[number];
// Keep workspace commands in reach even with thousands of agent-specific actions.
function commandOrder(line: Line) {
  if (line.stop) return 4;
  if (line.command === "spell") return 3;
  if (line.command === "launch") return 1;
  return /^(model|write):/.test(line.id) ? 2 : 0;
}
function recentLines(ranked: Line[], used: Record<string, number>, place: Place) {
  const here = place.view === "task" ? `task:${place.id}` : place.view === "trajectory" ? `go:${place.name}` : null;
  return ranked
    .filter(
      (l) => l.id !== here && used[l.id] && l.beside && !l.ended && Number.isFinite(new Date(used[l.id]!).getTime()),
    )
    .sort((a, b) => used[b.id]! - used[a.id]!)
    .slice(0, 3);
}
function switchLines(
  lines: Line[],
  query: string,
  path: string,
  used: Record<string, number>,
  filter: Filter,
  state: HostState | undefined,
  place: Place,
) {
  const keep = (line: Line) => {
    switch (filter) {
      case "Agents":
        return /^(go|remote|retired):/.test(line.id);
      case "Tasks":
        return line.id.startsWith("task:");
      case "Commands":
        return !!line.command;
      case "Drafts":
        return line.group === "Drafts";
      case "Apps":
        return line.id.startsWith("view:");
      default:
        return true;
    }
  };
  const ranked = rankedLines(lines.filter(keep), query, path, used);
  if (filter === "Commands" && !path) return ranked.sort((a, b) => commandOrder(a) - commandOrder(b));
  if (path || !state || (filter !== "All" && filter !== "Agents")) return ranked;
  const agents = ranked.filter((l) => l.id.startsWith("go:") && (place.view !== "trajectory" || l.mark !== place.name));
  const priority = (l: Line) => {
    const t = indexOf(state).byName.get(l.label)!;
    return (
      Number(l.needs) * 8 + Number(t.state === "running") * 4 + Number(t.pinned === true) * 2 + Number(t.addressed)
    );
  };
  const last = (l: Line) => Date.parse(indexOf(state).byName.get(l.label)?.last_entry_at ?? "") || 0;
  agents.sort((a, b) => priority(b) - priority(a) || last(b) - last(a));
  const recent = recentLines(ranked, used, place);
  const focus = [...ranked.filter((l) => l.id === "needs"), ...agents.slice(0, filter === "All" ? 5 : agents.length)];
  const top = new Set([...recent, ...focus]);
  return [
    ...recent.map((line) => ({ ...line, group: "Recent", at: new Date(used[line.id]!).toISOString() })),
    ...focus.filter((line) => !recent.includes(line)).map((line) => ({ ...line, group: "In focus" })),
    ...ranked.filter((l) => !top.has(l)),
  ];
}
const GROUPS = ["Go", "Machines", "Drafts", "Spells", "Do"];
const words = ({ label, sub, alias }: Line) => (sub || alias ? `${label} ${sub ?? ""} ${alias ?? ""}` : label);

// The matched line out of the text around a hit, cut so the match is in view, and where the match sits in it.
function lineOf(hit: Hit, length: number): { text: string; found: [number, number] } {
  // SQLite counts code points. String slices in the renderer count UTF-16 units.
  const offset = Array.from(hit.text).slice(0, hit.offset).join("").length;
  const start = hit.text.lastIndexOf("\n", offset - 1) + 1;
  const end = hit.text.indexOf("\n", offset + length);
  let text = hit.text.slice(start, end < 0 ? undefined : end);
  let at = offset - start;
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

// The lines a query finds for the text, read again as the text changes.
function useQueried(text: string, query: string, params: unknown[], line: (row: any[]) => Line) {
  const [found, setFound] = useState<{ text: string; lines: Line[] } | null>(null);
  useEffect(() => {
    setFound(null);
    if (!text) return;
    const abort = new AbortController();
    api.introspect(query, abort.signal, params).then(
      (result) => {
        if (!abort.signal.aborted && !("error" in result)) setFound({ text, lines: result.rows.map(line) });
      },
      () => {},
    );
    return () => abort.abort();
  }, [text]);
  return found?.text === text ? found.lines : [];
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
      ...destination(navigate, paths.trajectory(id)),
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
      ...destination(navigate, paths.terminal(id)),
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
type TaskView = App & { task: number };

function reopenDraft(kind: string, value: string) {
  releaseComposer();
  if (kind === "channel") {
    go(`${paths.task(Number(value))}?part=messages`);
    nextPaneFrame(() => document.querySelector<HTMLTextAreaElement>(".channel-compose textarea")?.focus());
    return;
  }
  if (kind === "launch") return go(`${paths.home}?compose=new`);
  if (kind === "agent") return writeTo(value);
  if (kind === "codebase" || kind === "changes") go(`${paths[kind]}?${value}`);
  else go(kind === "task" ? paths.task(Number(value)) : kind === "nucleus" ? paths.home : paths.tasks);
  focusComposer();
}

function replyLines(drafts: readonly ReplyDraft[], state: HostState | undefined): Line[] {
  const roster = state && indexOf(state).byId;
  return drafts.map((reply) => {
    const mark = roster?.get(reply.trajectory)?.name;
    const run = reply.run;
    return {
      id: `reply:${JSON.stringify([run, reply.trajectory, reply.entry])}`,
      group: "Drafts",
      label: mark ? `Reply to ${mark} · #${run}` : `Reply · run #${run}`,
      sub: reply.text.replace(/\s+/g, " "),
      draft: { text: reply.text, reply },
      alias: "quick reply draft catch up",
      hint: reply.busy ? "Sending…" : reply.retry ? "Unconfirmed" : mark ? "Reply" : "Unavailable",
      mark,
      run: () => resumeReply(run),
    };
  });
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
            : kind === "channel"
              ? `task ${value} channel`
              : kind === "task"
                ? `task ${value}`
                : draft.fresh
                  ? "a new agent"
                  : [...(draft.fixedTo ?? []), ...draft.to].join(" + ") || "the workspace";
        const run = () => reopenDraft(kind, value);
        return {
          id: `draft:${context}`,
          group: "Drafts",
          label: `Draft to ${to}`,
          draft: { text: [draft.text, ...draft.attachments.map((file) => file.name)].filter(Boolean).join("\n") },
          sub: [draft.text.replace(/\s+/g, " "), ...draft.attachments.map((file) => file.name)]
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
          ...action,
          label: `Compare the stack edit at #${picked!.seq}`,
          hint: `inference ${stack.before.id} → ${stack.after.id}`,
          run: () => setParam("panel", `compare:${stack.before!.id}:${stack.after!.id}`),
        },
      ]
    : [];
}
function launchLines(state: HostState | undefined, live: boolean, split: boolean): Line[] {
  if (!live || !state || session()?.person.role !== "owner") return [];
  const navigate = split ? openSplit : go;
  const group = split ? "Go" : "Do";
  const home = state.home ?? state.cwd;
  return [
    {
      id: "new-terminal",
      group,
      command: "launch",
      label: "New terminal",
      hint: `${state.host.hostname} · ${home}`,
      run: async () => {
        const current = paletteSource();
        try {
          const id = await openTerminal(home);
          if (id && current()) navigate(paths.terminal(id));
        } catch {
          if (current()) api.showRefusal("Could not confirm launch. Check Terminals before retrying.");
        }
      },
    },
    {
      id: "new-browser",
      group,
      command: "launch",
      ...(localBrowser
        ? { label: "Open browser", alias: "New browser", hint: "Desktop" }
        : { label: "New browser", alias: "Open Chrome", hint: `Shared tab · ${state.host.hostname}` }),
      run: async () => {
        const current = paletteSource();
        const id = await openBrowser();
        if (id && current()) navigate(paths.browser(id));
      },
    },
  ];
}
function inboxLines(): Line[] {
  const trigger = document.querySelector<HTMLButtonElement>(".inbox-button");
  if (!trigger) return [];
  return [
    {
      id: "inbox",
      ...action,
      label: "Inbox",
      alias: "Mail",
      run: () => {
        if (document.querySelector("#inbox:popover-open")) return;
        // The compact host bar nests Inbox inside its own popover.
        trigger.closest<HTMLElement>("#workspace-actions[popover]")?.showPopover();
        trigger.click();
      },
    },
  ];
}
function sessionLines(state: HostState | undefined, navigate: (path: string) => void): Line[] {
  if (!state) return [];
  return [
    { id: "terminals", group: "Go", label: "Terminals", ...destination(navigate, paths.terminals) },
    { id: "browsers", group: "Go", label: "Browsers", ...destination(navigate, paths.browsers) },
    {
      id: "live-commands",
      group: "Go",
      label: "Live commands",
      alias: "Bash processes",
      ...destination(navigate, paths.commands),
    },
    ...state.terminals.map((term) => ({
      id: `term:${term.id}`,
      group: "Go" as const,
      label: `Terminal ${term.opened_by} · ${term.foreground}`,
      hint: term.id.slice(0, 8),
      mark: indexOf(state).byName.has(term.opened_by) ? term.opened_by : undefined,
      ...destination(navigate, paths.terminal(term.id)),
    })),
    ...(state.browsers?.map((b) => ({
      id: `browser:${b.id}`,
      group: "Go" as const,
      label: `Browser ${b.opened_by} · ${b.title || b.url}`,
      hint: b.id.slice(0, b.id.startsWith("native-") ? 15 : 8),
      mark: indexOf(state).byName.has(b.opened_by) ? b.opened_by : undefined,
      ...destination(navigate, paths.browser(b.id)),
    })) ?? []),
  ];
}
function taskLines(state: HostState | undefined, navigate: (path: string) => void): Line[] {
  return (
    state?.tasks.map((task) => ({
      id: `task:${task.id}`,
      group: "Go",
      label: `Task ${task.id}: ${task.title}`,
      task,
      hint: task.status,
      ended: task.status === "closed",
      ...destination(navigate, paths.task(task.id)),
    })) ?? []
  );
}
function appLines(state: HostState | undefined, views: TaskView[], split: boolean): Line[] {
  const tasks = views.length ? new Map(state?.tasks.map((task) => [task.id, task])) : undefined;
  return [
    ...views.map((v) => {
      const task = tasks?.get(v.task);
      return {
        id: `view:${v.path}`,
        group: "Go" as const,
        label: viewTitle(v.path),
        appIcon: v.icon,
        sub: appResumeLabel(state, v),
        hint: `task ${v.task}`,
        ended: task?.status === "closed",
        run: () => (split ? openSplit(paths.task(v.task, v.path)) : openView(v.task, v.path)),
        beside: () => openSplit(paths.task(v.task, v.path)),
      };
    }),
    ...(state?.views.map((v) => ({
      id: `view:${v.path}`,
      group: "Go" as const,
      label: viewTitle(v.path),
      appIcon: v.icon,
      sub: appResumeLabel(state, v),
      hint: v.agent,
      run: () => (split ? openSplit(paths.place(v.agent, v.path)) : openPlace(v.agent, v.path)),
      beside: () => openSplit(paths.place(v.agent, v.path)),
    })) ?? []),
  ];
}
function placeLines(state: HostState | undefined, views: TaskView[], split: boolean): Line[] {
  const navigate = split ? openSplit : go;
  return [
    ...taskLines(state, navigate),
    ...appLines(state, views, split),
    ...sessionLines(state, navigate),
    ...(state?.commands.map((c) => ({
      id: `cmd:${c.id}`,
      group: "Go" as const,
      label: `${c.trajectory} · ${actionTitle({ name: "bash", arguments: { command: c.command } })}`,
      hint: c.state,
      mark: c.trajectory,
      ...destination(navigate, paths.trajectory(c.trajectory)),
    })) ?? []),
  ];
}
function recordLines(navigate: (path: string) => void): Line[] {
  if (!localOwner()) return [];
  return [
    {
      id: "direction",
      group: "Go",
      label: "Direction",
      sub: "Review principles, goals and research",
      alias: "proposal inquiry investigation",
      ...destination(navigate, paths.direction()),
    },
    {
      id: "ideas",
      group: "Go",
      label: "Ideas",
      sub: "Read workspace papers and their revisions",
      alias: "paper proposal library",
      ...destination(navigate, paths.ideas()),
    },
    {
      id: "supervisor",
      group: "Go",
      label: "Supervisor",
      hint: "Reports and activity",
      ...destination(navigate, paths.supervisor()),
    },
  ];
}

function agentLines(state: HostState | undefined, order: Order, tiers: Tiers | null, split: boolean): Line[] {
  if (!state) return [];
  const navigate = split ? openSplit : go;
  const now = Date.now();
  return order.map((t) => {
    const { word: words, ring, needs } = activity(state, t, now);
    const purpose = (t as { purpose?: string | null }).purpose ?? undefined;
    return {
      id: `go:${t.name}`,
      group: "Go" as const,
      label: t.name,
      sub: focusOf(state, t.name)?.title ?? purpose,
      alias: `${t.cwd} ${purpose ?? ""}`,
      hint: tiers && isArchived(tiers, t) ? `on leave · ${words}` : words,
      mark: t.name,
      ring,
      needs,
      ...destination(navigate, paths.trajectory(t.name)),
    };
  });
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
    {
      id: "catchUp",
      group: "Go",
      label: "Catch up",
      hint: "Results · Needs you",
      ...destination(navigate, paths.catchUp),
    },

    { id: "nucleus", group: "Go", label: "Nucleus", alias: "Home map", ...destination(navigate, paths.home) },
    {
      id: "codebase",
      group: "Go",
      label: "Codebase",
      sub: "Explore and edit files",
      ...destination(navigate, projectPath(paths.codebase, projectDestination(root))),
    },
    {
      id: "canvas",
      group: "Go",
      label: "Canvas",
      sub: "Draw and share diagrams",
      alias: "whiteboard flowchart architecture sketch",
      ...destination(navigate, paths.canvas()),
    },
    {
      id: "git-changes",
      group: "Go",
      label: "Git changes",
      sub: "Workspace changes",
      ...destination(navigate, projectPath(paths.changes, projectDestination(root))),
    },
    { id: "time", group: "Go", label: "Time", ...destination(navigate, paths.timeline()) },
    {
      id: "tasks",
      group: "Go",
      label: "Tasks",
      key: split ? undefined : KEYS.anywhere.tasks,
      ...destination(navigate, paths.tasks),
    },
    { id: "decisions", group: "Go", label: "Decisions", ...destination(navigate, paths.decisions) },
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
    ...agentLines(state, order, tiers, split),
    ...(split ? [] : contextLines(picked, stack)),
    ...placeLines(state, views, split),
  ];
}
function agentControlLines(state: HostState | undefined, order: Order, current: string | null): Line[] {
  if (!state || session()?.person.role !== "owner") return [];
  const { commandsOf } = indexOf(state);
  return [
    {
      id: "stop-all",
      ...action,
      label: state.network ? `Stop all on ${state.host.hostname}` : "Stop all",
      hint: stopsAll(state),
      stop: true,
      run: () => void api.stopAll(),
    },
    ...order
      .filter((t) => t.state === "running" || commandsOf.has(t.name))
      .map((t) => ({
        id: `stop:${t.name}`,
        ...action,
        label: `Stop ${t.name}`,
        hint: stops(state, t.name),
        key: t.name === current ? KEYS.anywhere.stop : undefined,
        mark: t.name,
        stop: true,
        run: () => api.stopTrajectory(t.name),
      })),
    ...order.map((t) => ({
      id: `model:${t.name}`,
      ...action,
      label: `Model for ${t.name}`,
      hint: `${(t.model ?? state.model).split("/").pop()} · effort ${t.effort ?? "default"}`,
      mark: t.name,
      run: () => go(`${paths.trajectory(t.id)}?open=model-form-${t.id}`),
    })),
  ];
}
const STRIP = "apple-pi-activity-strip";
const stripVisible = () => localStorage.getItem(personalKey(STRIP)) === "1";
function watchStrip(update: () => void) {
  window.addEventListener(STRIP, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(STRIP, update);
    window.removeEventListener("storage", update);
  };
}
export function useActivityStrip() {
  return useSyncExternalStore(watchStrip, stripVisible);
}
function stripCommand(visible: boolean): Line {
  return {
    id: "activity-strip",
    ...action,
    label: visible ? "Hide activity strip" : "Show activity strip",
    alias: "time timeline last 24 hours",
    run: () => {
      if (visible) localStorage.removeItem(personalKey(STRIP));
      else localStorage.setItem(personalKey(STRIP), "1");
      window.dispatchEvent(new Event(STRIP));
    },
  };
}

function preferenceLines(): Line[] {
  if (pane) return [];
  return settingsSections().map(({ id, label, jump }) => ({
    id: `setting:${id}`,
    ...action,
    label,
    hint: "Settings",
    alias: id === "settings-sounds" ? "mute audio unmute alerts" : "Settings " + jump,
    run: () => openSettings(id),
  }));
}
function themeLines(path: string, open: boolean): Line[] {
  return [
    { id: "themes", ...action, label: "Choose color theme…", run: pane?.settings ?? openSettings },
    ...(path.length >= 3 && !pane
      ? paletteId.options.map((id) => ({
          id: `theme:${id}`,
          ...action,
          label: `Use theme ${palettes[id].name}`,
          alias: id.replaceAll("-", " "),
          run: () => setPalette(id),
        }))
      : []),
    { id: "theme", ...action, label: open && isDark() ? "Light theme" : "Dark theme", run: toggleTheme },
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
  search: () => void,
): Line[] {
  return [
    {
      id: "start",
      ...action,
      label: "Start an agent",
      alias: "New agent",
      run: () => (state?.network ? chooseMachine(() => startAgentIn({ suggested })) : startAgentIn({ suggested })),
    },
    ...searchAgents(open ? order : [], path.replace(/^write(?: to)?(?: |$)/i, ""), suggested).map(({ agent: t }) => ({
      id: `write:${t.name}`,
      ...action,
      label: `Write to ${t.name}`,
      key: t.name === current ? KEYS.anywhere.write : undefined,
      mark: t.name,
      run: () => writeTo(t.name),
    })),
    ...(picked
      ? [
          {
            id: "fork",
            ...action,
            label: `Fork ${picked.trajectory} from #${picked.seq}`,
            key: KEYS.record.fork,
            run: pressOnChosen(KEYS.record.fork),
          },
          {
            id: "send-entry",
            ...action,
            label: `Send #${picked.seq} to another agent`,
            key: KEYS.record.send,
            run: pressOnChosen(KEYS.record.send),
          },
        ]
      : []),
    ...compareLines(picked, stack),
    ...agentControlLines(state, order, current),
    { id: "keyboard-shortcuts", ...action, label: "Keyboard shortcuts", alias: "help ? hotkeys", run: openKeySheet },
    { id: "side-views", ...action, label: "Split right", alias: "Side views", run: chooseSplit },
    { id: "side-reopen", ...action, label: "Reopen closed tab", alias: "Reopen closed side view", run: reopenSide },
    ...inboxLines(),
    { id: "settings", ...action, label: "Settings", alias: "Preferences", run: pane?.settings ?? openSettings },
    ...preferenceLines(),
    ...themeLines(path, open),
    ...(open && !pane ? [stripCommand(stripVisible())] : []),
    ...(new URLSearchParams(location.search).has("panel")
      ? [{ id: "even", ...action, label: "Split the page evenly with the panel", run: toggleEven }]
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
  const order = new Map(groups.map((name, i) => [name, i]));
  const collapsed = new Map<string, Line>();
  for (const [i, hit] of hits.entries()) {
    const { text, found } = lineOf(hit, path.length);
    const group = hit.agent ?? `Task ${hit.task}`;
    const same = collapsed.get(`${group}\n${text}`);
    if (same) {
      same.times = (same.times ?? 1) + 1;
      continue;
    }
    const route = hit.address ? paths.trajectory(hit.address, hit.entry!, outputLine(hit)) : paths.task(hit.task!);
    collapsed.set(`${group}\n${text}`, {
      id: `hit:${i}`,
      group,
      mark: hit.agent ?? undefined,
      label: text,
      found,
      hit,
      hint: [hit.agent && `#${hit.seq}`, where(hit)].filter(Boolean).join(" · "),
      at: hit.at,
      ...destination(go, route),
    });
  }
  return [
    ...[...collapsed.values()].sort((a, b) => order.get(a.group)! - order.get(b.group)!),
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
function exactMatch(line: Line, query: string) {
  const text = query.toLowerCase();
  return line.label.toLowerCase() === text || (!!line.command && line.alias?.toLowerCase() === text);
}
function lineFit(line: Line, query: string) {
  if (line.id === "search") return 3;
  if (!query) return line.stop ? 2 : 0;
  if (exactMatch(line, query)) return -1;
  const score = Math.min(fit(line.label, query), fit(words(line), query) + 1);
  if (!line.spellNames) return score;
  const exact = query.toLowerCase().trim().replace(/^\//, "");
  if (line.spellNames.some((name) => name.toLowerCase() === `/${exact}`)) return 0;
  return Math.min(score, ...line.spellNames.map((name) => fit(name, query)));
}

function rankedLines(lines: Line[], query: string, path: string, used: Record<string, number>): Line[] {
  const ref = /^(?:#|task:\s*|task\s+)?(\d+)$/i.exec(path)?.[1];
  const direct = (line: Line) => ref !== undefined && line.id === `task:${ref}`;
  // An explicit task reference names one destination. Bare numbers still search all text.
  if (ref && path !== ref) {
    const task = lines.find(direct);
    if (task) return [task];
  }
  return lines
    .filter(
      (line) =>
        !path ||
        direct(line) ||
        line.id === "search" ||
        matches(words(line), query) ||
        line.spellNames?.some((name) => matches(name, query)),
    )
    .map((line, i) => ({
      line,
      i,
      fit: direct(line) ? -2 : lineFit(line, path),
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
function moveIndex(key: string, at: number, length: number, input: HTMLInputElement) {
  if (!length) return;
  if (key === "ArrowDown") return (at + 1) % length;
  if (key === "ArrowUp") return (Math.max(0, at) + length - 1) % length;
  if (key !== "PageDown" && key !== "PageUp") return;
  const list = input.closest("dialog")!.querySelector(".palette-lines")!;
  const height = list.querySelector('[aria-selected="true"]')?.clientHeight || 40;
  const page = Math.max(1, Math.floor(list.clientHeight / height) - 1);
  return Math.max(0, Math.min(at + (key === "PageDown" ? page : -page), length - 1));
}
function attachReply(input: HTMLInputElement) {
  input.closest("dialog")?.querySelector<HTMLButtonElement>(".attach-reply")?.click();
}
function keyDown(
  e: ReactKeyboardEvent<HTMLInputElement>,
  mode: Mode,
  query: string,
  shown: Line[],
  at: number,
  setActive: (i: number) => void,
  setMode: (mode: Mode) => void,
  run: (line: Line | undefined, beside?: boolean) => void,
) {
  const index = moveIndex(e.key, at, shown.length, e.currentTarget);
  if (index !== undefined) {
    e.preventDefault();
    setActive(index);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) attachReply(e.currentTarget);
    else run(shown[at], e.shiftKey);
  } else if (mode === "go" && e.key === "Tab" && !e.shiftKey) {
    e.preventDefault();
    setMode("search");
  } else if (mode === "search" && exitsSearch(e.key, query)) {
    e.preventDefault();
    setMode("go");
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
      {!search.text
        ? "Search agent records and task messages"
        : search.searching
          ? "Searching…"
          : search.error
            ? search.error
            : search.total === 0
              ? "No matching records. Try a shorter phrase."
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

  ["time", TimeGlyph],
  ["tasks", TasksGlyph],
  ["decisions", DecisionsGlyph],
  ["supervisor", SupervisorGlyph],
  ["canvas", CanvasGlyph],
  ["direction", DirectionGlyph],
  ["ideas", IdeasGlyph],
  ["codebase", CodebaseGlyph],
  ["git-changes", GitGlyph],
  ["side-views", SideGlyph],
  ["side-reopen", ReopenGlyph],
]);
function highlight(text: string, query: string) {
  if (!query) return text;
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (start < 0) return text;
  const end = start + query.length;
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}
function lineGlyph(line: Line) {
  if (line.appIcon) return <AppGlyph icon={line.appIcon} />;
  const Icon = line.task ? TasksGlyph : placeGlyphs.get(line.id);
  return Icon && <Icon />;
}
function LineContent({
  line,
  state,
  mode,
  query,
}: {
  line: Line;
  state: HostState | undefined;
  mode: Mode;
  query: string;
}) {
  return (
    <>
      {mode !== "search" &&
        (line.mark ? (
          <Mark state={state} name={line.mark} size="xs" ring={line.ring ?? null} needs={line.needs ?? false} />
        ) : (
          <span className={`glyph${line.needs ? " needs" : ""}`}>{lineGlyph(line)}</span>
        ))}
      {line.found ? (
        <span className="what found">
          <span className="before">
            <bdi>{line.label.slice(0, line.found[0])}</bdi>
          </span>
          <mark>{line.label.slice(...line.found)}</mark>
          <span>{line.label.slice(line.found[1])}</span>
        </span>
      ) : (
        <span className="what" title={line.label}>
          {highlight(line.label, query)}
          {line.sub && <span className="sub">{highlight(line.sub, query)}</span>}
        </span>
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
          {mode === "search" && line.mark && <Mark state={state} name={line.mark} size="xs" />}
          <span>
            {mode !== "search" && line.group === "Go" ? (mode === "split" ? "Split right" : "Go to") : line.group}
          </span>
        </li>
      )}
    </>
  );
}
function PaletteItem({
  query,
  count,
  line,
  state,
  mode,
  i,
  at,
  setActive,
  run,
}: {
  query: string;
  count: number;
  line: Line;
  state: HostState | undefined;
  mode: Mode;
  i: number;
  at: number;
  setActive: (i: number) => void;
  run: (line: Line, beside?: boolean) => void;
}) {
  const hover = useRef(0);
  function cancelHover() {
    clearTimeout(hover.current);
    hover.current = 0;
  }
  useEffect(() => cancelHover, [i, at, query]);
  return (
    <li
      id={`palette-line-${i}`}
      role="option"
      aria-selected={i === at}
      aria-posinset={i + 1}
      aria-setsize={count}
      aria-label={line.hit ? [line.group, line.hint, line.label].filter(Boolean).join(", ") : undefined}
      data-line={line.id}
      className={lineClass(line)}
      onPointerMove={(event) => {
        // A stationary pointer must not undo keyboard navigation when the list scrolls under it.
        if (!line.stop && line.command !== "launch" && event.pointerType === "mouse" && i !== at && !hover.current)
          hover.current = window.setTimeout(() => setActive(i), 130);
      }}
      onPointerLeave={cancelHover}
      onClick={(event) => run(line, event.shiftKey)}
    >
      <LineContent line={line} state={state} mode={mode} query={query} />
      {line.hint && <span className={`hint${line.needs ? " attn-fact" : ""}`}>{line.hint}</span>}
      {line.times && <span className="times">{line.times} times</span>}
      {line.at && <When at={line.at} />}
      {line.key && <Kbd of={line.key} />}
    </li>
  );
}

type Navigation = {
  query: string;
  mode: Mode;
  shown: Line[];
  at: number;
  setActive: (i: number) => void;
  run: (line: Line | undefined, beside?: boolean) => void;
};
const fields = {
  go: { placeholder: "Find an agent, task, draft or command…", label: "Go to or do" },
  search: { placeholder: "Search records", label: "Search every record" },
  split: { placeholder: "Find a destination", label: "Split right" },
};
function placeholder(mode: Mode, filter: Filter) {
  if (mode === "search" || filter === "All") return fields[mode].placeholder;
  return {
    Agents: "Find an agent or purpose…",
    Tasks: "Find a task by # or title…",
    Commands: "Find a command or spell…",
    Drafts: "Find a recipient or draft text…",
    Apps: "Find an app…",
  }[filter];
}
function PaletteHead({
  filter,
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
  filter: Filter;
  setQuery: (q: string) => void;
  setPages: (n: number) => void;
  setMode: (m: Mode) => void;
  close: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  function navigate(index: number) {
    setActive(index);
    nextPaneFrame(() => document.getElementById(`palette-line-${index}`)?.scrollIntoView({ block: "nearest" }));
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
        autoCapitalize="none"
        autoCorrect="off"
        aria-autocomplete="list"
        spellCheck={false}
        placeholder={placeholder(mode, filter)}
        value={query}
        autoFocus
        aria-label={fields[mode].label}
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-lines"
        aria-activedescendant={at >= 0 ? `palette-line-${at}` : undefined}
        onChange={(e) => (navigate(0), setQuery(e.target.value), setPages(1))}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229)
            keyDown(e, mode, query, shown, at, navigate, setMode, run);
        }}
      />
      {query && (
        <button
          type="button"
          className="palette-clear"
          aria-label="Clear search"
          onClick={() => {
            navigate(0);
            setQuery("");
            setPages(1);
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
          title={mode === "search" ? "Back to commands and destinations" : "Search agent records and task messages"}
          onClick={() => {
            setMode(mode === "search" ? "go" : "search");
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
        {mode !== "search" && <Kbd of={KEYS.anywhere.close} />}
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 4 8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  );
}
// Same app path can exist under multiple tasks. Keep preference ids intact.
function rowKey(line: Line) {
  if (line.hit) return JSON.stringify([line.hit.address, line.hit.task, line.hit.seq]);
  return line.id.startsWith("view:") ? `${line.id}\n${line.hint}` : line.id;
}
function PaletteList({ state, mode, shown, at, setActive, run, query }: Navigation & { state: HostState | undefined }) {
  const { marker, drawn } = useGrowing<HTMLLIElement>(shown.length);
  const listed = shown.slice(0, Math.max(18, drawn, at + 1));
  return (
    <ul id="palette-lines" role="listbox" aria-label={fields[mode].label} className="palette-lines">
      {mode !== "search" && shown.length === 0 && (
        <li role="presentation" className="empty">
          <span role="status">
            {query ? "Nothing matches. Try a shorter query or change the filter." : "No results in this filter."}
          </span>
        </li>
      )}
      {listed.map((line, i) => (
        <Fragment key={rowKey(line)}>
          <LineHeading line={line} state={state} mode={mode} priorGroup={shown[i - 1]?.group} />
          <PaletteItem
            query={query}
            count={shown.length}
            line={line}
            state={state}
            mode={mode}
            i={i}
            at={at}
            setActive={setActive}
            run={run}
          />
        </Fragment>
      ))}
      {drawn < shown.length && <li ref={marker} role="presentation" />}
    </ul>
  );
}
function usePaletteViews(open: boolean, state: HostState | undefined) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setReady(true), 240);
    return () => {
      clearTimeout(timer);
      setReady(false);
    };
  }, [open]);
  const tasks = useMemo(
    () => (open && ready ? state?.tasks.filter((task) => task.status !== "closed") : undefined),
    [open, ready, state?.tasks],
  );
  const views = useTaskViews(state, tasks);
  return useMemo(
    () => tasks?.flatMap(({ id }) => (views.get(id) ?? []).map((view) => ({ ...view, task: id }))) ?? [],
    [tasks, views],
  );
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
    command: "spell",
    label: `/${prompt.name}`,
    sub: prompt.description,
    spellNames: prompt.names.map((name) => `/${name}`),
    hint: `${prompt.source} · insert in draft`,
    run: () => choosePrompt(prompt.id, root),
  }));
}

const agentScope = (places: boolean, filter: Filter) => places && (filter === "All" || filter === "Agents");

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
        ...destination(navigate, paths.remote(host.id)),
      });
    for (const a of host.agents) {
      const address = `${host.id}/${a.id}`;
      lines.push({
        id: `remote:${address}`,
        group: "Machines",
        label: `${a.name} · ${host.name}`,
        sub: `${host.label} · ${host.id}`,
        hint: host.live ? a.state : host.status,
        ...destination(navigate, paths.remote(address)),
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

function paletteOrder(state: HostState | undefined) {
  return state ? roster(state).map(({ t }) => t) : [];
}
function usePastDestinations(places: boolean, filter: Filter, path: string, split: boolean) {
  const placeQuery = agentScope(places, filter) ? path : "";
  const navigate = split ? openSplit : go;
  const retired = useRetired(placeQuery, navigate);
  const ended = useEndedTerminals(filter === "All" ? placeQuery : "", navigate);
  return [...retired, ...ended];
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
  filter: Filter,
) {
  const split = mode === "split";
  const current = place.view === "trajectory" ? place.name : null;
  const picked = chosen?.trajectory === current ? chosen : null;
  const stack = usePickedStack(open && !split, picked);
  const places = open && mode !== "search";
  const replies = useReplyDrafts(places && mode === "go");
  const views = usePaletteViews(places && filter === "Apps", state);
  const live = useContext(Live);
  const prompts = usePromptLines(open, mode, place);

  const root = useViewRoot();
  const destinations = useDesktopDestinations(state);
  const remote = useRemoteLines(state, agentScope(places, filter), split);
  const history = usePastDestinations(places, filter, path, split);
  if (!places) return [];
  // Don't build thousands of agent actions for every keystroke in an unrelated scope.
  const drafts = () => [...replyLines(replies, state), ...draftLines(open)];
  const commands = (order: Order) => [
    ...prompts,
    ...doLines(root, state, order, current, picked, stack, path, open, search),
  ];
  const launch = () => launchLines(state, live, split);
  function build(): Line[] {
    if (filter === "Tasks") return taskLines(state, split ? openSplit : go);
    if (filter === "Apps") return appLines(state, views, split);
    if (filter === "Drafts") return drafts();
    const order = paletteOrder(state);
    if (filter === "Agents") return [...agentLines(state, order, tiers, split), ...remote, ...history];
    if (filter === "Commands") return split ? launch() : [...commands(order), ...launch()];
    const lines = goLines(destinations, order, path, waiting, picked, stack, views, tiers, split, root);
    lines.push(...remote);
    if (!split) lines.push(...drafts(), ...commands(order));
    lines.push(...launch(), ...history);
    return lines;
  }
  return build();
}

// An abbreviated match can help find a launcher, but may not create a session
// without a click or explicit keyboard selection. Stop always needs selection.
function implicitIndex(shown: Line[], active: number, path: string) {
  const index = Math.min(active, shown.length - 1);
  const line = shown[index];
  if (line?.stop || (line?.command === "launch" && line.label.toLowerCase() !== path.toLowerCase())) return -1;
  return index;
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
  useRememberWork(state, place);
  const tiers = useTiers(state, needs);
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [scope, setMode] = useState<Mode>("go");
  const mode = split ? "split" : scope;
  const [active, selectIndex] = useState(0);
  const [selected, selectLine] = useState<string | null>(null);
  function setActive(index: number) {
    selectIndex(index);
    selectLine(null);
  }
  const [pages, setPages] = useState(1);
  useOpenParam(location.pathname + location.search);

  useEffect(() => {
    if (open) {
      if (!dialog.current!.open) dialog.current!.showModal();
      return;
    }
    if (dialog.current!.open) dialog.current!.close();
    setQuery("");
    setFilter("All");
    setMode("go");
    setActive(0);
    setPages(1);
  }, [open]);

  const path = query.trim();
  const lines = usePaletteLines(
    state,
    place,
    chosen,
    waiting,
    tiers,
    open,
    mode,
    path,
    () => setMode("search"),
    filter,
  );
  const search = useSearch(mode === "search" ? path : "", api.PAGE * pages);
  const groups = [...new Set(search.hits.map((hit) => hit.agent ?? `Task ${hit.task}`))];
  const older = search.total - search.hits.length;
  const shown = chooseLines(
    open,
    mode,
    () => searchLines(search.hits, path, groups, older, () => setPages((n) => n + 1)),
    () => switchLines(lines, query, path, recent(state), filter, state, place),
  );
  // Never transfer an explicit selection to a different command when a live update
  // removes the previous row (e.g. Stop Alice must not become Stop all).
  // Stop is never the implicit Enter target, even for an exact query. It takes a
  // click or an explicit movement key; incidental pointer travel cannot arm it.
  const at = selected ? shown.findIndex((line) => rowKey(line) === selected) : implicitIndex(shown, active, path);
  function selectRow(i: number) {
    selectIndex(i);
    selectLine(shown[i] ? rowKey(shown[i]) : null);
  }

  const current = paletteSource();
  function run(line: Line | undefined, beside = false) {
    if (!line || (beside && !line.beside)) return;
    if (line.id === "search") return (setMode("search"), setActive(0));
    if (line.id === "more") return (setActive(at), line.run());
    if (mode === "go") remember(line);
    onClose();
    const action = beside ? line.beside! : line.run;
    requestAnimationFrame(() => current() && action());
  }

  return (
    <dialog
      ref={dialog}
      className="palette"
      data-mode={mode}
      aria-label={split ? "Split right" : "Go to or do anything"}
      onCancel={(event) => {
        if (mode !== "search") return onClose();
        event.preventDefault();
        setMode("go");
        setActive(0);
        event.currentTarget.querySelector<HTMLInputElement>(".palette-field")?.focus();
      }}
      onClick={(e) => e.target === dialog.current && onClose()}
    >
      <PaletteHead
        filter={filter}
        mode={mode}
        query={query}
        shown={shown}
        at={at}
        setQuery={(value) => {
          setQuery(value);
          setActive(0);
        }}
        setActive={selectRow}
        setPages={setPages}
        setMode={(value) => {
          if (filter === "Drafts" && value === "search") setQuery("");
          setMode(value);
          setActive(0);
        }}
        run={run}
        close={onClose}
      />
      {mode === "search" ? (
        <SearchStatus search={search} groups={groups} older={older} />
      ) : (
        <div className="switch-scopes" role="group" aria-label="Filter results">
          {filters
            .filter((f) => !split || (f !== "Drafts" && f !== "Commands"))
            .map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  if (filter === "Drafts" && f !== filter) setQuery("");
                  setFilter(f);
                  setActive(0);
                  dialog.current?.querySelector<HTMLInputElement>(".palette-field")?.focus();
                }}
              >
                {f}
              </button>
            ))}
        </div>
      )}
      <div className="switch-grid">
        <PaletteList
          key={`${mode}:${filter}`}
          query={path}
          state={state}
          mode={mode}
          shown={shown}
          at={at}
          setActive={selectRow}
          run={run}
        />
        <SwitchPreview state={state} line={shown[at]} close={onClose} split={split} />
      </div>
      <PaletteFoot line={shown[at]} mode={mode} at={at} count={shown.length} />
    </dialog>
  );
}

function enterLabel(line: Line, mode: Mode) {
  if (line.id === "more") return "Show more";
  if (line.id === "search") return "Search records";
  if (line.stop) return line.hint;
  if (line.hit) return line.hit.agent ? "Open entry" : "Open task";
  if (line.command === "spell") return "Insert in draft";
  if (line.group === "Drafts") return "Resume draft";
  if (line.command) return line.label;
  return mode === "split" ? "Open in split" : "Open";
}
function PaletteFoot({ line, mode, at, count }: { line: Line | undefined; mode: Mode; at: number; count: number }) {
  return (
    <div className="palette-foot">
      {count > 0 && (
        <small>
          <Kbd of={KEYS.palette.choose} /> {line ? `${at + 1} / ${count}` : "Choose a result"}
        </small>
      )}
      <span className={line?.stop ? "stopping" : undefined}>
        {line && (
          <>
            <Kbd of={KEYS.palette.run} /> {enterLabel(line, mode)}
          </>
        )}
      </span>
      {line?.beside && mode !== "split" && (
        <small>
          Open in split <Kbd of={KEYS.palette.beside} />
        </small>
      )}
      {mode === "search" && (
        <small>
          Back <Kbd of={KEYS.palette.back} />
        </small>
      )}
    </div>
  );
}

function RecordPreview({ line, hit, state }: { line: Line; hit: Hit; state: HostState | undefined }) {
  const task = hit.task ? state?.tasks.find((t) => t.id === hit.task) : undefined;
  const [start, end] = line.found!;
  return (
    <aside className="switch-preview match-preview" aria-label="Record match">
      <header>
        {line.mark && <Mark name={line.mark} state={state} size="sm" />}
        <strong title={line.group}>{line.group}</strong>
      </header>
      {task && <b>{task.title}</b>}
      <small>{fullTime(hit.at)}</small>
      <div className="switch-label">
        {hit.agent ? `Entry #${hit.seq}` : "Task message"}
        <span>{where(hit)}</span>
      </div>
      <div className="match-excerpt">
        {line.label.slice(0, start)}
        <mark>{line.label.slice(start, end)}</mark>
        {line.label.slice(end)}
      </div>
      {line.times && <small>Latest of {line.times} matching entries</small>}
    </aside>
  );
}
function TaskPreview({ task, state }: { task: NonNullable<Line["task"]>; state: HostState | undefined }) {
  return (
    <aside className="switch-preview match-preview" aria-label="Task details">
      <header>
        <strong>Task {task.id}</strong>
        <small>{task.status}</small>
      </header>
      <b>{task.title}</b>
      {task.blocked_reason && <div className="switch-blocker">{task.blocked_reason}</div>}
      <small>Created {fullTime(task.created_at)}</small>
      <div className="switch-label">
        Participants<span>{task.participants.length}</span>
      </div>
      {task.participants.map((person) => (
        <div key={person.id} className="switch-person">
          <Mark state={state} name={person.name} id={person.id} size="xs" />
          {person.name}
          {person.focused && <small>focused</small>}
        </div>
      ))}
    </aside>
  );
}
function SwitchPreview({
  state,
  line,
  close,
  split,
}: {
  state: HostState | undefined;
  line: Line | undefined;
  close: () => void;
  split: boolean;
}) {
  if (!line) return null;
  if (line.draft)
    return <DraftDetail key={line.id} state={state} label={line.label} mark={line.mark} draft={line.draft} />;
  if (line.hit) return <RecordPreview key={rowKey(line)} state={state} line={line} hit={line.hit} />;
  if (line.task) return <TaskPreview key={line.id} state={state} task={line.task} />;
  if (!state || !line.id.startsWith("go:")) return null;
  return <AgentPreview key={line.id} state={state} line={line} close={close} split={split} />;
}
function AgentPreview({
  state,
  line,
  close,
  split,
}: {
  state: HostState;
  line: Line;
  close: () => void;
  split: boolean;
}) {
  const t = indexOf(state).byName.get(line.label)!;
  const current = paletteSource();
  const run = (action: () => void) => {
    close();
    requestAnimationFrame(() => current() && action());
  };
  const task = focusOf(state, t.name);
  const reply = summary(t.last_text ?? "");
  const ref = t.last_text_id ? `entry:${t.name}/${t.last_text_id}` : null;
  return (
    <aside className="switch-preview">
      <header>
        <Mark name={t.name} state={state} size="sm" />
        <strong>{t.name}</strong>
        <small>{line.hint}</small>
      </header>
      <small title={t.cwd}>
        {state.host.hostname} / {t.cwd.split("/").pop()}
      </small>
      {task && (
        <button className="switch-task" onClick={() => run(() => (split ? openSplit : go)(paths.task(task.id)))}>
          #{task.id} · {task.title} ↗
        </button>
      )}
      {!task && t.purpose && <p>{summary(t.purpose)}</p>}
      {reply && (
        <>
          <div className="switch-label">Latest reply {t.last_text_at && <When at={t.last_text_at} />}</div>
          <p>{reply}</p>
        </>
      )}
      {!split && <AgentActions line={line} replyRef={reply ? ref : null} run={run} />}
    </aside>
  );
}

function AgentActions({
  line,
  replyRef,
  run,
}: {
  line: Line;
  replyRef: string | null;
  run: (action: () => void) => void;
}) {
  const workspace = useContext(Workspace);
  return (
    <footer>
      {replyRef && document.querySelector("form.composer") && (
        <button
          className="btn small attach-reply"
          aria-keyshortcuts="Meta+Enter Control+Enter"
          title="Attach reply to current draft · ⌘/Ctrl Enter"
          onClick={() =>
            run(() => {
              if (!workspace.pick(replyRef)) api.showRefusal("Draft unavailable");
              else workspace.focusComposer?.();
            })
          }
        >
          Attach reply <Kbd of={KEYS.palette.attachReply} />
        </button>
      )}
      {line.beside && (
        <button className="btn small" onClick={() => run(line.beside!)}>
          Split
        </button>
      )}
      <button className="btn small primary" onClick={() => run(() => writeTo(line.label))}>
        Write
      </button>
    </footer>
  );
}
