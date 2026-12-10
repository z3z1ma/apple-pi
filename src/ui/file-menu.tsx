import { useContext, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, showMenu } from "./context-menu.ts";
import { Workspace } from "./views/host.tsx";
import { openSide } from "./route.ts";

type Action = { label: string; run: () => void };

// One menu per list, outside its measured rows. Each invocation captures the exact
// row and its revision, rather than looking up the selected row when clicked.
export function useFileMenu() {
  const { pick } = useContext(Workspace);
  const menu = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Action[]>([]);
  const show = (event: MouseEvent<HTMLElement>, actions: Action[]) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const source = event.currentTarget;
    flushSync(() => setItems(actions));
    if (menu.current) showMenu(menu.current, source, { x: event.clientX, y: event.clientY });
  };
  const file = (event: MouseEvent<HTMLElement>, path: string, open: () => void, dir: boolean) =>
    show(event, [
      { label: dir ? "Open folder" : "Open file", run: open },
      ...(dir ? [] : [{ label: "Copy reference", run: () => void navigator.clipboard.writeText(`file:${path}`) }]),
    ]);
  const view = (
    event: MouseEvent<HTMLElement>,
    path: string,
    revision: string,
    open: () => void,
    extra: Action[] = [],
  ) => {
    const ref = `file:${path}@${revision}`;
    show(event, [
      { label: "Open view", run: open },
      { label: "Open beside", run: () => openSide(`view:${path}`) },
      { label: "Attach this revision", run: () => pick(ref) },
      { label: "Copy reference", run: () => void navigator.clipboard.writeText(ref) },
      ...extra,
    ]);
  };
  return {
    file,
    view,
    layer: (
      <div
        ref={menu}
        className="row-menu file-menu"
        role="menu"
        popover="auto"
        onContextMenu={(event) => event.stopPropagation()}
        onToggle={(event) => {
          if (event.newState === "closed") clearMenuPoint(event.currentTarget);
        }}
      >
        {items.map(({ label, run }) => (
          <button key={label} role="menuitem" onClick={() => (menu.current?.hidePopover(), run())}>
            {label}
          </button>
        ))}
      </div>
    ),
  };
}
