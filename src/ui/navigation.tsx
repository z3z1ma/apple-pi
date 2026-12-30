import { iconPath } from "../core/app-icon.ts";
import { libraryMark } from "./app-marks.ts";
import { useContext, useMemo, type ReactNode } from "react";
import { navigationIcons } from "../core/desktop-preferences.ts";
import type { AppBadge as Badge, AppMetadata } from "../core/page-api.d.ts";
import type { HostState } from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { viewTitle } from "./marks.tsx";
import { paths, type Place } from "./route.ts";
import { useTaskViews } from "./task-views.ts";
import { move, remove, useNavigation, workspaceKey, type Shortcut } from "./navigation-model.ts";
import "./navigation.css";

export const appTitle = (view: { path: string; title?: string }) => view.title || viewTitle(view.path);
const glyphs: Record<(typeof navigationIcons)[number], string> = {
  app: "M2 3h14v12H2zM2 7h14m-9 0v8",
  "git-pull-request":
    "M4 6v6m10 0V6q0-2-2-2H9m2.5-2.5L9 4l2.5 2.5M2 4a2 2 0 1 1 4 0 2 2 0 1 1-4 0m0 10a2 2 0 1 1 4 0 2 2 0 1 1-4 0m10 0a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
  inbox: "M2 10l3-7h8l3 7v5H2zM2 10h4l1 2h4l1-2h4",
  activity: "M1 9h4l2-7 4 14 2-7h4",
  chart: "M2 2v14h14M6 12V9m4 3V4m4 8V7",
  code: "M5 5 1 9l4 4M13 5l4 4-4 4m-2-11-4 14",
  book: "M9 5Q5 2 2 3v11q3-1 7 2 4-3 7-2V3q-3-1-7 2v11",
  calendar: "M2 4h14v12H2zM2 8h14M6 2v4m6-4v4",
  clock: "M2 9a7 7 0 1 1 14 0 7 7 0 1 1-14 0M9 5v4l3 2",
  star: "M9 1.5l2.3 5 5.5.5-4 4 1 5L9 13.5 4.2 16l1-5-4-4 5.5-.5z",
  layers: "M1 6l8-4 8 4-8 4zM1 9l8 4 8-4M1 12l8 4 8-4",
  grid: "M2 2h5v5H2zM11 2h5v5h-5zM2 11h5v5H2zM11 11h5v5h-5z",
  search: "M2 8a6 6 0 1 1 12 0 6 6 0 1 1-12 0m10 4 4 4",
  check: "M2 9l5 5 9-10",
  terminal: "M3 4l5 5-5 5m6 0h6",
  folder: "M2 3h5l2 2h7v10H2z",
};
export function AppGlyph({ icon, className }: { icon: string | undefined; className?: string }) {
  const custom = iconPath(icon);
  // Let the browser check SVG path grammar before drawing an authored mark.
  const mark = custom && CSS.supports("clip-path", `path("${custom}")`) ? custom : libraryMark(icon);
  if (mark)
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        <path d={mark} fill="currentColor" fillRule="evenodd" stroke="none" />
      </svg>
    );
  const name = navigationIcons.find((value) => value === icon) ?? "app";
  return (
    <svg className={className} viewBox="0 0 18 18" aria-hidden="true">
      <path d={glyphs[name]} />
    </svg>
  );
}
function badgeMark({ status, progress, count }: Badge) {
  if (status === "error") return "!";
  if (count !== undefined && count > 0) return count > 99 ? "99+" : count;
  if (progress !== undefined)
    return (
      <span
        className="app-progress"
        style={{ background: `conic-gradient(currentColor ${progress}turn, transparent 0)` }}
      />
    );
  if (status === "active" || count === undefined) return <span className="app-active" />;
  return null;
}
export function AppBadge({ badge }: { badge: Badge | undefined }) {
  if (!badge) return null;
  const mark = badgeMark(badge);
  return (
    mark && (
      <span
        className="place-badge"
        data-app-status={badge.status ?? "normal"}
        role="img"
        aria-label={badge.label}
        title={badge.label}
      >
        {mark}
      </span>
    )
  );
}
export function NavigationToggle({ app, task }: { app: AppMetadata; task?: number }) {
  const { state } = useContext(Workspace);
  const space = state ? workspaceKey(state) : "";
  const nav = useNavigation(space);
  if (!app.appId || !space) return null;
  const id = app.appId;
  const shown = !!nav.apps[id];
  const label = shown ? "Remove from navigation" : "Add to navigation";
  return (
    <button
      type="button"
      className="btn small view-pin navigation-toggle"
      aria-pressed={shown}
      aria-label={label}
      title={label}
      onClick={() => (shown ? remove(space, id) : move(space, id, undefined, false, { task }))}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M2 2h14v14H2zM6 2v14M9 9h5" />
        {!shown && <path d="M11.5 6.5v5" />}
      </svg>
    </button>
  );
}
export function directDestination(place: Place, state: HostState | undefined) {
  const id = new URLSearchParams(location.search).get("destination");
  return (
    !!id &&
    place.view === "place" &&
    !!state?.views.some((v) => v.appId === id && paths.place(v.agent, v.path) === paths.place(place.agent, place.name))
  );
}
export type DestinationSpec = {
  title: string;
  current: boolean;
  icon: ReactNode;
  badge?: ReactNode;
  path?: string;
  open?: () => void;
  description?: string | undefined;
  app?: Shortcut;
  defaultIcon?: string | undefined;
  origin?: string;
};
function activeDestination(id: string, url: string, params: URLSearchParams) {
  const target = new URL(url, location.origin);
  return (
    location.pathname === target.pathname &&
    params.get("destination") === id &&
    params.get("app") === target.searchParams.get("app")
  );
}
export function useAppDestinations(
  state: HostState | undefined,
  apps: Record<string, Shortcut>,
  launch: (path: string) => void,
) {
  const tasks = useMemo(() => {
    const ids = new Set(Object.values(apps).flatMap((app) => (app.task ? [app.task] : [])));
    return ids.size ? state?.tasks.filter((task) => ids.has(task.id)) : undefined;
  }, [apps, state?.tasks]);
  const taskViews = useTaskViews(state, tasks);
  const destinations = new Map<string, DestinationSpec>();
  const params = new URLSearchParams(location.search);
  function add(view: AppMetadata & { path: string }, url: string, origin: string, task?: number) {
    if (!view.appId) return;
    const id = view.appId;
    const app = apps[id];
    if (!app || app.task !== task) return;
    const path = `${url}${task ? "&" : "?"}destination=${id}`;
    const current = activeDestination(id, url, params);
    destinations.set(id, {
      title: app.label || appTitle(view),
      origin: `${appTitle(view)} · ${origin}`,
      defaultIcon: view.icon,
      icon: <AppGlyph icon={app.icon ?? view.icon} />,
      badge: <AppBadge badge={view.badge} />,
      description: view.badge?.label,
      app,
      current,
      path,
      open: () => launch(path),
    });
  }
  if (!state || !Object.keys(apps).length) return { destinations, active: false };
  for (const v of state.views) add(v, paths.place(v.agent, v.path), v.agent);
  for (const task of tasks ?? [])
    for (const v of taskViews.get(task.id) ?? []) add(v, paths.task(task.id, v.path), `Task ${task.id}`, task.id);
  const active = [...destinations.values()].some((d) => d.current);
  return { destinations, active };
}
