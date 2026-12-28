// Pins and a short preview stay in the rail; search reaches the entire directory.
import { AppLibraryButton } from "./app-library.tsx";
import { useState } from "react";
import { useDesktopRail } from "./layout.tsx";
import { openPlace, pinPlace } from "./instruments.tsx";
import { SectionToggle, useSection } from "./rail-layout.tsx";
import { FindView, matching, PlaceLibrary, usePlaceRows } from "./place-library.tsx";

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
  const { expanded } = useSection("instruments");
  const [filter, setFilter] = useState("");
  const directory = usePlaceRows(actions, () => setFilter(""));
  const { all, place, link, layer, visit } = directory;
  const browsing = place.view === "place";
  const term = filter.trim();
  const { pins, preview, count } = visibleRows(directory, term, desktop ? PANEL_ROWS : DRAWER_ROWS);

  return (
    <nav className="places" aria-label="Views" data-browsing={browsing}>
      <h3 className="label sec-h places-heading">
        {desktop ? (
          <button
            className="section-toggle"
            data-section="instruments"
            aria-label="Hide instruments"
            title="Hide instruments"
            onClick={() => {
              dismiss();
              document.querySelector<HTMLButtonElement>(".browse-instruments")?.focus({ preventScroll: true });
            }}
          >
            <span className="rail-label">Instruments</span>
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
          <SectionToggle section="instruments">
            <span className="count">{all.length}</span>
          </SectionToggle>
        )}
        <button
          className="places-browse"
          aria-label="Browse agent and shared instruments"
          title={`Browse all ${all.length} instruments`}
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
          {!count && <p className="fact-line">{all.length ? "No matching views." : "No instruments."}</p>}
          {!term && count < all.length && (
            <button
              className="places-more"
              popoverTarget="places-more"
              aria-label={`Browse all ${all.length} views · ${all.length - count} more views`}
              title="Browse agent and shared instruments"
            >
              <span className="rail-label">Browse all {all.length} views</span>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="m5 6 3 3 3-3" />
              </svg>
            </button>
          )}
          <AppLibraryButton open={directory.openApp} />
        </div>
      )}
      {layer}
    </nav>
  );
}
