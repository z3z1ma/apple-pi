import { expandReference } from "../references.ts";
import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { maxReferenceLength } from "../core/revision.ts";
import type { Elicitation } from "../core/elicitation.ts";
import { introspect, observations, type HostState } from "./api.ts";
import { session } from "./identity.ts";
import { searchableFields, searchPhrase } from "./record-find-model.ts";
import { RefChip } from "./ref-chip.tsx";

const tooLong = `Each reference can be at most ${maxReferenceLength} characters.`;
type Hit = { ref: string; label: string; source: string };
type Props = { record: Elicitation; state: HostState | undefined; refs: string[]; set: (refs: string[]) => void };

// Bound the index hits before reading any entry JSON. Keep immutable addresses, not display names,
// and return only a window around the match, never whole transcripts or tool outputs.
const search = `WITH found AS (
 SELECT rowid FROM entry_text WHERE entry_text MATCH ?2 ORDER BY rowid DESC LIMIT 16
), records(ref, source, body) AS (
 SELECT 'observation:'||id, 'Observation #'||id, body FROM observations
 WHERE instr(lower(body), lower(?1)) ORDER BY id DESC LIMIT 6
), mail AS (
 SELECT 'message:'||m.id, coalesce(n.sender,t.name,p.person_name,'Human')||' · Message #'||m.id, m.body
 FROM messages m LEFT JOIN trajectories t ON t.id=m.sender_id LEFT JOIN message_people p ON p.message_id=m.id
 LEFT JOIN network_attribution n ON n.message_id=m.id
 WHERE m.kind='message' AND instr(lower(m.body), lower(?1)) ORDER BY m.id DESC LIMIT 5
), questions AS (
 SELECT 'decision:'||id, 'Decision #'||id, json_extract(spec,'$.title') FROM elicitations
 WHERE id<>?3 AND instr(lower(json_extract(spec,'$.title')),lower(?1)) ORDER BY id DESC LIMIT 5
), transcript AS (
 SELECT 'entry:'||t.id||'/'||e.id, t.name||' · Entry #'||e.seq, j.value
 FROM found f JOIN entries e ON e.rowid=f.rowid JOIN trajectories t ON t.id=e.trajectory_id JOIN json_tree(e.entry) j
 WHERE j.type='text' AND j.key IN (${searchableFields}) AND instr(lower(j.value),lower(?1))
 GROUP BY e.rowid ORDER BY e.rowid DESC LIMIT 6
), hits AS (
 SELECT * FROM records UNION ALL SELECT * FROM questions UNION ALL SELECT * FROM mail UNION ALL SELECT * FROM transcript
)
SELECT ref, source, substr(body,max(1,instr(lower(body),lower(?1))-32),160) FROM hits`;

async function lookup(query: string, id: number, signal: AbortSignal): Promise<Hit[]> {
  // Members can read recent observations, not run arbitrary workspace queries.
  if (!query) {
    return (await observations()).map(({ body, id }) => ({
      ref: `observation:${id}`,
      source: `Observation #${id}`,
      label: body,
    }));
  }
  const result = await introspect(search, signal, [query, searchPhrase(query), id]);
  if ("error" in result) throw new Error(result.error);
  return result.rows.map(([ref, source, label]) => ({ ref, source, label }) as Hit);
}

function useLookup(open: boolean, text: string, id: number) {
  const query = session()?.person.role === "owner" ? text : "";
  const direct = isReference(text);
  const [found, show] = useState<{ query: string; hits: Hit[]; failed?: boolean }>();
  useEffect(() => {
    if (!open || direct) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      lookup(query, id, abort.signal).then(
        (hits) => {
          if (!abort.signal.aborted) show({ query, hits });
        },
        () => {
          if (!abort.signal.aborted) show({ query, hits: [], failed: true });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [open, query, id, direct]);
  if (direct) return { query, hits: [] };
  return found?.query === query ? found : undefined;
}

function nearby({ record, state }: Props): Hit[] {
  const tasks = (state?.tasks ?? []).map(({ id, title }) => ({
    ref: `task:${id}`,
    source: `Task #${id}`,
    label: title,
  }));
  const cited = [...(record.spec.refs ?? []), ...(record.room?.contributions ?? []).flatMap((c) => c.refs)];
  return [
    ...tasks.filter((t) => t.ref === `task:${record.task}`),
    ...cited.map((ref) => ({ ref, source: "Cited here", label: ref })),
    ...tasks,
  ];
}
const isReference = (text: string) => /^[a-z][\w+.-]*:\S|^human$/i.test(text);
function options(props: Props, query: string, remote: Hit[]) {
  const seen = new Set(props.refs);
  const key = query.toLowerCase();
  const matches = (h: Hit) => `${h.label} ${h.source} ${h.ref}`.toLowerCase().includes(key);
  const local = nearby(props).filter(matches);
  const direct = isReference(query) ? [{ ref: query, source: "Attach reference", label: query }] : [];
  return [...direct, ...local.slice(0, 4), ...remote.filter(matches), ...local.slice(4)]
    .filter(({ ref }) => {
      if (seen.has(ref) || ref.length > maxReferenceLength || /[\r\n]/.test(ref)) return false;
      seen.add(ref);
      return true;
    })
    .slice(0, 24);
}

function keyAction(
  event: KeyboardEvent<HTMLInputElement>,
  open: boolean,
  change: (step: number) => void,
  choose: () => void,
  close: () => void,
) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === "Escape" && open) close();
  else if (event.key === "Enter") choose();
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") change(event.key === "ArrowDown" ? 1 : -1);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function Search(props: Props) {
  const id = useId();
  const [text, setText] = useState("");
  const [open, toggle] = useState(false);
  const [active, focus] = useState("");
  const rules = props.state?.referenceRules?.rules;
  const query = expandReference(text.trim(), rules);
  const found = useLookup(open, query, props.record.id);
  const [warning, warn] = useState("");
  const rows = open ? options(props, query, found?.hits ?? []) : [];
  const index = Math.max(
    0,
    rows.findIndex((row) => row.ref === active),
  );
  const current = rows[index];
  const input = useRef<HTMLInputElement>(null);
  function change(value: string) {
    warn("");
    setText(value);
    focus("");
    toggle(true);
  }
  function attach(...refs: string[]) {
    const next = [...new Set([...props.refs, ...refs])];
    if (next.length > 32) return warn("Too many references. Attach up to 32.");
    if (refs.some((r) => r.length > maxReferenceLength)) return warn(tooLong);
    props.set(next);
    input.current?.focus({ preventScroll: true });
    change("");
    toggle(false);
  }
  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const lines = event.clipboardData
      .getData("text/plain")
      .split(/\r?\n/)
      .map((s) => expandReference(s.trim(), rules))
      .filter(Boolean);
    if (!lines.length || !lines.every(isReference)) return;
    event.preventDefault();
    attach(...lines);
  }
  function move(step: number) {
    toggle(true);
    const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))];
    if (next) focus(next.ref);
  }
  useEffect(() => {
    if (active) document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id, index]);
  return (
    <>
      <input
        ref={input}
        role="combobox"
        aria-label="Search evidence"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={current ? `${id}-${index}` : undefined}
        autoComplete="off"
        placeholder="Search evidence or paste a link…"
        value={text}
        onPaste={paste}
        onFocus={() => toggle(true)}
        onClick={() => toggle(true)}
        onBlur={() => toggle(false)}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) =>
          keyAction(
            e,
            open,
            move,
            () => (current ? attach(current.ref) : toggle(true)),
            () => toggle(false),
          )
        }
      />
      {warning && <small role="alert">{warning}</small>}
      {open && <Suggestions {...{ id, index, rows, attach, query, found }} />}
    </>
  );
}
export function DecisionMatch({ label, query }: { label: string; query: string }) {
  const at = label.toLowerCase().indexOf(query.toLowerCase());
  if (!query || at < 0) return label;
  const start = Math.max(0, at - 30);
  return (
    <>
      {start > 0 && "…"}
      {label.slice(start, at)}
      <mark>{label.slice(at, at + query.length)}</mark>
      {label.slice(at + query.length)}
    </>
  );
}
function Suggestions({
  id,
  index,
  rows,
  attach,
  query,
  found,
}: {
  id: string;
  index: number;
  rows: Hit[];
  attach: (ref: string) => void;
  query: string;
  found: ReturnType<typeof useLookup>;
}) {
  const status =
    query.length > maxReferenceLength
      ? tooLong
      : !found
        ? "Searching…"
        : found.failed
          ? "Workspace search unavailable. You can still paste a link."
          : rows.length
            ? ""
            : query
              ? "No matches. Try another word or paste a link."
              : "Search by title or a few words.";
  return (
    <div key={query} className="voice-results">
      <div role="listbox" id={id} aria-label="Evidence">
        {rows.map(({ ref, label, source }, i) => (
          <div
            role="option"
            aria-label={`${source} · ${label}`}
            key={ref}
            id={`${id}-${i}`}
            aria-selected={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              if (!e.currentTarget.closest("fieldset:disabled")) attach(ref);
            }}
          >
            <small>{source}</small>
            <span>
              <DecisionMatch label={label} query={query} />
            </span>
          </div>
        ))}
      </div>
      {status && <small role="status">{status}</small>}
    </div>
  );
}
export function DecisionEvidence(props: Props) {
  const { refs, set } = props;
  return (
    <div className="voice-evidence">
      <span>
        Evidence <small>· optional</small>
      </span>
      {refs.map((ref) => (
        <div key={ref} className="voice-citation">
          <RefChip value={ref} />
          <button
            type="button"
            className="link"
            aria-label={`Remove ${ref}`}
            onClick={() => set(refs.filter((r) => r !== ref))}
          >
            Remove
          </button>
        </div>
      ))}
      {refs.length < 32 ? <Search {...props} /> : <small>32 references attached · remove one to add another.</small>}
    </div>
  );
}
