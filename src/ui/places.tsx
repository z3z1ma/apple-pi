import { appResumeLabel, subscribeAppMemory } from "./views/app-memory.ts";
import { useSavedPreviews } from "./app-previews.ts";
import { AppSettingsButton } from "./app-workers.tsx";
// Pins and a short preview stay in the rail; search reaches the entire directory.
import { FindView } from "./app-search.tsx";
import { AppLibraryButton } from "./app-library.tsx";
import { appLibrary, type LibraryApp } from "./api.ts";
import { localOwner } from "./identity.ts";
import { AppBadge, AppGlyph, appTitle } from "./navigation.tsx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useDesktopRail } from "./layout.tsx";
import { openPlace, pinPlace } from "./apps.tsx";
import { SectionToggle, useSection } from "./rail-layout.tsx";
import { formatLabel, ownerLabel, matching, PlaceLibrary, usePlaceDirectory, usePlaceRows } from "./place-library.tsx";

// A full desktop panel can hold more than the phone drawer's short preview.
const PANEL_ROWS = 24;
const DRAWER_ROWS = 5;
const actions = { open: openPlace, pin: pinPlace };

function visibleRows({ pinned, recent, here }: ReturnType<typeof usePlaceRows>, term: string, limit: number) {
  const pins = matching(pinned, term);
  const preview = term ? matching(recent, term) : recent.slice(0, limit);
  const current = recent.find(here);
  if (!term && current && !preview.includes(current)) preview[limit - 1] = current;
  const count = pins.length + preview.length;
  return { pins, preview, count };
}

// Keep this outside the contextual rail panel: it can be hidden when the library is empty.
export function RailPlaceLibrary() {
  return <PlaceLibrary id="places-more" {...actions} />;
}

export function PlacesNav({ dismiss }: { dismiss: () => void }) {
  const desktop = useDesktopRail();
  const { expanded } = useSection("apps");
  const [filter, setFilter] = useState("");
  const directory = usePlaceRows(actions, () => setFilter(""));
  const { all, place, link, layer, visit } = directory;
  const browsing = ["place", "apps"].includes(place.view);
  const term = filter.trim();
  const { pins, preview, count } = visibleRows(directory, term, desktop ? PANEL_ROWS : DRAWER_ROWS);

  return (
    <nav className="places" aria-label="Apps" data-browsing={browsing}>
      <h3 className="label sec-h places-heading">
        {desktop ? (
          <button
            className="section-toggle"
            data-section="apps"
            aria-label="Hide apps"
            title="Hide apps"
            onClick={() => {
              dismiss();
              document
                .querySelector<HTMLButtonElement>(".navigation-scroll .browse-apps, .navigation-more")
                ?.focus({ preventScroll: true });
            }}
          >
            <span className="rail-label">Apps</span>
            <span className="count">{all.length}</span>
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12">
              <path
                d="m2.5 4 3.5 3.5L9.5 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : (
          <SectionToggle section="apps">
            <span className="count">{all.length}</span>
          </SectionToggle>
        )}
        <button
          className="places-browse"
          aria-label="Browse agent and shared apps"
          title={`Browse all ${all.length} apps`}
          popoverTarget="places-more"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16">
            <circle cx="6.5" cy="6.5" r="4.5" />
            <path d="m10 10 4 4" />
          </svg>
        </button>
      </h3>
      {(desktop || expanded) && (
        <div className="places-preview" data-view-list="" data-filtering={!!term || undefined}>
          <FindView
            query={filter}
            openFirst={(split) => visit(pins[0] ?? preview[0], split)}
            change={setFilter}
            count={count}
            total={all.length}
          />
          {pins.map((v) => link(v))}
          <div className="places-list">{preview.map((v) => link(v))}</div>
          {!count && <p className="fact-line">{all.length ? "No matching apps." : "No apps."}</p>}
          {!term && count < all.length && (
            <button
              className="places-more"
              popoverTarget="places-more"
              aria-label={`Browse all ${all.length} apps · ${all.length - count} more`}
              title="Browse agent and shared apps"
            >
              <span className="rail-label">Browse all {all.length} apps</span>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m5 6 3 3 3-3" />
              </svg>
            </button>
          )}
          <div className="app-management">
            <AppLibraryButton open={directory.openApp} />
            <AppSettingsButton />
          </div>
        </div>
      )}
      {layer}
    </nav>
  );
}

// Browsing must not sync the library or load an app. Only show bundled examples
// for verified installations; a similarly named workspace file isn't a match.
function useAppPreviews(views: ReturnType<typeof usePlaceRows>["all"]) {
  const [apps, setApps] = useState<LibraryApp[]>([]);
  const shared =
    localOwner() &&
    views
      .filter((v) => v.agent === "workspace")
      .map((v) => v.revision)
      .join();
  useEffect(() => {
    if (!shared) return;
    const controller = new AbortController();
    void appLibrary(controller.signal).then(setApps, () => {
      if (!controller.signal.aborted) setApps([]);
    });
    return () => controller.abort();
  }, [shared]);
  return (view: (typeof views)[number]) =>
    view.agent === "workspace" &&
    apps.find((a) => a.path === view.path && a.installedRevision === view.revision)?.preview;
}

export function AppGallery() {
  const { state, pinned, recent, all, anchor } = usePlaceDirectory(openPlace);
  const rows = [...pinned.rows, ...recent.rows];
  const snapshot = useSyncExternalStore(subscribeAppMemory, () =>
    JSON.stringify(rows.map((v) => appResumeLabel(state, v))),
  );
  const labels: (string | null)[] = JSON.parse(snapshot);
  const resume = rows.flatMap((view, i) => (labels[i] ? [{ view, label: labels[i] }] : []));
  const preview = useAppPreviews(all);
  const saved = useSavedPreviews(state);
  return (
    <section className="app-gallery" aria-label="Apps">
      <header>
        <h1>Apps</h1>
        <AppLibraryButton open={openPlace} />
      </header>
      {!all.length && <p className="fact-line">No apps in this workspace yet.</p>}
      {!!resume.length && (
        <section className="app-continue" aria-label="Continue">
          <h2>Continue</h2>
          {resume.map(({ view, label }) => (
            <a key={view.path} {...anchor(view)} aria-keyshortcuts="Shift+Enter" title={view.path}>
              <AppGlyph icon={view.icon} />
              <span>
                <bdi>{appTitle(view)}</bdi>
                {view.agent !== "workspace" && <small> · {ownerLabel(view)}</small>}
              </span>
              <strong>
                <bdi>{label}</bdi>
              </strong>
              <AppBadge badge={view.badge} />
            </a>
          ))}
        </section>
      )}
      <div className="app-grid">
        {rows
          .filter((_, i) => !labels[i])
          .map((v) => {
            const capture = saved(v);
            const image = capture ? capture.image : preview(v);
            return (
              <a key={v.path} {...anchor(v)} title={v.path} aria-keyshortcuts="Shift+Enter">
                <span className="app-sample">
                  <AppGlyph icon={v.icon} />
                  {image && (
                    <img
                      key={capture ? capture.at : "example"}
                      src={image}
                      alt=""
                      loading="lazy"
                      title={capture ? `Preview from ${new Date(capture.at).toLocaleString()}` : "Example preview"}
                      onError={(e) => {
                        e.currentTarget.hidden = true;
                      }}
                    />
                  )}
                </span>
                <strong>{appTitle(v)}</strong>
                <AppBadge badge={v.badge} />
                <small>
                  <bdi>{ownerLabel(v)}</bdi> · {formatLabel(v)}
                  {v.pinned && " · Pinned"}
                </small>
              </a>
            );
          })}
      </div>
    </section>
  );
}
