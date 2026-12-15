// The views agents keep in their own directories, as places of the workspace: plain names, the current one selected,
// the human's pins first, then the rest by when their file last changed, older ones dimmer. Those that do not fit in the
// recent preview are in a searchable list. The preview does not shrink when the roster grows.
import { useContext, useState, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { openPlace, Workspace } from "./instruments.tsx";
import { PinGlyph, viewTitle } from "./marks.tsx";
import { fullTime, When } from "./shell.tsx";
import { workspaceHref, openSplit, paths, useRoute } from "./route.ts";
import { useFileMenu } from "./file-menu.tsx";
import { SectionToggle, useRailList, useSection } from "./rail-layout.tsx";
import "./places.css";

type Place = HostState["views"][number];

const WEEK = 7 * 864e5;
const RECENT_VIEWS = 5;
const pin = (v: Place) =>
  api.operation("link", { from: "human", relation: v.pinned ? "unpinned" : "pinned", to: `file:${v.path}` });

export function PlacesNav() {
  const menu = useFileMenu();
  const all = useContext(Workspace).state?.views ?? [];
  const { expanded } = useSection("instruments");
  const pinned = useRailList(
    "pinned",
    all.filter((v) => v.pinned),
    (v) => v.path,
  );
  const recent = useRailList(
    "recent",
    all.filter((v) => !v.pinned),
    (v) => v.path,
  );
  const views = recent.rows;
  const { place } = useRoute();
  const [search, setSearch] = useState("");
  const here = (v: Place) =>
    place.view === "place" && paths.place(place.agent, place.name) === paths.place(v.agent, v.path);
  const current = views.find(here);
  const preview =
    current && !views.slice(0, RECENT_VIEWS).includes(current)
      ? [...views.slice(0, RECENT_VIEWS - 1), current]
      : views.slice(0, RECENT_VIEWS);
  const rest = views.filter((view) => !preview.includes(view));
  const query = search.trim().toLowerCase();
  const matches = rest.filter((view) =>
    `${viewTitle(view.path)} ${view.agent} ${view.path}`.toLowerCase().includes(query),
  );
  if (!all.length) return null;
  const onKey = (v: Place) => (event: KeyboardEvent) => {
    if (event.key !== "p" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    pin(v);
  };
  const link = (v: Place) => (
    <div
      key={v.path}
      className="place-row"
      data-old={(!v.pinned && Date.now() - Date.parse(v.changed) > WEEK) || undefined}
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
        {...(v.pinned ? pinned : recent).drag(v, paths.place(v.agent, v.path))}
        href={workspaceHref(paths.place(v.agent, v.path))}
        title={`${viewTitle(v.path)} · ${v.agent} · ${fullTime(v.created)}`}
        aria-current={here(v) ? "page" : undefined}
        aria-keyshortcuts="p"
        onKeyDown={onKey(v)}
        onClick={(e) => (
          e.preventDefault(),
          document.getElementById("places-more")?.hidePopover(),
          e.shiftKey ? openSplit(paths.place(v.agent, v.path)) : openPlace(v.agent, v.path)
        )}
      >
        <span className="place-name rail-label">{viewTitle(v.path)}</span>
        <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 3h11v10h-11zM2.5 6h11m-7 0v7" />
        </svg>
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
  return (
    <nav className="places" aria-label="Views">
      <h3 className="label sec-h places-heading">
        <SectionToggle section="instruments">
          <span className="count">{all.length}</span>
        </SectionToggle>
      </h3>
      {expanded && (
        <>
          {pinned.rows.map((v) => link(v))}
          <div className="places-list">{preview.map((v) => link(v))}</div>
          {rest.length > 0 && (
            <>
              <button
                className="places-more"
                popoverTarget="places-more"
                aria-label={`${rest.length} more views`}
                title={`${rest.length} more views`}
              >
                <span className="rail-label">{rest.length} more views</span>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m5 6 3 3 3-3" />
                </svg>
              </button>
              <div
                popover="auto"
                id="places-more"
                className="places-more-layer"
                onToggle={(event) => {
                  if (event.newState === "open") event.currentTarget.querySelector("input")?.focus();
                  else setSearch("");
                }}
              >
                <div className="places-search form">
                  <label htmlFor="places-search">More instruments</label>
                  <input
                    id="places-search"
                    placeholder="Search by name or agent…"
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                  />
                  <span className="fact-line" role="status">
                    {matches.length} of {rest.length} views
                  </span>
                </div>
                <div className="places-overflow-list">
                  {matches.map((v) => link(v))}
                  {!matches.length && <p className="fact-line">No matching views.</p>}
                </div>
              </div>
            </>
          )}
          {menu.layer}
        </>
      )}
    </nav>
  );
}
