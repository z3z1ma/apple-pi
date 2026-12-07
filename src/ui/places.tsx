// The views agents keep in their own directories, as places of the workspace: plain names, the current one selected.
// Those that do not fit in the space the navigation gives them are behind one control.
import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";
import { openPlace, Workspace } from "./instruments.tsx";
import { viewTitle } from "./marks.tsx";
import { paths, useRoute } from "./route.ts";
import "./places.css";

type Place = HostState["views"][number];

export function PlacesNav() {
  const views = useContext(Workspace).state?.views ?? [];
  const { place } = useRoute();
  const list = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(views.length);
  const here = (v: Place) => place.view === "place" && paths.place(place.agent, place.name) === paths.place(v.agent, v.path);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const items = [...box.children] as HTMLElement[];
    const inside = (item: HTMLElement) => item.offsetLeft + item.offsetWidth <= box.clientWidth && item.offsetTop + item.offsetHeight <= box.clientHeight;
    const observer = new ResizeObserver(() => setFit(items.filter(inside).length));
    observer.observe(box);
    return () => observer.disconnect();
  }, [views.map((v) => v.path).join("\n")]);
  if (!views.length) return null;
  const link = (v: Place, hidden = false) => (
    <a
      key={v.path}
      className="place"
      href={paths.place(v.agent, v.path)}
      aria-current={here(v) ? "page" : undefined}
      style={hidden ? { visibility: "hidden" } : undefined}
      onClick={(e) => (e.preventDefault(), document.getElementById("places-more")?.hidePopover(), openPlace(v.agent, v.path))}
    >
      {viewTitle(v.path)}
    </a>
  );
  const rest = views.slice(fit);
  return (
    <nav className="places" aria-label="Views">
      <div className="places-list" ref={list}>
        {views.map((v, i) => link(v, i >= fit))}
      </div>
      {rest.length > 0 && (
        <>
          <button className="places-more" popoverTarget="places-more" aria-label={`${rest.length} more views`} data-here={rest.some(here) || undefined}>
            +{rest.length}
          </button>
          <div popover="auto" id="places-more" className="places-more-layer">
            {rest.map((v) => link(v))}
          </div>
        </>
      )}
    </nav>
  );
}
