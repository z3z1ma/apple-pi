import { personalKey } from "./identity.ts";
import { useEffect, useState, type DragEvent as ReactDragEvent } from "react";
import { operation, showRefusal, type HostState, type TrajectoryInfo } from "./api.ts";
import { indexOf, originOf, primaryAgents } from "./facts.ts";
import { decodePreference, savePreference, stringList } from "./preferences.ts";
import { openSplit, paths } from "./route.ts";

const ORDER = "apple-pi-rail-order";
const TYPE = "application/x-apple-pi-rail-agent";

export async function setLifted(t: TrajectoryInfo, lifted: boolean) {
  try {
    return Boolean(
      await operation("link", { from: "human", relation: lifted ? "lifted" : "nested", to: `trajectory:${t.id}` }),
    );
  } catch (error) {
    showRefusal(`Could not move ${t.name}: ${String(error)}`);
    return false;
  }
}

// One stable ordering of ids, projected onto each sibling group. New agents follow the ordered ones.
export function useRailOrder() {
  const [ids, setIds] = useState(() => decodePreference(localStorage.getItem(personalKey(ORDER)), stringList, []));
  const rank = new Map(ids.map((id, i) => [id, i]));
  const position = (t: TrajectoryInfo) => rank.get(t.id) ?? ids.length;
  const compare = (a: TrajectoryInfo, b: TrajectoryInfo) => position(a) - position(b);
  function move(state: HostState, source: TrajectoryInfo, target: TrajectoryInfo, after: boolean) {
    const next = primaryAgents(state)
      .filter((t) => t !== source)
      .sort(compare)
      .map((t) => t.id);
    next.splice(next.indexOf(target.id) + Number(after), 0, source.id);
    savePreference(ORDER, next);
    setIds(next);
  }
  return { compare, move };
}

type Destination = { element: HTMLElement; cue: string; apply: () => void };

function insertion(event: DragEvent, element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return element.matches(".chip")
    ? event.clientX >= box.left + box.width / 2
    : event.clientY >= box.top + box.height / 2;
}

// Active rows and quiet chips are separate groups even when they share a parent.
function sameGroup(source: TrajectoryInfo, target: TrajectoryInfo, drag: HTMLElement, row: HTMLElement) {
  return originOf(source) === originOf(target) && drag.matches(".chip") === row.matches(".chip");
}

function railTarget(
  state: HostState,
  source: TrajectoryInfo,
  drag: HTMLElement,
  event: DragEvent,
  order: ReturnType<typeof useRailOrder>,
): Destination | undefined {
  const row = (event.target as HTMLElement).closest<HTMLElement>(".agents [data-walk]");
  if (!row || row === drag) return;
  const target = indexOf(state).byId.get(row.dataset.id!);
  if (!target || target.cwd !== source.cwd) return;
  const lift = originOf(source) !== null && originOf(target) === null;
  if (!lift && !sameGroup(source, target, drag, row)) return;
  const after = insertion(event, row);
  return {
    element: row,
    cue: after ? "after" : "before",
    apply: async () => {
      if (!lift || (await setLifted(source, true))) order.move(state, source, target, after);
    },
  };
}

export function useRailDrag(state: HostState, filtering: boolean, order: ReturnType<typeof useRailOrder>) {
  const [drag, setDrag] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!drag) return;
    const source = indexOf(state).byId.get(drag.dataset.id!);
    if (!source || !drag.isConnected) return setDrag(null);
    const root = document.documentElement;
    root.dataset.agentDrag = originOf(source) ? "nested" : "root";
    drag.dataset.dragging = "";
    let cue: HTMLElement | undefined;
    function clear() {
      if (cue) delete cue.dataset.agentDrop;
      cue = undefined;
    }
    const destination = (event: DragEvent): Destination | undefined => {
      const element = event.target as HTMLElement;
      const canvas = element.closest<HTMLElement>(".body > .main, .body > .panel");
      if (canvas) return { element: canvas, cue: "split", apply: () => openSplit(paths.trajectory(source.name)) };
      const heading = element.closest<HTMLElement>(".roster-tools");
      if (heading && originOf(source))
        return { element: heading, cue: "lift", apply: () => void setLifted(source, true) };
      return filtering ? undefined : railTarget(state, source, drag, event, order);
    };
    function handle(event: DragEvent) {
      clear();
      if (!event.dataTransfer?.types.includes(TYPE)) return;
      const target = destination(event);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      if (event.type === "drop") {
        setDrag(null);
        target.apply();
      } else {
        cue = target.element;
        cue.dataset.agentDrop = target.cue;
      }
    }
    const end = () => setDrag(null);
    window.addEventListener("dragover", handle, true);
    window.addEventListener("drop", handle, true);
    drag.addEventListener("dragend", end);
    return () => {
      clear();
      delete root.dataset.agentDrag;
      delete drag.dataset.dragging;
      window.removeEventListener("dragover", handle, true);
      window.removeEventListener("drop", handle, true);
      drag.removeEventListener("dragend", end);
    };
  }, [drag, state, filtering, order]);
  return (event: ReactDragEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-walk]");
    if (!row) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TYPE, row.dataset.id!);
    setDrag(row);
  };
}
