import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type ReactNode,
} from "react";
import { storedRailLayout } from "../core/desktop-preferences.ts";
import { personalKey } from "./identity.ts";
import { decodePreference, preferenceId, savePreference } from "./preferences.ts";
import { insertion, startRailDrag, trackRailDrag, type Destination } from "./rail-drag.ts";
import { openSplit } from "./route.ts";

const key = "apple-pi-rail-layout";
const read = () => localStorage.getItem(personalKey(key));
const decode = (raw: string | null) => decodePreference(raw, storedRailLayout, { folded: [], order: {} });
type Layout = ReturnType<typeof decode>;
type Section = Layout["folded"][number];
function subscribe(notify: () => void) {
  const scoped = personalKey(key);
  const changed = (e: StorageEvent) => {
    if (!e.key || e.key === scoped) notify();
  };
  addEventListener(scoped, notify);
  addEventListener("storage", changed);
  return () => {
    removeEventListener(scoped, notify);
    removeEventListener("storage", changed);
  };
}
function useLayout() {
  const raw = useSyncExternalStore(subscribe, read);
  return useMemo(() => ({ ...decode(raw), stored: raw !== null }), [raw]);
}
function save(layout: Layout) {
  savePreference(key, layout);
  dispatchEvent(new Event(personalKey(key)));
}

// Only reorder siblings. The list is derived from live records, never reconstructed from stored ids.
export function useRailSort(group: string) {
  const saved = useLayout().order[preferenceId(group)];
  return useMemo(() => {
    const rank = new Map(saved?.map((id, i) => [id, i]));
    return <T,>(items: readonly T[], id: (item: T) => string): T[] => {
      if (!rank.size) return [...items];
      // Old app order contains only fingerprints, so migrate it against live paths.
      const apps = group === "pinned" || group === "recent";
      function position(item: T) {
        const key = id(item);
        const current = rank.get(preferenceId(key));
        if (current !== undefined || !apps) return current ?? rank.size;
        return rank.get(preferenceId(key.replace(/\/apps\/(?=[^/]+$)/, "/instruments/"))) ?? rank.size;
      }
      const positions = new Map(items.map((item) => [item, position(item)]));
      return [...items].sort((a, b) => positions.get(a)! - positions.get(b)!);
    };
  }, [saved, group]);
}

type Source = { row: HTMLElement; id: string; path: string | undefined; drop?: CustomDrop | undefined };
type CustomDrop = (event: globalThis.DragEvent) => Destination | undefined;
function targetFor(event: globalThis.DragEvent, source: Source, group: string, ids: string[]): Destination | undefined {
  const element = event.target as HTMLElement;
  const canvas = element.closest<HTMLElement>(".body > .main, .body > .panel");
  const { path, id } = source;
  if (canvas && path) return { element: canvas, cue: "split", apply: () => openSplit(path) };
  const row = element.closest<HTMLElement>("[data-rail-group]");
  if (!row || row.dataset.railGroup !== group || row === source.row) return;
  const target = row.dataset.railItem!;
  if (!ids.includes(target)) return;
  const after = insertion(event, row);
  return {
    element: row,
    cue: after ? "after" : "before",
    apply: () => {
      const next = ids.filter((item) => item !== id);
      next.splice(next.indexOf(target) + Number(after), 0, id);
      const layout = decode(read());
      layout.order[preferenceId(group)] = next.map(preferenceId);
      save(layout);
    },
  };
}

export function useRailList<T>(group: string, items: readonly T[], id: (item: T) => string) {
  const rows = useRailSort(group)(items, id);
  return { rows, drag: useRailHandles(group, rows, id) };
}

export function useRailHandles<T>(group: string, rows: readonly T[], id: (item: T) => string) {
  const [source, setSource] = useState<Source>();
  useLayoutEffect(() => {
    if (!source) return;
    const ids = rows.map(id);
    if (!source.row.isConnected || !ids.includes(source.id)) return setSource(undefined);
    return trackRailDrag(
      source.row,
      source.path ? "root" : undefined,
      (event) => source.drop?.(event) ?? targetFor(event, source, group, ids),
      () => setSource(undefined),
    );
  });
  function drag(item: T, path?: string, drop?: CustomDrop) {
    const key = id(item);
    return {
      draggable: true,
      "data-rail-group": group,
      "data-rail-item": key,
      onDragStart(event: DragEvent<HTMLElement>) {
        event.stopPropagation();
        event.dataTransfer.clearData();
        startRailDrag(event, preferenceId(key));
        setSource({ row: event.currentTarget, id: key, path, drop });
      },
    };
  }
  return drag;
}

const sections: Section[] = ["apps", "needs", "agents", "machine"];
export function useSections(view: string) {
  // A personal drag order wins over the contextual starting point.
  const first =
    view === "decisions" || view === "catchUp"
      ? "needs"
      : view === "trajectory" || view === "network"
        ? "agents"
        : view === "terminal" || view === "browser"
          ? "machine"
          : "apps";
  return useRailList<Section>("sections", [first, ...sections.filter((s) => s !== first)], (id) => id);
}
export const FoldUnpinnedApps = createContext(false);
export const Sections = createContext<ReturnType<typeof useSections> | null>(null);
export function useSection(section: Section) {
  const preferences = useLayout();
  const initialFold = useContext(FoldUnpinnedApps);
  const expanded = preferences.stored ? !preferences.folded.includes(section) : !(section === "apps" && initialFold);
  function setExpanded(open: boolean) {
    const layout = decode(read());
    if (!preferences.stored && initialFold && section !== "apps") layout.folded.push("apps");
    layout.folded = layout.folded.filter((s) => s !== section);
    if (!open) layout.folded.push(section);
    save(layout);
  }
  return { expanded, setExpanded };
}
const labels = { apps: "Apps", needs: "Needs you", agents: "Agents", machine: "Machine" };
export function SectionToggle({ section, children }: { section: Section; children?: ReactNode }) {
  const list = useContext(Sections)!;
  const { expanded, setExpanded } = useSection(section);
  return (
    <button
      type="button"
      className="section-toggle"
      {...list.drag(section)}
      data-section={section}
      aria-expanded={expanded}
      aria-label={labels[section]}
      title={`${expanded ? "Collapse" : "Expand"} ${labels[section]} · Drag to reorder`}
      onClick={() => setExpanded(!expanded)}
    >
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
        <path
          d="m4 2.5 3.5 3.5L4 9.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="rail-label">{labels[section]}</span> {children}
    </button>
  );
}
