import { useLayoutEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";
import { openAgentBrowser } from "./agent-browser-navigation.ts";
import { useTiers, type Need, type Tiers } from "./attention.ts";
import { startAgent } from "./composer.tsx";
import { indexOf } from "./facts.ts";
import { personalKey, session } from "./identity.ts";
import { Mark } from "./marks.tsx";
import { type Conversation, matchesConversation, useMobileRows } from "./mobile-rows.ts";
import { browseAgents, openSwitcher, useMobileHeader } from "./mobile-switcher-header.tsx";
import { decodePreference, stringList } from "./preferences.ts";
import { go, type Place } from "./route.ts";
import "./mobile-switcher.css";

type Workspace = { state: HostState; needs: Need[] };
type SwitchContext = Workspace & { current: string | undefined; previous: string[] };

function conversationKey(place: Place, state: HostState) {
  if (place.view === "network" && place.address.includes("/")) return place.address;
  if (place.view !== "trajectory") return;
  const index = indexOf(state);
  return (index.byId.get(place.name) ?? index.byName.get(place.name))?.id;
}

// Tab-local like the record's saved reading position. Only stable identities
// are remembered. Resolve against the currently accessible rows at open time.
function useRecent(current: string | undefined) {
  const key = personalKey(`apple-pi:conversations:${session()?.sessionId}`);
  const [recent, setRecent] = useState(() => {
    try {
      return decodePreference(sessionStorage.getItem(key), stringList, []);
    } catch {
      return [];
    }
  });
  useLayoutEffect(() => {
    if (!current || recent[0] === current) return;
    const next = [current, ...recent.filter((id) => id !== current)].slice(0, 16);
    setRecent(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Still keep Jump back working in this document when storage is full.
    }
  }, [current, key, recent]);
  return recent;
}
export function MobileAgentSwitcher({ state, needs, place }: Workspace & { place: Place }) {
  const current = conversationKey(place, state);
  const previous = useRecent(current);
  const mobile = useMobileHeader();
  const [shown, show] = useState(false);
  useLayoutEffect(() => {
    if (!mobile) return;
    const open = () => show(true);
    const browse = () => openAgentBrowser();
    const close = () => show(false);
    addEventListener(openSwitcher, open);
    addEventListener(browseAgents, browse);
    addEventListener("popstate", close);
    addEventListener("route", close);
    return () => {
      removeEventListener(openSwitcher, open);
      removeEventListener(browseAgents, browse);
      removeEventListener("popstate", close);
      removeEventListener("route", close);
      close();
    };
  }, [mobile]);
  return (
    shown &&
    mobile && (
      <SwitchSheet current={current} previous={previous} state={state} needs={needs} dismiss={() => show(false)} />
    )
  );
}

function SwitchSheet({ dismiss, ...context }: SwitchContext & { dismiss: () => void }) {
  const { state, needs } = context;
  const dialog = useRef<HTMLDialogElement>(null);
  const tiers = useTiers(state, needs);
  const [query, search] = useState("");
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  function choose(action: () => void) {
    dialog.current?.close();
    action();
  }
  return (
    <dialog
      ref={dialog}
      className="switch-sheet"
      aria-label="Switch agent"
      onClose={dismiss}
      onClick={(event) => {
        if (event.target === dialog.current) dialog.current.close();
      }}
    >
      <div>
        <div className="switch-head">
          <h2>Switch agent</h2>
          <button onClick={() => choose(openAgentBrowser)}>All agents ›</button>
          <button aria-label="Close switcher" onClick={() => dialog.current?.close()}>
            ×
          </button>
        </div>
        {tiers && (
          <SwitchList
            {...context}
            tiers={tiers}
            query={query.trim()}
            visit={(path) => choose(() => go(path, !!history.state?.fromAgents))}
          />
        )}
        <input
          type="search"
          aria-label="Find an agent"
          placeholder="Find an agent…"
          value={query}
          onChange={(event) => search(event.target.value)}
        />
        <button className="switch-new" onClick={() => choose(() => startAgent(state))}>
          ＋ New Agent
        </button>
      </div>
    </dialog>
  );
}

function SwitchList({
  current,
  previous,
  state,
  needs,
  tiers,
  query,
  visit,
}: SwitchContext & { tiers: Tiers; query: string; visit: (path: string) => void }) {
  const rows = useMobileRows(state, tiers, needs);
  const available = rows.filter((row) => row.key !== current && (!row.peer || row.live));
  const byKey = new Map(available.map((row) => [row.key, row]));
  const [last, ...rest] = previous.flatMap((key) => byKey.get(key) ?? []);
  const choices = query
    ? available
        .filter((row) => matchesConversation(row, query, "all"))
        .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
    : rest;
  function choice(row: Conversation, jump = false) {
    const folder = row.cwd?.split("/").at(-1);
    return (
      <button className="switch-choice" data-jump={jump || undefined} key={row.key} onClick={() => visit(row.path)}>
        <Mark name={row.name} state={row.state} id={row.markId} size="lg" needs={row.needs} />
        <span>
          <strong>{row.name}</strong>
          <small>{[folder, row.machine].filter(Boolean).join(" · ")}</small>
        </span>
        {!!row.unread && <i aria-label="Unread" role="img" />}
        {jump && <span aria-hidden="true">↶</span>}
      </button>
    );
  }
  return (
    <div key={query} className="switch-list">
      {!query && last && (
        <>
          <h3>Jump back</h3>
          {choice(last, true)}
        </>
      )}
      {choices.length ? (
        <>
          <h3>{query ? "Matches" : "Recent"}</h3>
          {choices.map((row) => choice(row))}
        </>
      ) : null}
      {!choices.length && (query || !last) && (
        <p role="status">{query ? "No matching agents." : "Your recent conversations will appear here."}</p>
      )}
    </div>
  );
}
