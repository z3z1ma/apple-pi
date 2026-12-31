import { useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";
import { useTiers, type Need } from "./attention.ts";
import { startAgentIn } from "./composer.tsx";
import { Folder } from "./directory-picker.tsx";
import { personalKey, session } from "./identity.ts";
import { MobileAgentSearch } from "./mobile-agent-search.tsx";
import { MobileConversations } from "./mobile-conversations.tsx";
import {
  inScope,
  matchesConversation,
  useMobileRows,
  type Conversation,
  type ConversationFilter as Filter,
} from "./mobile-rows.ts";
import { networkPeer } from "./network-scope.ts";
import { savePreference } from "./preferences.ts";
import { AgentFolders } from "./rail.tsx";
import { useViewRoot } from "./view-root.ts";
import "./agent-browser.css";

const mode = "apple-pi-agent-folders";
const filters = { all: "All", unread: "Unread", needs: "Needs me" };
type Visit = { query: string; filter: Filter; folders: boolean; top: number };
// Only a token goes into history. Keep search terms and scroll positions in
// this tab's memory, including when the keyboard or an async result changes height.
const visits = new Map<string, Visit>();
function useVisit() {
  const [id] = useState<string>(() => history.state?.agentList ?? crypto.randomUUID());
  const key = personalKey(`${session()?.sessionId}:${id}`);
  useLayoutEffect(() => {
    if (!history.state?.agentList) history.replaceState({ ...history.state, agentList: id }, "");
  });
  const [visit, set] = useState<Visit>(
    () =>
      visits.get(key) ?? {
        query: "",
        filter: "all",
        folders: localStorage.getItem(personalKey(mode)) === "true",
        top: 0,
      },
  );
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    visits.set(key, visit);
    if (visits.size > 20) visits.delete(visits.keys().next().value!);
    const node = list.current!;
    const target = visit.top;
    function restore() {
      node.scrollTop = target;
      if (node.scrollTop >= target - 1) stop();
    }
    const observer = new ResizeObserver(restore);
    function stop() {
      observer.disconnect();
      node.removeEventListener("pointerdown", stop);
      node.removeEventListener("wheel", stop);
      node.removeEventListener("keydown", stop);
    }
    if (target) {
      observer.observe(node.firstElementChild!);
      node.addEventListener("pointerdown", stop);
      node.addEventListener("wheel", stop);
      node.addEventListener("keydown", stop);
    }
    restore();
    return () => {
      stop();
      visits.set(key, { ...visit, top: node.scrollTop });
    };
  }, [key, visit]);
  function change(patch: Partial<Visit>) {
    if (patch.folders !== undefined) savePreference(mode, patch.folders, networkPeer ?? undefined);
    set({ ...visit, ...patch, top: 0 });
  }
  return { visit, change, list };
}

function BrowserFilters({
  rows,
  visit,
  change,
}: {
  rows: Conversation[];
  visit: Visit;
  change: (patch: Partial<Visit>) => void;
}) {
  if (visit.folders)
    return (
      <div className="agent-browse-filters">
        <button onClick={() => change({ folders: false })}>‹ Conversations</button>
        <strong>Folders</strong>
      </div>
    );
  return (
    <div className="agent-browse-filters" role="group" aria-label="Filter conversations">
      {(Object.keys(filters) as Filter[]).map((f) => {
        const count = f === "all" ? 0 : rows.filter((row) => matchesConversation(row, "", f)).length;
        return (
          <button key={f} aria-pressed={visit.filter === f} onClick={() => change({ filter: f })}>
            {filters[f]}
            {count > 0 && <span>{count}</span>}
          </button>
        );
      })}
      <button className="agent-folders-toggle" onClick={() => change({ folders: true })}>
        <Folder />
        Folders
      </button>
    </div>
  );
}

export function AgentBrowser({ state, needs }: { state: HostState; needs: Need[] }) {
  const tiers = useTiers(state, needs)!;
  const rows = useMobileRows(state, tiers, needs);
  const { visit, change, list } = useVisit();
  const { filter, folders, query } = visit;
  const suggested = useViewRoot();
  const setFilter = (value: string) => change({ query: value });
  const scoped = rows.filter((row) => inScope(row, filter));
  const found = rows.filter((row) => matchesConversation(row, query, filter));
  return (
    <section className="agent-browser" aria-label="Agents">
      <header>
        <div className="agent-browser-title">
          <h1>Agents</h1>
          <span>{rows.filter((row) => !row.archived).length}</span>
          <button className="btn primary" onClick={() => startAgentIn({ suggested })}>
            <span aria-hidden="true">＋</span> New Agent
          </button>
        </div>
        <label className="agent-browser-search">
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="7.5" cy="7.5" r="5" />
            <path d="m11.5 11.5 4.5 4.5" />
          </svg>
          <input
            type="search"
            aria-label="Search agents"
            maxLength={256}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            placeholder={folders ? "Name, #task or folder" : "Search agents or conversations"}
            value={query}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </label>
        <BrowserFilters rows={rows} visit={visit} change={change} />
      </header>
      <div className="agent-browser-scroll" ref={list}>
        <div>
          {folders ? (
            <AgentFolders state={state} needs={needs} tiers={tiers} filter={query} setFilter={setFilter} />
          ) : (
            <>
              <MobileConversations rows={found} query={query} filter={filter} />
              {query.trim() && <MobileAgentSearch state={state} rows={scoped} query={query} />}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
