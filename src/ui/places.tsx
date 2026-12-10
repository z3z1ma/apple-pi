// The views agents keep in their own directories, as places of the workspace: plain names, the current one selected,
// the human's pins first, then the rest by when their file last changed, older ones dimmer. Those that do not fit in the
// space the navigation gives them are behind one control.
import { useContext, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { openPlace, Workspace } from "./instruments.tsx";
import { PinGlyph, viewTitle } from "./marks.tsx";
import { fullTime, When } from "./shell.tsx";
import { paths, useRoute } from "./route.ts";
import { useFileMenu } from "./file-menu.tsx";
import "./places.css";

type Place = HostState["views"][number];

const WEEK = 7 * 864e5;
const pin = (v: Place) =>
  api.operation("link", { from: "human", relation: v.pinned ? "unpinned" : "pinned", to: `file:${v.path}` });

export function PlacesNav() {
  const menu = useFileMenu();
  const all = useContext(Workspace).state?.views ?? [];
  const views = all.filter((v) => !v.pinned);
  const { place } = useRoute();
  const list = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(views.length);
  const here = (v: Place) =>
    place.view === "place" && paths.place(place.agent, place.name) === paths.place(v.agent, v.path);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const items = [...box.children] as HTMLElement[];
    const inside = (item: HTMLElement) =>
      item.offsetLeft + item.offsetWidth <= box.clientWidth && item.offsetTop + item.offsetHeight <= box.clientHeight;
    const observer = new ResizeObserver(() => setFit(items.filter(inside).length));
    observer.observe(box);
    return () => observer.disconnect();
  }, [views.map((v) => v.path).join("\n")]);
  if (!all.length) return null;
  const onKey = (v: Place) => (event: KeyboardEvent) => {
    if (event.key !== "p" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    pin(v);
  };
  const link = (v: Place, hidden = false) => (
    <div
      key={v.path}
      className="place-row"
      data-old={(!v.pinned && Date.now() - Date.parse(v.changed) > WEEK) || undefined}
      style={hidden ? { visibility: "hidden" } : undefined}
      onContextMenu={(event) =>
        menu.view(
          event,
          v.path,
          v.revision,
          () => {
            document.getElementById("places-more")?.hidePopover();
            openPlace(v.agent, v.path);
          },
          [
            {
              label: v.pinned ? "Unpin" : "Pin",
              detail: v.pinned ? "Remove from pinned views" : "Keep in pinned views",
              run: () => void pin(v),
            },
          ],
        )
      }
    >
      <a
        className="place"
        href={paths.place(v.agent, v.path)}
        title={`${v.agent} · ${fullTime(v.created)}`}
        aria-current={here(v) ? "page" : undefined}
        aria-keyshortcuts="p"
        onKeyDown={onKey(v)}
        onClick={(e) => (
          e.preventDefault(),
          document.getElementById("places-more")?.hidePopover(),
          openPlace(v.agent, v.path)
        )}
      >
        {viewTitle(v.path)}
        {!v.pinned && <When at={v.changed} />}
      </a>
      <button
        className="pin"
        aria-pressed={v.pinned}
        aria-label={`${v.pinned ? "Unpin" : "Pin"} ${viewTitle(v.path)}`}
        aria-keyshortcuts="p"
        title={`${v.pinned ? "Unpin" : "Pin"} · p`}
        onKeyDown={onKey(v)}
        onClick={() => pin(v)}
      >
        <PinGlyph on={v.pinned} />
      </button>
    </div>
  );
  const rest = views.slice(fit);
  return (
    <nav className="places" aria-label="Views">
      {all.filter((v) => v.pinned).map((v) => link(v))}
      <div className="places-list" ref={list}>
        {views.map((v, i) => link(v, i >= fit))}
      </div>
      {rest.length > 0 && (
        <>
          <button
            className="places-more"
            popoverTarget="places-more"
            aria-label={`${rest.length} more views`}
            data-here={rest.some(here) || undefined}
          >
            +{rest.length}
          </button>
          <div popover="auto" id="places-more" className="places-more-layer">
            {rest.map((v) => link(v))}
          </div>
        </>
      )}
      {menu.layer}
    </nav>
  );
}
