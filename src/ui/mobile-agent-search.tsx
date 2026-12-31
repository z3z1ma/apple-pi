import { useEffect, useState } from "react";
import { introspect, type HostState } from "./api.ts";
import { session } from "./identity.ts";
import { Mark } from "./marks.tsx";
import type { Conversation } from "./mobile-rows.ts";
import { searchPhrase } from "./record-find-model.ts";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";
import "./mobile-agent-search.css";

// Use the workspace index, but only show actual conversation text. A word in
// tool arguments, an image or a thinking block is not a message. Attribute a
// match to the original conversation, not every fork that inherited the entry.
const pageSize = 50;
const messages = `WITH blocks AS (
 SELECT e.trajectory_id AS agent, e.id, f.rowid AS cursor, e.entry,
   CASE WHEN b.type='text' THEN b.atom
        WHEN b.type='object' THEN CASE WHEN b.value ->> '$.type'='text' THEN b.value ->> '$.text' END END AS body
 FROM entry_text f JOIN entries e ON e.rowid=f.rowid
 JOIN json_each(e.entry,CASE WHEN e.type='custom_message' THEN '$.content' ELSE '$.message.content' END) b
 WHERE entry_text MATCH ?1 AND f.rowid < ?2 AND e.trajectory_id IN (SELECT value FROM json_each(?3))
   AND (e.role IN ('user','assistant') OR (e.type='custom_message' AND e.source IN ('human','peer')))
), hits AS MATERIALIZED (
 SELECT agent,id,cursor,json_extract(entry,'$.timestamp') AS at,body,instr(lower(body),lower(?4)) AS p
 FROM blocks WHERE p>0 ORDER BY cursor DESC LIMIT ${pageSize + 1}
)
SELECT agent,id,cursor,at,
 iif(p>31,'…','') || substr(body,max(1,p-30),min(30,p-1)), substr(body,p,length(?4)),
 substr(body,p+length(?4),72) || iif(length(body)>=p+length(?4)+72,'…','')
FROM hits ORDER BY cursor DESC`;

type Passage = { id: string; at: string; before: string; matched: string; after: string };
type Props = { state: HostState; rows: Conversation[]; query: string };

type Match = [agent: string, entry: string, cursor: number, at: string, before: string, matched: string, after: string];
function addMatches(groups: Map<string, Passage>, rows: Match[]) {
  const next = new Map(groups);
  for (const [agent, id, , at, before, matched, after] of rows.slice(0, pageSize)) {
    if (!next.has(agent)) next.set(agent, { id, at, before, matched, after });
  }
  return next;
}

// Back restores the same search depth, not a cached copy of message text.
let lastSearch: { visit: string; query: string; pages: number } | undefined;
function restorePages(visit: string, query: string) {
  return visit && lastSearch?.visit === visit && lastSearch.query === query ? lastSearch.pages : 1;
}
function usePassages(query: string, rows: Conversation[]) {
  const [visit] = useState<string>(() => history.state?.agentList);
  const [depth] = useState(() => restorePages(visit, query));
  const [page, setPage] = useState(1);
  const [groups, setGroups] = useState(new Map<string, Passage>());
  const [cursor, setCursor] = useState(Number.MAX_SAFE_INTEGER);
  const [status, setStatus] = useState<"loading" | "failed" | "more" | "done">("loading");
  // A prolific agent can fill a page. Skip it entirely on the next read.
  const remaining = rows.filter((row) => !groups.has(row.id));
  const ids = JSON.stringify(remaining.map((row) => row.id).sort());
  const count = rows.length;
  useEffect(() => {
    if (status !== "loading") return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const result = await introspect(messages, controller.signal, [searchPhrase(query), cursor, ids, query]);
          if (controller.signal.aborted) return;
          if ("error" in result) return setStatus("failed");
          const next = addMatches(groups, result.rows as Match[]);
          const more = result.rows.length > pageSize && next.size < count;
          if (more) setCursor(result.rows[pageSize - 1]![2] as number);
          setGroups(next);
          if (more && page < depth) {
            setPage(page + 1);
          } else {
            lastSearch = { visit, query, pages: page };
            setStatus(more ? "more" : "done");
          }
        } catch {
          if (!controller.signal.aborted) setStatus("failed");
        }
      },
      groups.size ? 0 : 230,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, ids, cursor, status, groups, count, page, visit, depth]);
  function load() {
    if (status === "more") setPage(page + 1);
    setStatus("loading");
  }
  return { groups, status, load };
}

function Results({ state, rows, query }: Props) {
  const { groups, status, load } = usePassages(query, rows);
  const agents = new Map(rows.map((row) => [row.id, row]));
  return (
    <>
      {[...groups].map(([agent, hit]) => {
        const { name, path, cwd } = agents.get(agent)!;
        return (
          <div key={agent} className="mobile-agent-match">
            <button onClick={() => go(path)} aria-label={`Resume conversation with ${name}`}>
              <Mark state={state} name={name} />
              <span>
                <strong>{name}</strong>
                <small>
                  {cwd?.split("/").at(-1) || cwd} · <When at={hit.at} />
                </small>
              </span>
              <span aria-hidden="true">›</span>
            </button>
            <button
              className="mobile-match-passage"
              aria-label={`Jump to message in ${name}: ${hit.before}${hit.matched}${hit.after}`}
              onClick={() => go(paths.trajectory(name, hit.id))}
            >
              <span dir="auto">
                {hit.before}
                <mark>{hit.matched}</mark>
                {hit.after}
              </span>
            </button>
          </div>
        );
      })}
      <div role="status">
        {status === "loading" && "Searching messages…"}
        {status === "failed" && (
          <>
            Couldn’t search messages. <button onClick={load}>Retry</button>
          </>
        )}
        {status === "more" && <button onClick={load}>Find more conversations</button>}
        {status === "done" && !groups.size && "No matching messages"}
      </div>
    </>
  );
}

export function MobileAgentSearch({ state, rows, query }: Props) {
  const local = rows.filter((row) => !row.peer);
  const ids = JSON.stringify(local.map((row) => row.id).sort());
  const text = query.trim();
  if (!text) return null;
  return (
    <section className="mobile-agent-search" aria-label="Matching messages">
      <h2>In conversations · This workspace</h2>
      {session()?.person.role !== "owner" ? (
        "Open a conversation to search its messages."
      ) : !/[\p{L}\p{N}]/u.test(text) ? (
        "Include a letter or number to search messages."
      ) : local.length ? (
        <Results key={`${ids}:${text}`} state={state} rows={local} query={text} />
      ) : (
        "No matching messages"
      )}
    </section>
  );
}
