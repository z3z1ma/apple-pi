// The roster keeps resumable agents; this library also keeps records of retired agents, addressed by immutable id.
import { useEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { isArchived, notDone, type Tiers } from "./attention.ts";
import { Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import { useGrowing } from "./windowing.ts";
import { RetireAction } from "./agent-retire.tsx";
import "./agent-library.css";

type Tab = "archive" | "retired";
const closeLibrary = () => document.getElementById("archive-list")?.hidePopover();

function RecordLink({
  state,
  name,
  id,
  purpose,
}: {
  state: api.HostState;
  name: string;
  id?: string;
  purpose: string | null;
}) {
  return (
    <button
      className="chip"
      data-agent={id ? undefined : name}
      onClick={() => (closeLibrary(), go(paths.trajectory(id ?? name)))}
      title={purpose ?? name}
    >
      <Mark state={state} name={name} id={id} size="xs" />
      <span>{name}</span>
    </button>
  );
}

function Archive({ state, tiers, open }: { state: api.HostState; tiers: Tiers; open: boolean }) {
  const [filter, setFilter] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const archive = state.trajectories.filter((t) => isArchived(tiers, t));
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = archive
    .filter((t) =>
      words.every((word) =>
        [t.name, ...(t.purpose ?? "").split(/\W+/), "archived", "done"].some((part) =>
          part.toLowerCase().startsWith(word),
        ),
      ),
    )
    .sort((a, b) => (b.last_entry_at ?? b.created_at).localeCompare(a.last_entry_at ?? a.created_at));
  const { marker, drawn } = useGrowing<HTMLParagraphElement>(open ? found.length : 0);
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  return (
    <>
      <label className="archive-filter">
        <input
          ref={field}
          type="search"
          aria-label="Search archive"
          placeholder="Search archive"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </label>
      <p className="archive-count" role="status">
        {found.length} of {archive.length} archived
      </p>
      {open &&
        found.slice(0, drawn).map((t) => (
          <div key={t.id} className="archive-item">
            <RecordLink state={state} name={t.name} purpose={t.purpose} />
            <When at={t.last_entry_at ?? t.created_at} />
            <button
              className="link"
              aria-label={`Restore ${t.name}`}
              onClick={() => (field.current?.focus(), notDone(t.id))}
            >
              Restore
            </button>
            <RetireAction state={state} info={t} className="link" onRetired={closeLibrary} />
            {t.purpose && <span className="library-purpose">{t.purpose}</span>}
          </div>
        ))}
      {open && drawn < found.length && <p ref={marker} />}
      {found.length === 0 && <p className="empty">{archive.length ? "No match" : "No archived agents"}</p>}
    </>
  );
}

type RetiredRecord = { id: string; name: string; purpose: string | null; at: string };
type RetiredPage = { filter: string; offset: number; rows: RetiredRecord[]; error?: string };
const retiredQuery = `SELECT id, name, purpose, retired_at FROM trajectories
WHERE retired_at IS NOT NULL AND (instr(lower(name), lower(?1)) > 0 OR instr(lower(coalesce(purpose, '')), lower(?1)) > 0 OR ?1 = '')
ORDER BY retired_at DESC, id DESC LIMIT ?2 OFFSET ?3`;

function useRetired(filter: string, offset: number, roster: string) {
  const [page, setPage] = useState<RetiredPage | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    setPage(null);
    const failed = (error: string) => {
      if (!abort.signal.aborted) setPage({ filter, offset, rows: [], error });
    };
    api.introspect(retiredQuery, abort.signal, [filter, api.PAGE + 1, offset]).then(
      (result) => {
        if (abort.signal.aborted) return;
        if ("error" in result) return failed(result.error);
        setPage({
          filter,
          offset,
          rows: result.rows.map(([id, name, purpose, at]) => ({
            id: String(id),
            name: String(name),
            purpose: purpose === null ? null : String(purpose),
            at: String(at),
          })),
        });
      },
      (error) => failed(String(error)),
    );
    return () => abort.abort();
  }, [filter, offset, roster]);
  return page?.filter === filter && page.offset === offset ? page : null;
}

function Retired({ state }: { state: api.HostState }) {
  const field = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState("");
  const [offset, setOffset] = useState(0);
  // Re-read when the live roster changes: retiring an agent changes its membership, not the record's id.
  const page = useRetired(filter.trim(), offset, state.trajectories.map((t) => t.id).join(","));
  useEffect(() => field.current?.focus(), []);
  return (
    <>
      <label className="archive-filter">
        <input
          ref={field}
          type="search"
          aria-label="Search retired agents"
          placeholder="Search name or purpose"
          value={filter}
          onChange={(event) => (setFilter(event.target.value), setOffset(0))}
        />
      </label>
      {!page ? (
        <p className="archive-count" role="status">
          Loading retired agents…
        </p>
      ) : page.error ? (
        <p role="alert">{page.error}</p>
      ) : (
        <>
          <p className="archive-count" role="status">
            {page.rows.length
              ? `${offset + 1}–${offset + Math.min(api.PAGE, page.rows.length)} retired · newest first`
              : "No records"}
          </p>
          {page.rows.slice(0, api.PAGE).map((r) => (
            <div key={r.id} className="retired-item archive-item">
              <RecordLink state={state} name={r.name} id={r.id} purpose={r.purpose} />
              <When at={r.at} />
              {r.purpose && <span className="library-purpose">{r.purpose}</span>}
            </div>
          ))}
          {!page.rows.length && <p className="empty">{filter.trim() ? "No match" : "No retired agents"}</p>}
          <div className="library-pages">
            {offset > 0 && (
              <button className="btn small" onClick={() => setOffset(Math.max(0, offset - api.PAGE))}>
                Newer
              </button>
            )}
            {page.rows.length > api.PAGE && (
              <button className="btn small" onClick={() => setOffset(offset + api.PAGE)}>
                Older
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function AgentLibrary({ state, tiers }: { state: api.HostState; tiers: Tiers }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("archive");
  const count = state.trajectories.filter((t) => isArchived(tiers, t)).length;
  return (
    <>
      <span className="library-open">
        <button
          className="archive-open"
          popoverTarget="archive-list"
          title={`Archive · ${count}`}
          onClick={() => setTab("archive")}
        >
          <span className="rail-label">
            Archive <span className="count">{count}</span>
          </span>
          <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 2.5h12v3H2zM3 6v7.5h10V6M6 8.5h4" />
          </svg>
        </button>
        <button
          className="retired-open"
          popoverTarget="archive-list"
          title="Retired agents"
          onClick={() => setTab("retired")}
        >
          <span className="rail-label">Retired</span>
          <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5.75" />
            <path d="M8 4.5v4l2.5 1.5" />
          </svg>
        </button>
      </span>
      <div
        popover="auto"
        id="archive-list"
        className="archive-list agent-library"
        role="region"
        aria-label={tab === "archive" ? "Archived agents" : "Retired agents"}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        <div className="library-tabs" role="group" aria-label="Agent history">
          <button aria-pressed={tab === "archive"} onClick={() => setTab("archive")}>
            Archive <span className="count">{count}</span>
          </button>
          <button aria-pressed={tab === "retired"} onClick={() => setTab("retired")}>
            Retired
          </button>
        </div>
        {tab === "archive" ? <Archive state={state} tiers={tiers} open={open} /> : open && <Retired state={state} />}
      </div>
    </>
  );
}
