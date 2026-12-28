import { navigationAction } from "./navigation-model.ts";
import { useContext, useRef, useState, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, onMenuKeys, showMenu } from "./context-menu.ts";
import { Workspace } from "./views/host.tsx";
import { openSide, openSplit, paths } from "./route.ts";

type Action = { label: string; detail: string; run: () => void; keepLibrary?: boolean };

// One menu per list, outside its measured rows. Each invocation captures the exact
// row and its revision, rather than looking up the selected row when clicked.
export function useRowMenu() {
  const menu = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Action[]>([]);
  const show = (event: MouseEvent<HTMLElement>, actions: Action[]) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    const source = event.currentTarget;
    flushSync(() => setItems(actions));
    if (!menu.current) return;
    if (event.type === "click") {
      const box = source.getBoundingClientRect();
      showMenu(menu.current, source, { x: box.right, y: box.bottom });
      menu.current.querySelector("button")?.focus();
    } else showMenu(menu.current, source, { x: event.clientX, y: event.clientY });
  };
  return {
    show,
    layer: (
      <div
        ref={menu}
        className="row-menu file-menu"
        role="menu"
        onKeyDown={onMenuKeys}
        popover="auto"
        onContextMenu={(event) => event.stopPropagation()}
        onToggle={(event) => {
          if (event.newState === "closed") clearMenuPoint(event.currentTarget);
        }}
      >
        {items.map(({ label, detail, run, keepLibrary }) => (
          <button
            key={label}
            role="menuitem"
            aria-label={label}
            aria-description={detail}
            onClick={(event) => {
              if (keepLibrary) event.stopPropagation();
              menu.current?.hidePopover();
              run();
            }}
          >
            <span>
              {label} <small>{detail}</small>
            </span>
          </button>
        ))}
      </div>
    ),
  };
}

export function useFileMenu() {
  const { pick, state } = useContext(Workspace);
  const { show, layer } = useRowMenu();
  const file = (event: MouseEvent<HTMLElement>, path: string, open: () => void, dir: boolean) =>
    show(event, [
      {
        label: dir ? "Open folder" : "Open file",
        detail: dir ? "Browse this folder" : "Inspect the file contents",
        run: open,
      },
      ...(dir
        ? []
        : [
            {
              label: "Copy reference",
              detail: "Copy the exact file reference",
              run: () => void navigator.clipboard.writeText(`file:${path}`),
            },
          ]),
    ]);
  const view = (
    event: MouseEvent<HTMLElement>,
    { path, revision, appId }: { path: string; revision: string; appId?: string },
    open: () => void,
    extra: Action[] = [],
  ) => {
    const ref = `file:${path}@${revision}`;
    const task = state?.tasks.find((t) => path.startsWith(`${t.dir}/apps/`));
    const action = navigationAction(state, appId, task?.id);
    const split = () => {
      const place = state?.views.find((v) => v.path === path);
      if (place) return openSplit(paths.place(place.agent, path));
      if (task) return openSplit(paths.task(task.id, path));
      openSide(`view:${path}`);
    };
    show(event, [
      { label: "Open app", detail: "Inspect this app", run: open },
      { label: "Open in split", detail: "Keep the current page visible", run: split },
      ...(action ? [action] : []),
      { label: "Attach this revision", detail: "Add the exact revision to the composer", run: () => pick(ref) },
      {
        label: "Copy reference",
        detail: "Copy the exact file reference",
        run: () => void navigator.clipboard.writeText(ref),
      },
      ...extra,
    ]);
  };
  return { file, view, layer };
}
