import { tools } from "./canvas-editor-tools.ts";
import { useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { parseDiagram, type Diagram, type Item, type Point } from "../core/canvas.ts";
import { canvasBounds, center, movingIds } from "../core/canvas-geometry.ts";
import type { CanvasStageHandle } from "./canvas-stage.tsx";
import {
  arrange,
  applyStyle,
  duplicate,
  fragment,
  moveItem,
  removeItems,
  type Tool,
  type Style,
} from "./canvas-editor-model.ts";

type Step = { items: Item[]; selection: string[] };
type Timeline = { past: Step[]; present: Item[]; future: Step[] };
const historyFor = (present: Item[]): Timeline => ({ past: [], present, future: [] });
type Editing = {
  document: Diagram;
  change: (doc: Diagram) => void;
  readOnly: boolean;
  selection: string[];
  select: (ids: string[]) => void;
};

// Keep structurally shared snapshots for local edits only. A different items array
// from the host establishes a new baseline; undo must never revert another author.
function useHistory({ document, change, readOnly, selection, select }: Editing) {
  const { items } = document;
  const [saved, save] = useState(() => historyFor(items));
  const history = saved.present === items ? saved : historyFor(items);
  if (saved !== history) save(history);
  const [error, report] = useState("");
  const current = { items, selection };
  function publish(next: Step, past: Step[], future: Step[], fail: (message: string) => void = report) {
    if (readOnly) return false;
    const doc = { ...document, items: next.items };
    try {
      parseDiagram(doc);
    } catch (e) {
      fail(`Edit not applied. ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
    report("");
    save({ past, present: doc.items, future });
    select(next.selection);
    change(doc);
    return true;
  }
  function commit(next: Item[], ids = selection, fail?: (message: string) => void) {
    if (next === items) return false;
    return publish({ items: next, selection: ids }, [...history.past.slice(-79), current], [], fail);
  }
  const { past, future } = history;
  const before = past.at(-1),
    after = future.at(-1);
  return {
    error,
    report,
    commit,
    baseline: !past.length && !future.length,
    undo: before && (() => publish(before, past.slice(0, -1), [...future, current])),
    redo: after && (() => publish(after, [...past, current], future.slice(0, -1))),
  };
}

const keys = new Map(Object.entries(tools).map(([tool, [key]]) => [key.toLowerCase() as string, tool as Tool]));
const arrows: Record<string, Point> = {
  arrowup: { x: 0, y: -1 },
  arrowdown: { x: 0, y: 1 },
  arrowleft: { x: -1, y: 0 },
  arrowright: { x: 1, y: 0 },
};
function ignore(target: EventTarget) {
  return (
    target instanceof Element && !!target.closest("input,textarea,select,[contenteditable],dialog,[popover],.ce-board")
  );
}
function handleKey(event: KeyboardEvent, run: (key: string) => boolean) {
  if (ignore(event.target) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey) return;
  if (event.currentTarget.querySelector(":popover-open")) return;
  if (event.key === "Enter" && event.target instanceof HTMLButtonElement) return;
  if (!run(event.key.toLowerCase())) return;
  event.stopPropagation();
  event.preventDefault();
}

type Actions = Editing & { stage: RefObject<CanvasStageHandle | null>; choose: (tool: Tool) => void; fit: () => void };
export function useCommands(props: Actions) {
  const {
    document: { items },
    selection,
    readOnly,
    select,
    stage,
    choose,
    fit,
  } = props;
  const history = useHistory(props);
  const { commit, report } = history;
  const ids = new Set(selection);
  const selected = items.filter((item) => ids.has(item.id));
  const modify = (f: (item: Item) => Item, affected = ids) =>
    commit(items.map((item) => (affected.has(item.id) ? f(item) : item)));
  const remove = () => commit(removeItems(items, ids), []);
  const insert = (added: Item[]) => {
    if (!added.length) return;
    commit(
      [...items, ...added],
      added.map((item) => item.id),
    );
  };
  const contents = () => movingIds(items, selection);
  const clone = () => insert(duplicate(fragment(items, contents()), { x: 24, y: 24 }));
  const edit = () => stage.current?.edit(selected[0]!.id);
  const layer = (front: boolean) => {
    const rest = items.filter((item) => !ids.has(item.id));
    commit(front ? [...rest, ...selected] : [...selected, ...rest]);
  };
  const canEdit = selected.length === 1 && selected[0]!.type !== "pen";
  function copy(event: ClipboardEvent) {
    if (ignore(event.target) || !selected.length) return;
    event.preventDefault();
    event.clipboardData.setData(
      "text/plain",
      JSON.stringify({ ...props.document, items: fragment(items, contents()) }),
    );
    if (event.type === "cut" && !readOnly) commit(removeItems(items, contents()), []);
  }
  function paste(event: ClipboardEvent) {
    if (ignore(event.target) || readOnly) return;
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    const at = stage.current!.center();
    try {
      const added = readClipboard(text);
      const old = center(canvasBounds(added));
      insert(duplicate(added, { x: at.x - old.x, y: at.y - old.y }));
    } catch (error) {
      report(`Could not paste. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  function command(key: string, shift: boolean) {
    if (key === "a") {
      select(items.map((item) => item.id));
      return true;
    }
    if (readOnly) return false;
    if (key === "z" || key === "y") {
      (shift || key === "y" ? history.redo : history.undo)?.();
      return true;
    }
    if (key === "d" && ids.size) {
      clone();
      return true;
    }
    return false;
  }
  function mutate(key: string, shift: boolean) {
    if (readOnly || !selected.length) return false;
    const move = arrows[key];
    if (move) {
      const step = shift ? 10 : 1;
      modify((item) => moveItem(item, { x: move.x * step, y: move.y * step }), contents());
    } else if (key === "enter" && canEdit) edit();
    else if (["delete", "backspace"].includes(key)) remove();
    else if (key === "[" || key === "]") layer(key === "]");
    else return false;
    return true;
  }
  function onKeyDown(event: KeyboardEvent) {
    handleKey(event, (key) => {
      if (event.metaKey || event.ctrlKey) return command(key, event.shiftKey);
      if (key === "escape") {
        if (!stage.current?.cancel()) {
          select([]);
          choose("select");
        }
        return true;
      }
      const next = keys.get(key);
      if (next) {
        choose(next);
        return true;
      }
      if (key === "0") fit();
      else if (key === "1") stage.current?.fit();
      else return mutate(key, event.shiftKey);
      return true;
    });
  }
  return {
    ...history,
    selected,
    edit: canEdit ? edit : undefined,
    clone,
    remove,
    layer,
    align: (axis: "x" | "y", position: 0 | 0.5 | 1 | "space") => commit(arrange(items, ids, axis, position)),
    style: (patch: Style) => modify((item) => applyStyle(item, patch)),
    events: { onCopy: copy, onCut: copy, onPaste: paste, onKeyDown },
  };
}

function readClipboard(text: string): Item[] {
  if (/^\s*\{/.test(text)) {
    let obj: unknown;
    try {
      obj = JSON.parse(text);
    } catch {
      /* Plain text may also begin with a brace. */
    }
    if (obj && typeof obj === "object" && "items" in obj) return parseDiagram(obj).items;
  }
  return [{ type: "text", id: "paste", text, x: 0, y: 0, w: 280, h: Math.max(40, text.split("\n").length * 24) }];
}
