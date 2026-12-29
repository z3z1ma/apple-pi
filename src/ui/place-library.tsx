import { AppSettingsButton } from "./app-workers.tsx";
import { appTitle, AppGlyph, AppBadge } from "./navigation.tsx";
import { workspaceKey, navigationDrop } from "./navigation-model.ts";
// The rail and the title switcher browse the same host listing, without opening any files.
import { useContext, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { AppLibraryButton } from "./app-library.tsx";
import { session } from "./identity.ts";
import { useLibraryTrust } from "./view-trust.ts";
import { DeleteApp, DeletedApps } from "./place-trash.tsx";
import { showRefusal, type HostState } from "./api.ts";
import { Workspace } from "./views/host.tsx";
import { short } from "./views/file-facts.ts";
import { useFileMenu } from "./file-menu.tsx";
import { PinGlyph, SplitGlyph, viewTitle } from "./marks.tsx";
import { useRailList } from "./rail-layout.tsx";
import { openSplit, paths, useRoute, workspaceHref } from "./route.ts";
import { When, fullTime } from "./time.tsx";
import "./places.css";

type Place = HostState["views"][number];
type Address = Pick<Place, "agent" | "path">;
type Actions = { open: (agent: string, path: string) => void; pin: (view: Place) => void };
const old = (view: Place) => (!view.pinned && Date.now() - Date.parse(view.changed) > 7 * 864e5) || undefined;
const modified = (event: KeyboardEvent) => event.metaKey || event.ctrlKey || event.altKey;
const address = (view: Address) => paths.place(view.agent, view.path);
export const ownerLabel = (view: Place) => (view.agent === "workspace" ? "Shared" : view.agent);
export const formatLabel = (view: Place) => (/\.html$/i.test(view.path) ? "HTML" : "JSON");

export function matching(rows: Place[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) return rows;
  return rows.filter((v) => {
    const haystack =
      `${appTitle(v)} ${viewTitle(v.path)} ${ownerLabel(v)} ${v.agent} ${v.path} ${v.revision}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

// Keep anchors and their sibling controls native. Move real focus, not the current page.
function move(event: KeyboardEvent, step: string) {
  const list = event.currentTarget.closest<HTMLElement>("[data-view-list]")!;
  const rows = Array.from(list.querySelectorAll<HTMLAnchorElement>("a.place"));
  const focused = (event.target as HTMLElement).closest(".place-row")?.querySelector("a");
  const index = focused ? rows.indexOf(focused) : -1;
  const search = list.querySelector<HTMLInputElement>(".places-find input");
  if (step === "ArrowUp" && index === 0 && search) return search.focus();
  const next = {
    Home: 0,
    End: -1,
    ArrowDown: Math.min(index + 1, rows.length - 1),
    ArrowUp: index < 0 ? -1 : index - 1,
  }[step];
  if (next !== undefined) rows.at(next)?.focus();
}

function rowKey(event: KeyboardEvent, onPin: () => void) {
  if (modified(event)) return;
  if (!["p", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "p") {
    if (!event.repeat) onPin();
  } else move(event, event.key);
}

export function FindView({
  query,
  openFirst,
  change,
  count,
  total,
  library = false,
}: {
  query: string;
  openFirst: (split: boolean) => void;
  change: (query: string) => void;
  count: number;
  total: number;
  library?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || modified(event)) return;
    if (event.key === "Escape" && query) change("");
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") move(event, event.key);
    else if (event.key === "Enter") openFirst(event.shiftKey);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <div className="places-find">
      <input
        type="text"
        autoFocus={library && !matchMedia("(pointer: coarse)").matches}
        ref={field}
        placeholder={library ? "Name, agent, format or revision" : "Find an app"}
        aria-label={library ? "Search apps" : "Find an app"}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => change(event.currentTarget.value)}
        onKeyDown={keys}
      />
      {query && (
        <button
          className="places-clear"
          aria-label="Clear search"
          onClick={() => {
            change("");
            field.current?.focus();
          }}
        >
          ×
        </button>
      )}
      {(library || query) && (
        <span className="count" role="status">
          {count} of {total}
        </span>
      )}
    </div>
  );
}

export function usePlaceDirectory(open: Actions["open"], close?: () => void) {
  const { state } = useContext(Workspace);
  const all = state?.views ?? [];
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
  const { place } = useRoute();
  const here = (v: Address) => place.view === "place" && paths.place(place.agent, place.name) === address(v);
  function visit(v: Address | undefined, split = false) {
    if (!v) return;
    close?.();
    if (split) openSplit(address(v));
    else if (!here(v)) open(v.agent, v.path);
    else document.querySelector<HTMLElement>("#drawer:popover-open")?.hidePopover();
  }
  function anchor(v: Place) {
    return {
      href: workspaceHref(address(v)),
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (event.metaKey || event.ctrlKey) return;
        event.preventDefault();
        visit(v, event.shiftKey);
      },
    };
  }
  return { state, all, pinned, recent, place, here, visit, anchor };
}

export function usePlaceRows({ open, pin }: Actions, close: () => void) {
  const { state, all, pinned, recent, place, here, visit, anchor } = usePlaceDirectory(open, close);
  const trust = useLibraryTrust(state);
  const [removing, setRemoving] = useState<{ view: Place; row: HTMLElement }>();
  const menu = useFileMenu();
  function source(v: Place, library: boolean, saved: string | undefined) {
    return (
      <span className="place-source rail-label">
        {saved && `${saved} · `}
        <bdi>{ownerLabel(v)}</bdi> · {formatLabel(v)}
        {library && ` · ${short(v.revision)}`}
      </span>
    );
  }
  function link(v: Place, library = false) {
    const saved = trust.saved(v);
    const title = appTitle(v);
    const toggle = () => pin(v);
    const pinLabel = v.pinned ? "Unpin" : "Pin";
    function actions(event: MouseEvent<HTMLElement>) {
      const row = event.currentTarget.closest<HTMLElement>(".place-row")!;
      const extra = [
        {
          label: pinLabel,
          detail: v.pinned ? "Remove from pinned apps" : "Keep in pinned apps",
          run: toggle,
          keepLibrary: true,
        },
      ];
      if (saved)
        extra.push({
          label: "Forget trust",
          detail: "Review before opening here again. Direct action permissions stay unchanged.",
          keepLibrary: false,
          run: () => {
            void trust.forget(v).catch((e: Error) => showRefusal(e.message));
          },
        });
      if (session()?.person.role === "owner")
        extra.push({
          label: "Delete app…",
          detail: "Move this file to Deleted for everyone",
          keepLibrary: true,
          run: () => setRemoving({ view: v, row }),
        });
      menu.view(event, v, () => visit(v), extra);
    }
    return (
      <div
        key={v.path}
        className="place-row"
        data-old={old(v)}
        onKeyDown={(event) => rowKey(event, toggle)}
        onContextMenu={actions}
      >
        <a
          className="place"
          {...(v.pinned ? pinned : recent).drag(
            v,
            address(v),
            state && v.appId ? navigationDrop(workspaceKey(state), v.appId, {}) : undefined,
          )}
          {...anchor(v)}
          title={`${title} · ${ownerLabel(v)} · ${formatLabel(v)}\nChanged ${fullTime(v.changed)}\nCreated ${fullTime(v.created)}\n${v.path} · ${short(v.revision)}`}
          aria-current={here(v) ? "page" : undefined}
          aria-keyshortcuts="p Shift+Enter"
        >
          <span className="place-name rail-label">{title}</span>
          <AppGlyph className="rail-symbol" icon={v.icon} />
          {source(v, library, saved)}
          <AppBadge badge={v.badge} />
          {(!v.pinned || library) && <When at={v.changed} />}
        </a>
        {library && (
          <button
            className="place-split"
            title="Open in split · Shift + Enter"
            aria-label={`Open ${title} in split`}
            onClick={() => visit(v, true)}
          >
            <SplitGlyph />
          </button>
        )}
        <button
          className="pin"
          aria-pressed={v.pinned}
          aria-label={`${pinLabel} ${title}`}
          aria-keyshortcuts="p"
          title={`${pinLabel} · p`}
          onClick={toggle}
        >
          <PinGlyph on={v.pinned} />
        </button>
        <button
          className="place-actions"
          title="App actions"
          aria-label={`Actions for ${title}`}
          aria-haspopup="menu"
          onClick={actions}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
            <circle cx="3" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="13" cy="8" r="1.4" />
          </svg>
        </button>
      </div>
    );
  }
  const layer = (
    <>
      {menu.layer}
      {removing && (
        <DeleteApp
          view={removing.view}
          row={removing.row}
          current={all.some(
            (v) =>
              v.path === removing.view.path && v.revision === removing.view.revision && v.agent === removing.view.agent,
          )}
          close={() => setRemoving(undefined)}
        />
      )}
    </>
  );
  const openApp = (agent: string, path: string) => visit({ agent, path });
  return { all, pinned: pinned.rows, recent: recent.rows, here, visit, openApp, link, layer, place };
}

function sortRows(rows: Place[], order: string) {
  if (order === "name") rows.sort((a, b) => appTitle(a).localeCompare(appTitle(b)));
  if (order === "changed") rows.sort((a, b) => Date.parse(b.changed) - Date.parse(a.changed));
  if (order === "owner") rows.sort((a, b) => ownerLabel(a).localeCompare(ownerLabel(b)));
}

function LibraryContents({ actions, close }: { actions: Actions; close: () => void }) {
  const { all, pinned, recent, visit, openApp, link, layer } = usePlaceRows(actions, close);
  const [deleted, setDeleted] = useState(false);
  const [query, setQuery] = useState("");
  const [pinsOnly, setPinsOnly] = useState(false);
  const [order, setOrder] = useState("rail");
  const list = useRef<HTMLDivElement>(null);
  const rows = matching(pinsOnly ? [...pinned] : [...pinned, ...recent], query);
  sortRows(rows, order);
  const reset = () => list.current?.scrollTo(0, 0);
  if (deleted) return <DeletedApps back={() => setDeleted(false)} />;
  return (
    <>
      <div className="places-options">
        <strong>Apps</strong>
        <button
          className="btn small"
          aria-pressed={pinsOnly}
          onClick={() => {
            setPinsOnly(!pinsOnly);
            reset();
          }}
        >
          <PinGlyph on={pinsOnly} /> Pinned {pinned.length}
        </button>
        <select
          aria-label="Sort apps"
          value={order}
          onChange={(event) => {
            setOrder(event.target.value);
            reset();
          }}
        >
          <option value="rail">Rail order</option>
          <option value="changed">Changed</option>
          <option value="name">Name</option>
          <option value="owner">Owner</option>
        </select>
        <button className="places-clear" aria-label="Close apps" onClick={close}>
          ×
        </button>
      </div>
      <FindView
        library
        query={query}
        openFirst={(split) => visit(rows[0], split)}
        change={(value) => {
          setQuery(value);
          reset();
        }}
        count={rows.length}
        total={all.length}
      />
      <div className="places-overflow-list" ref={list}>
        {rows.map((v) => link(v, true))}
        {!all.length && <p className="fact-line">No agent or shared apps. Task apps live in Tasks.</p>}
        {!!all.length && !rows.length && (
          <p className="fact-line">
            {pinsOnly ? "No matching pinned apps." : "No matching agent or shared apps. Task apps live in Tasks."}{" "}
            <button
              className="link"
              onClick={() => {
                setQuery("");
                setPinsOnly(false);
              }}
            >
              Show all
            </button>
          </p>
        )}
      </div>
      <div className="places-footer">
        <AppLibraryButton open={openApp} />
        <AppSettingsButton />
        {!!all.length && <span className="places-hints fact-line">↑↓ Move · Enter Open · ⇧↵ Split · P Pin</span>}
        {session()?.person.role === "owner" && (
          <button className="btn small" onClick={() => setDeleted(true)}>
            Deleted
          </button>
        )}
      </div>
      {layer}
    </>
  );
}

export function PlaceLibrary({ id, ...actions }: Actions & { id: string }) {
  const layer = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  return (
    <div
      popover="auto"
      id={id}
      ref={layer}
      className="places-more-layer"
      data-view-list=""
      role="dialog"
      aria-label="App library"
      onClick={(event) => {
        // A context action may put focus in the composer or open a split behind the library.
        if ((event.target as Element).closest('[role="menuitem"]')) event.currentTarget.hidePopover();
      }}
      onToggle={(event) => {
        if (event.target === event.currentTarget) setShown(event.newState === "open");
      }}
    >
      {shown && <LibraryContents actions={actions} close={() => layer.current?.hidePopover()} />}
    </div>
  );
}
