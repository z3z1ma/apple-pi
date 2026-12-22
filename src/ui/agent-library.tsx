// The roster keeps resumable agents; this library also keeps records of retired agents, addressed by immutable id.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api.ts";
import { isArchived, notDone, type Tiers } from "./attention.ts";
import { Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import { useGrowing } from "./windowing.ts";
import { RetireAction } from "./agent-retire.tsx";
import { session } from "./identity.ts";
import { LeaveCleanup } from "./leave-cleanup.tsx";
import { networkPeer } from "./network-scope.ts";
import "./disclosure.css";
import "./agent-library.css";

type Tab = "archive" | "retired" | "cleanup";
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

export function agentFilterWords(filter: string) {
  return filter
    .trim()
    .toLowerCase()
    .replace(/\bon\s+leave\b/g, "leave")
    .split(/\s+/)
    .filter(Boolean);
}

function Archive({ state, tiers, open }: { state: api.HostState; tiers: Tiers; open: boolean }) {
  const [filter, setFilter] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const archive = state.trajectories.filter((t) => isArchived(tiers, t));
  const words = agentFilterWords(filter);
  const found = archive
    .filter((t) =>
      words.every((word) =>
        [t.name, ...(t.purpose ?? "").split(/\W+/), "leave", "archived", "done"].some((part) =>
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
          aria-label="Search agents on leave"
          placeholder="Search agents on leave"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </label>
      <p className="archive-count" role="status">
        {found.length} of {archive.length} on leave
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
      {found.length === 0 && <p className="empty">{archive.length ? "No match" : "No agents on leave"}</p>}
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
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [tab, open]);
  const owner = !networkPeer && state.workspaceCreatedAt && session()?.person.role === "owner";
  const count = state.trajectories.filter((t) => isArchived(tiers, t)).length;
  return (
    <>
      <span className="library-open">
        <button
          className="archive-open"
          popoverTarget="archive-list"
          title={`Leave · ${count}`}
          onClick={(event) => {
            event.currentTarget.focus();
            setTab("archive");
          }}
        >
          <span className="rail-label">
            Leave <span className="count">{count}</span>
          </span>
          <svg className="rail-symbol" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="1.5" y="4.5" width="13" height="9" rx="1.5" />
            <path d="M6 4.5V2.25h4V4.5M5 5v8M11 5v8" />
          </svg>
        </button>
        <button
          className="retired-open"
          popoverTarget="archive-list"
          title="Retired agents"
          onClick={(event) => {
            event.currentTarget.focus();
            setTab("retired");
          }}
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
        aria-label={{ archive: "Agents on leave", retired: "Retired agents", cleanup: "Clean up inactive agents" }[tab]}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        <div className="library-tabs" role="group" aria-label="Agent history">
          <button aria-pressed={tab === "archive"} onClick={() => setTab("archive")}>
            Leave <span className="count">{count}</span>
          </button>
          <button aria-pressed={tab === "retired"} onClick={() => setTab("retired")}>
            Retired
          </button>
          {owner && (
            <button aria-pressed={tab === "cleanup"} onClick={() => setTab("cleanup")}>
              Cleanup
            </button>
          )}
        </div>
        <div className="library-body" ref={scroller}>
          {owner && (
            <LeaveCleanup key={state.host.id} state={state} tiers={tiers} visible={open && tab === "cleanup"} />
          )}
          <div hidden={tab !== "archive"}>
            <Archive state={state} tiers={tiers} open={open && tab === "archive"} />
          </div>
          {tab === "retired" && open && <Retired state={state} />}
        </div>
      </div>
    </>
  );
}
