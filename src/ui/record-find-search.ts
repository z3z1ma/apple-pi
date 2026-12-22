import { useEffect, useRef, useState } from "react";
import { session } from "./identity.ts";
import { loadedMatches } from "./record-find-loaded.ts";
import { entriesWindow, introspect, type StoredEntry } from "./api.ts";
import {
  batchSize,
  RECORD_FIND_SQL,
  recordFindParams,
  recordHit,
  type RecordHit,
  type TextHit,
  type Scope,
} from "./record-find-model.ts";
import { markCurrent } from "./record-find-reveal.ts";

type Cursor = { index: number; through: number | null };
type Page = { revision: number; offset: number; hits: TextHit[]; error?: string };
const start: Cursor = { index: 0, through: null };

// An entry number is a location, not a search term. Only resolve on submit,
// and only through the reader's ordinary permission- and lineage-aware window.
function useEntryJump(
  trajectory: string | undefined,
  entries: StoredEntry[],
  query: string,
  onJump: (hit: RecordHit) => void,
) {
  const seq = /^#?\d+$/.test(query) ? Number(query.replace(/^#/, "")) : NaN;
  const valid = Number.isSafeInteger(seq);
  const [status, setStatus] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function reset() {
    request.current?.abort();
    setStatus("");
  }
  async function go() {
    if (!trajectory || !valid) return;
    reset();
    const controller = new AbortController();
    request.current = controller;
    const from = location.href;
    setStatus("Looking up entry…");
    try {
      // A centered one-row window can return the preceding entry. Ask for
      // the first row after seq - 1, then reject gaps rather than guessing.
      const row =
        entries.find((item) => item.seq === seq) ??
        (await entriesWindow(trajectory, { after: seq - 1 }, 1, controller.signal))[0];
      if (controller.signal.aborted) return;
      if (location.href !== from) return reset();
      if (row?.seq !== seq) return setStatus(`No entry #${seq} in this record.`);
      setStatus(`Found entry #${seq}.`);
      onJump({ entry: row.entry.id, seq });
    } catch {
      if (!controller.signal.aborted) setStatus("Couldn’t load entry. Try again.");
    }
  }
  return { go, reset, valid, status };
}

function validText(scope: Scope, query: string, loadedOnly: boolean) {
  if (scope === "Entry #") return false;
  return loadedOnly ? query.length > 0 : /[\p{L}\p{N}]/u.test(query);
}

export function useRecordSearch(
  trajectory: string | undefined,
  entries: StoredEntry[],
  onJump: (hit: RecordHit) => void,
) {
  const [text, setText] = useState("");
  const [scope, setScope] = useState<Scope>("All");
  const [cursor, setCursor] = useState(start);
  const [page, setPage] = useState<Page | null>(null);
  const [revision, refresh] = useState(0);
  const callback = useRef(onJump);
  callback.current = onJump;
  const query = text.trim();
  const loadedOnly = session()?.person.role !== "owner";
  const source = useRef(entries);
  source.current = entries;
  const entry = useEntryJump(trajectory, entries, query, onJump);
  const valid = validText(scope, query, loadedOnly);
  const { index, through } = cursor;
  const offset = loadedOnly ? 0 : index - (index % batchSize);
  const ready = page?.revision === revision && page.offset === offset;
  const hit = ready ? page.hits[index - offset] : undefined;
  const searching = valid && !ready;

  useEffect(() => {
    if (!valid || !trajectory) return;
    const abort = new AbortController();
    const params = recordFindParams(query, trajectory, offset, through, scope);
    const timer = setTimeout(
      async () => {
        try {
          if (loadedOnly) return setPage({ revision, offset, hits: loadedMatches(source.current, scope, query) });
          const result = await introspect(RECORD_FIND_SQL, abort.signal, params);
          if (abort.signal.aborted) return;
          if ("error" in result) return setPage({ revision, offset, hits: [], error: result.error });
          setPage({ revision, offset, hits: result.rows.map(recordHit) });
        } catch (error) {
          if (!abort.signal.aborted) setPage({ revision, offset, hits: [], error: String(error) });
        }
      },
      loadedOnly ? 90 : through === null ? 220 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, valid, trajectory, offset, through, scope, revision, loadedOnly]);

  function jump(hit: TextHit) {
    markCurrent(hit);
    callback.current(hit);
  }
  useEffect(() => {
    if (hit) jump(hit);
    return () => markCurrent(null);
  }, [hit]);

  function step(direction: number) {
    if (scope === "Entry #") return void entry.go();
    if (!hit) return;
    if (hit.total === 1) return jump(hit);
    const next = (index + direction + hit.total) % hit.total;
    const inPage = loadedOnly || (next >= offset && next < offset + batchSize);
    setCursor({ index: next, through: inPage ? through : (through ?? page!.hits[0]!.seq) });
  }
  function reset() {
    entry.reset();
    setCursor(start);
    setPage(null);
    refresh((n) => n + 1);
  }
  function change(value: string) {
    setText(value);
    if (value.trim() !== query) reset();
  }
  function filter(next: Scope) {
    setScope(next);
    reset();
  }
  return {
    entry: scope === "Entry #" ? entry : null,
    loadedOnly,
    text,
    change,
    query,
    scope,
    filter,
    index,
    valid,
    searching,
    hit,
    jump,
    step,
    error: ready ? page.error : undefined,
    reset,
  };
}
