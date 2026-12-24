import { personalKey } from "./identity.ts";
import {
  useCallback,
  useContext,
  useRef,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type DragEvent as ReactDragEvent,
} from "react";
import { operation, peerOperation, showRefusal, type HostState, type TrajectoryInfo } from "./api.ts";
import { ask } from "./controls.tsx";
import { Live, indexOf, originOf, primaryAgents } from "./facts.ts";
import { decodePreference, savePreference, stringList } from "./preferences.ts";
import { openSplit, paths } from "./route.ts";

const ORDER = "apple-pi-rail-order";
const TYPE = "application/x-apple-pi-rail-agent";

export async function detachAgent(t: TrajectoryInfo, peer?: string) {
  try {
    // Older owners accept arbitrary links but only act on the old relation.
    const relation = t.detached === undefined && "lifted" in t ? "lifted" : "detached";
    const params = { from: "human", relation, to: `trajectory:${t.id}` };
    return Boolean(
      peer === undefined ? await operation("record", params) : await peerOperation(peer, "record", params),
    );
  } catch (error) {
    showRefusal(`Could not detach ${t.name}${peer ? ` on ${peer}` : ""}: ${String(error)}`);
    return false;
  }
}

// One stable ordering of ids, projected onto each sibling group. New agents follow the ordered ones.
export function useRailOrder(peer?: string) {
  const key = personalKey(ORDER, peer);
  const subscribe = useCallback(
    (update: () => void) => {
      const changed = (event: StorageEvent) => {
        if (event.key === key || event.key === null) update();
      };
      addEventListener(key, update);
      addEventListener("storage", changed);
      return () => {
        removeEventListener(key, update);
        removeEventListener("storage", changed);
      };
    },
    [key],
  );
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  return useMemo(() => {
    const ids = decodePreference(raw, stringList, []);
    const rank = new Map(ids.map((id, i) => [id, i]));
    const position = (t: TrajectoryInfo) => rank.get(t.id) ?? ids.length;
    const compare = (a: TrajectoryInfo, b: TrajectoryInfo) => position(a) - position(b);
    function move(state: HostState, source: TrajectoryInfo, target: TrajectoryInfo, after: boolean) {
      const next = primaryAgents(state)
        .filter((t) => t.id !== source.id)
        .sort(compare)
        .map((t) => t.id);
      next.splice(next.indexOf(target.id) + Number(after), 0, source.id);
      savePreference(ORDER, next, peer);
      dispatchEvent(new Event(key));
    }
    return { compare, move };
  }, [raw, key, peer]);
}

type Rail = { state: HostState; order: ReturnType<typeof useRailOrder> };
type Owners = ReadonlyMap<string, Rail & { live: boolean }>;
type RecordDrag = Rail & { source: TrajectoryInfo; peer?: string };
const selector = ".agents [data-walk], .agents [data-address]";
function recordDrag(drag: HTMLElement, local: Rail, owners: Owners): RecordDrag | undefined {
  const address = drag.dataset.address;
  if (address) {
    const [peer, id] = address.split("/");
    const rail = owners.get(peer!);
    if (!rail?.live) return;
    const source = indexOf(rail.state).byId.get(id!);
    return source && { ...rail, source, peer: peer! };
  }
  const source = indexOf(local.state).byId.get(drag.dataset.id!);
  return source && { ...local, source };
}

export type Destination = { element: HTMLElement; cue: string; apply: () => void };

export function insertion(event: DragEvent, element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return element.matches(".chip")
    ? event.clientX >= box.left + box.width / 2
    : event.clientY >= box.top + box.height / 2;
}

// Active rows and quiet chips are separate groups even when they share a parent.
function sameGroup(source: TrajectoryInfo, target: TrajectoryInfo, drag: HTMLElement, row: HTMLElement) {
  return originOf(source) === originOf(target) && drag.matches(".chip") === row.matches(".chip");
}

function siblingTarget(event: DragEvent, drag: HTMLElement, { peer, state, source }: RecordDrag) {
  const row = (event.target as HTMLElement).closest<HTMLElement>(selector);
  if (!row || row === drag || row.closest<HTMLElement>("[data-remote-host]")?.dataset.remoteHost !== peer) return;
  const id = peer ? row.dataset.address?.split("/")[1] : row.dataset.id;
  const target = id && indexOf(state).byId.get(id);
  if (!target || target.cwd !== source.cwd) return;
  return { row, target };
}

// A drop on a root looks like a reorder, but changes the branch permanently.
// Invalidate an outstanding confirmation if its owner or source disappears.
function useDropDetach(state: HostState, owners: Owners) {
  const live = useContext(Live);
  const pending = useRef<RecordDrag | null>(null);
  useLayoutEffect(() => {
    const record = pending.current;
    if (!record) return;
    const owner = record.peer ? owners.get(record.peer) : { live, state };
    const source = owner?.live && indexOf(owner.state).byId.get(record.source.id);
    if (!live || !source || originOf(source) !== originOf(record.source)) pending.current = null;
  }, [live, state, owners]);
  useLayoutEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );
  const confirm = useCallback(async (record: RecordDrag) => {
    const { source, peer } = record;
    pending.current = record;
    const accepted = await ask(
      `Detach ${source.name}${peer ? ` on ${peer}` : ""} from ${originOf(source)}?`,
      "This permanently moves the branch to the top level. The parent’s Stop, Leave and Retire actions will no longer include this branch.",
      "Detach",
    );
    if (pending.current !== record) {
      if (accepted) showRefusal("Detach cancelled: the branch or connection changed. Review the current roster.");
      return false;
    }
    pending.current = null;
    return accepted && detachAgent(source, peer);
  }, []);
  return live ? confirm : undefined;
}
type DropDetach = ReturnType<typeof useDropDetach>;

function railTarget(
  record: RecordDrag,
  drag: HTMLElement,
  event: DragEvent,
  confirm: DropDetach,
): Destination | undefined {
  const sibling = siblingTarget(event, drag, record);
  if (!sibling) return;
  const { row, target } = sibling;
  const { source, state, order } = record;
  const detach = originOf(source) !== null && originOf(target) === null;
  if (detach ? !confirm : !sameGroup(source, target, drag, row)) return;
  const after = insertion(event, row);
  return {
    element: row,
    cue: after ? "after" : "before",
    apply: async () => {
      if (!detach || (await confirm?.(record))) order.move(state, source, target, after);
    },
  };
}

// A shared conversation has a split destination, but never an owner record.
// Resolve the source again after every state update, not from transfer text.
function dropTarget(
  event: DragEvent,
  drag: HTMLElement,
  record: RecordDrag | undefined,
  filtering: boolean,
  confirm: DropDetach,
): Destination | undefined {
  const element = event.target as HTMLElement;
  const canvas = element.closest<HTMLElement>(".body > .main, .body > .panel");
  if (canvas) {
    const address = drag.dataset.address;
    const path = address ? paths.remote(address) : paths.trajectory(record!.source.name);
    return { element: canvas, cue: "split", apply: () => openSplit(path) };
  }
  if (!record) return;
  const heading = element.closest<HTMLElement>(".roster-tools");
  if (heading && confirm && originOf(record.source))
    return { element: heading, cue: "detach", apply: () => void confirm(record) };
  return filtering ? undefined : railTarget(record, drag, event, confirm);
}

export function useRailDrag(state: HostState, filtering: boolean, order: Rail["order"], owners: Owners) {
  const confirm = useDropDetach(state, owners);
  const [drag, setDrag] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!drag) return;
    const record = recordDrag(drag, { state, order }, owners);
    if (!drag.isConnected || !drag.draggable || (!record && !drag.dataset.address)) return setDrag(null);
    return trackRailDrag(
      drag,
      confirm && record && originOf(record.source) ? "nested" : "root",
      (event) => dropTarget(event, drag, record, filtering, confirm),
      () => setDrag(null),
    );
  }, [drag, state, filtering, order, owners, confirm]);
  return (event: ReactDragEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(selector);
    if (!row?.draggable) return;
    startRailDrag(event, row.dataset.id!);
    setDrag(row);
  };
}

export function startRailDrag(event: ReactDragEvent, id: string) {
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(TYPE, id);
}

export function trackRailDrag(
  drag: HTMLElement,
  mode: "nested" | "root" | undefined,
  resolve: (event: DragEvent) => Destination | undefined,
  end: () => void,
) {
  const root = document.documentElement;
  if (mode) root.dataset.agentDrag = mode;
  drag.dataset.dragging = "";
  let cue: HTMLElement | undefined;
  function clear() {
    if (cue) delete cue.dataset.agentDrop;
    cue = undefined;
  }
  const handle = (event: DragEvent) => {
    clear();
    if (!event.dataTransfer?.types.includes(TYPE)) return;
    const target = resolve(event);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    if (event.type === "drop") {
      end();
      target.apply();
    } else {
      cue = target.element;
      cue.dataset.agentDrop = target.cue;
    }
  };

  window.addEventListener("dragover", handle, true);
  window.addEventListener("drop", handle, true);
  window.addEventListener("dragend", end, true);
  return () => {
    clear();
    delete root.dataset.agentDrag;
    delete drag.dataset.dragging;
    window.removeEventListener("dragover", handle, true);
    window.removeEventListener("drop", handle, true);
    window.removeEventListener("dragend", end, true);
  };
}
