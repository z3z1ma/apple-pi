import type { FileTree as TreeModel } from "@pierre/trees";
import { Questions } from "./codebase-questions.tsx";
import { useContext, type KeyboardEvent, type MouseEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { showRefusal } from "./api.ts";
import { clearMenuPoint, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { isMenuKey, menuPoint } from "./evidence-menu.tsx";

// Rows live inside Pierre's shadow root and can be recycled. Read the composed
// event when it arrives; never look up the clicked path via selection or later DOM.
type TreeRow = { element: HTMLElement; path: string; directory: boolean };
export function treeRowFromEvent({ nativeEvent }: { nativeEvent: Event }): TreeRow | undefined {
  const element = nativeEvent
    .composedPath()
    .find((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.type === "item");
  const path = element?.dataset.itemPath;
  return element && path ? { element, path, directory: element.dataset.itemType !== "file" } : undefined;
}

type Action = { label: string; run: () => void };
type TreeMenu = { path: string; actions: Action[] };

async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(path);
  } catch {
    showRefusal("Could not copy to the clipboard.");
  }
}

function folderActions(model: TreeModel, path: string): Action[] {
  const item = model.getItem(path);
  if (!item || !("expand" in item)) return [];
  const expanded = item.isExpanded();
  return [
    {
      label: expanded ? "Collapse folder" : "Expand folder",
      run: () => {
        const present = model.getItem(path);
        if (present && "expand" in present) {
          if (expanded) present.collapse();
          else present.expand();
        }
      },
    },
  ];
}

function actionsForRow(
  root: string,
  model: TreeModel,
  row: TreeRow,
  onOpen: (path: string, pin: boolean) => void,
  ask: (target: { path: string }) => void,
): TreeMenu {
  const path = row.path.replace(/\/$/, "");
  const actions = row.directory
    ? folderActions(model, row.path)
    : [
        { label: "Open file", run: () => onOpen(path, false) },
        { label: "Open and pin tab", run: () => onOpen(path, true) },
      ];
  return {
    path,
    actions: [
      ...actions,
      { label: row.directory ? "Ask about folder…" : "Ask about file…", run: () => ask({ path: row.path }) },
      { label: "Copy relative path", run: () => void copyPath(path) },
      { label: "Copy absolute path", run: () => void copyPath(`${root.replace(/\/$/, "")}/${path}`) },
    ],
  };
}

function isSecondaryDown(event: MouseEvent) {
  return event.button === 2 || (event.button === 0 && event.ctrlKey && navigator.platform.startsWith("Mac"));
}

export function useTreeMenu(root: string, model: TreeModel, onOpen: (path: string, pin: boolean) => void) {
  const { ask } = useContext(Questions);
  const ref = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<TreeMenu | null>(null);
  const close = () => {
    if (ref.current?.matches(":popover-open")) ref.current.hidePopover();
  };
  const open = (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, row: TreeRow, point: MenuPoint) => {
    event.preventDefault();
    event.stopPropagation();
    close();
    flushSync(() => setTarget(actionsForRow(root, model, row, onOpen, ask)));
    const menu = ref.current!;
    showMenu(menu, event.currentTarget, point, true);
    menu.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };
  return {
    events: {
      // Prevent the browser from moving focus to the row under a right-click;
      // native popover dismissal can then restore the focus that was there before.
      onMouseDownCapture: (event: MouseEvent<HTMLElement>) => {
        if (isSecondaryDown(event) && treeRowFromEvent(event)) event.preventDefault();
      },
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (event.defaultPrevented) return;
        const row = treeRowFromEvent(event);
        if (row) open(event, row, { x: event.clientX, y: event.clientY });
      },
      onKeyDownCapture: (event: KeyboardEvent<HTMLElement>) => {
        if (!isMenuKey(event) || event.defaultPrevented) return;
        const row = treeRowFromEvent(event);
        if (row) open(event, row, menuPoint(row.element));
      },
    },
    layer: (
      <div
        className="row-menu evidence-menu codebase-tree-menu"
        popover="auto"
        role="menu"
        aria-label={target ? `Actions for ${target.path}` : "File explorer actions"}
        ref={ref}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key === "Tab") close();
          else onMenuKeys(event);
        }}
        onToggle={(event) => {
          if (event.newState === "closed" && !event.currentTarget.matches(":popover-open")) {
            clearMenuPoint(event.currentTarget);
            setTarget(null);
          }
        }}
      >
        {target && (
          <>
            <span className="evidence-menu-label" aria-hidden="true">
              {target.path}
            </span>
            {target.actions.map(({ label, run }) => (
              <button key={label} type="button" role="menuitem" tabIndex={-1} onClick={() => (close(), run())}>
                {label}
              </button>
            ))}
          </>
        )}
      </div>
    ),
  };
}
