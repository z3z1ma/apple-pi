import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentPicker } from "./agent-picker.tsx";
import { operation, type HostState } from "./api.ts";
import { humanAuthor, namedViewer, personalKey, personAddress, recipientLabel, session } from "./identity.ts";
import { booleanMap, decodePreference } from "./preferences.ts";
import { go, paths, setParam } from "./route.ts";
import { When } from "./time.tsx";
import { useGrowing } from "./windowing.ts";
import "./inbox.css";

// A draft is bound to an exact address. Never import the old name-keyed notes:
// after retirement that name can belong to a different agent.
type Note = { text: string; attempt?: string };
const unsaved = new Map<string, Note>();
function loadNote(key: string): Note {
  const local = unsaved.get(key);
  if (local) return local;
  try {
    const note = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof note?.text === "string" && (note.attempt === undefined || typeof note.attempt === "string")) return note;
  } catch {
    // Storage can be unavailable; editing remains possible in this document.
  }
  return { text: "" };
}
function saveNote(key: string, note: Note) {
  try {
    if (note.text) sessionStorage.setItem(key, JSON.stringify(note));
    else sessionStorage.removeItem(key);
    unsaved.delete(key);
    return true;
  } catch {
    unsaved.set(key, note);
    return false;
  }
}

function sendLabel(pending: boolean, draft: Note) {
  if (pending) return "Sending…";
  return draft.attempt ? "Retry" : "Send";
}

// This is an address book and recent mail, not private chat. One exact target
// per direct note; use the main composer for task posts or multi-address sends.
function DirectNote({ state }: { state: HostState }) {
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<Note>({ text: "" });
  const people = session()!.people.map((p) => {
    const id = personAddress(p.id);
    return { id, label: recipientLabel(id) };
  });
  const available = people.some((p) => p.id === selected) || state.trajectories.some((t) => t.id === selected);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const [receipt, setReceipt] = useState("");
  const key = (id: string) => personalKey(`preview-v2:apple-pi-note:${session()!.sessionId}:${id}`);
  function select(id: string) {
    if (sending.current) return;
    setSelected(id);
    setDraft(id ? loadNote(key(id)) : { text: "" });
    setReceipt("");
  }
  function handleReceipt(scope: string, id: string, result: Awaited<ReturnType<typeof operation>>) {
    if (result?.status !== "accepted" && result?.status !== "queued") {
      setReceipt(result?.text || "Send not confirmed. Check the host response.");
      return;
    }
    if (loadNote(scope).attempt === id) saveNote(scope, { text: "" });
    setSelected("");
    setDraft({ text: "" });
    setReceipt(result.text);
  }
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.text.trim();
    if (!available || !selected || !message || sending.current) return;
    const scope = key(selected);
    const id = draft.attempt ?? crypto.randomUUID();
    const next = { text: draft.text, attempt: id };
    sending.current = true;
    setPending(true);
    setReceipt("");
    setDraft(next);
    try {
      if (!saveNote(scope, next)) {
        setReceipt("Couldn’t save the retry ID. Free tab storage before sending.");
        return;
      }
      const result = await operation("send", { to: [selected], message, id });
      handleReceipt(scope, id, result);
    } catch {
      setReceipt("Send not confirmed.");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }
  return (
    <form className="form" onSubmit={send}>
      <AgentPicker
        state={state}
        people={people}
        label="Direct recipient"
        clearLabel="Clear recipient"
        placeholder="Choose a person or agent…"
        selected={available ? selected : ""}
        onSelect={select}
        disabled={pending}
      />
      {selected && (
        <fieldset key={selected} disabled={pending}>
          {!available && <p role="alert">Recipient unavailable. Copy your draft before choosing someone else.</p>}
          <textarea
            name="message"
            aria-label="Direct message"
            rows={3}
            required
            value={draft.text}
            onChange={(e) => {
              const note = { text: e.currentTarget.value };
              setDraft(note);
              saveNote(key(selected), note);
              setReceipt("");
            }}
          />
          <button className="btn primary" type="submit" disabled={!available || !draft.text.trim()}>
            {sendLabel(pending, draft)}
          </button>
        </fieldset>
      )}
      {receipt && <p role="status">{receipt}</p>}
      {!pending && draft.attempt && <p>Retry unchanged to avoid sending twice. Editing starts a new message.</p>}
    </form>
  );
}

type Letter = NonNullable<HostState["humanMail"]>[number];

// The old inbox advanced a single cursor on open. Honor it for untouched messages,
// but don't let reading one note acknowledge any others, including in another tab.
function readMarks(key: string) {
  return decodePreference(localStorage.getItem(key), booleanMap, {});
}
function useMailMarks(mail: Letter[], viewer: string) {
  const legacy = personalKey("apple-pi-inbox-read");
  const key = `${legacy}:marks`;
  const [cursor, setCursor] = useState(() => Number(localStorage.getItem(legacy)) || 0);
  const [marks, setMarks] = useState(() => readMarks(key));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (!event.key || event.key === legacy) setCursor(Number(localStorage.getItem(legacy)) || 0);
      if (!event.key || event.key === key) setMarks(readMarks(key));
    }
    addEventListener("storage", refresh);
    return () => removeEventListener("storage", refresh);
  }, [key, legacy]);
  const unread = mail.filter((m) => m.person_id !== viewer && !(marks[m.id] ?? m.id <= cursor));
  function mark(items: Letter[], read: boolean) {
    try {
      const next = readMarks(key);
      // The host sends bounded recent windows. Retain newer IDs from other tabs
      // even if this one has not received their state yet.
      const newest = mail[0]?.id ?? 0;
      const recent = new Set(mail.map((m) => m.id));
      for (const id of Object.keys(next)) if (Number(id) <= newest && !recent.has(Number(id))) delete next[id];
      for (const item of items) next[item.id] = read;
      localStorage.setItem(key, JSON.stringify(next));
      setMarks(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return { unread, mark, failed };
}

function visit(open: () => void) {
  document.getElementById("inbox")?.hidePopover();
  document.querySelector<HTMLElement>("#workspace-actions:popover-open")?.hidePopover();
  open();
}
function MessageLink({ id, original = false }: { id: number; original?: boolean }) {
  return (
    <button className="link" onClick={() => visit(() => setParam("panel", `message:${id}`))}>
      {original ? "Answers" : "Open"} m{id} ↗
    </button>
  );
}
function MailBody({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  const preview = Array.from(body.slice(0, 480)).slice(0, 240).join("").split("\n", 4).join("\n");
  if (preview === body) return <p>{body}</p>;
  return (
    <>
      <p>{expanded ? body : `${preview.trimEnd()}…`}</p>
      <button
        className="link mail-expand"
        aria-expanded={expanded}
        onClick={(event) => {
          if (expanded) event.currentTarget.closest("article")?.scrollIntoView({ block: "start" });
          setExpanded(!expanded);
        }}
      >
        {expanded ? "Show less" : "Show full message"}
      </button>
    </>
  );
}
function MailRow({ m, sent, unread, toggle }: { m: Letter; sent: boolean; unread: boolean; toggle: () => void }) {
  const author = m.sender ?? humanAuthor(m);
  const to = m.recipients.map(recipientLabel).join(", ");
  return (
    <article data-unread={unread} aria-label={`Message ${m.id} from ${author}`}>
      <div className="mail-address">
        <div>
          <strong>{sent ? "You" : author}</strong> <span>→ {to}</span>
        </div>
        <When at={m.created_at} />
      </div>
      <MailBody body={m.body} />
      <div className="mail-actions">
        {!!m.is_request && <b title="Request at the time of sending, not a pending status">Request</b>}
        <MessageLink id={m.id} />
        {m.answers !== null && <MessageLink id={m.answers} original />}
        {m.task_id != null && (
          <button className="link" onClick={() => visit(() => go(paths.task(m.task_id!)))}>
            Task #{m.task_id}
          </button>
        )}
        {!sent && (
          <button className="link mail-mark" onClick={toggle} title="Only changes your local inbox">
            {unread ? "Mark read" : "Mark unread"}
          </button>
        )}
      </div>
    </article>
  );
}
function matches(m: Letter, query: string) {
  return (
    !query ||
    [
      m.sender ?? humanAuthor(m),
      ...m.recipients.map(recipientLabel),
      `m${m.id}`,
      m.task_id ? `#${m.task_id}` : "",
      m.body,
    ]
      .join(" ")
      .toLowerCase()
      .includes(query)
  );
}
const scopes = ["Recent", "Unread", "Sent"] as const;
function MailList({
  mail,
  viewer,
  unread,
  mark,
  failed,
}: { mail: Letter[]; viewer: string } & ReturnType<typeof useMailMarks>) {
  const [scope, setScope] = useState<(typeof scopes)[number]>("Recent");
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const sent = mail.filter((m) => m.person_id === viewer);
  const source = { Recent: mail, Unread: unread, Sent: sent }[scope];
  const shown = source.filter((m) => matches(m, search));
  const ids = new Set(unread.map((m) => m.id));
  const { marker, drawn } = useGrowing<HTMLDivElement>(shown.length);
  const list = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  function toggle(m: Letter, index: number) {
    if (scope === "Unread") {
      const buttons = list.current?.querySelectorAll<HTMLButtonElement>(".mail-mark");
      (
        buttons?.[index + 1] ??
        buttons?.[index - 1] ??
        bar.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      )?.focus({ preventScroll: true });
    }
    mark([m], ids.has(m.id));
  }
  return (
    <>
      <div className="inbox-tools">
        <input
          type="search"
          aria-label="Search recent mail"
          placeholder="Search recent mail…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            list.current?.scrollTo(0, 0);
          }}
        />
        <div className="mail-filters" ref={bar} role="group" aria-label="Filter recent mail">
          {scopes.map((s) => (
            <button
              key={s}
              title={s === "Sent" ? "Recent messages you sent to people" : undefined}
              aria-pressed={scope === s}
              onClick={() => {
                setScope(s);
                list.current?.scrollTo(0, 0);
              }}
            >
              {s}
              {s === "Unread" && <span> {unread.length}</span>}
            </button>
          ))}
          {!search && scope !== "Sent" && unread.length > 0 && (
            <button
              className="link"
              title={`Mark all ${unread.length} recent messages read in your local inbox`}
              onClick={() => {
                bar.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
                mark(unread, true);
              }}
            >
              Mark {unread.length} read
            </button>
          )}
        </div>
        {failed && <p role="alert">Couldn’t save read status. Check local storage.</p>}
      </div>
      <div className="mail-list" ref={list} role="region" aria-label="Recent mail" tabIndex={0}>
        {!shown.length && (
          <p className="mail-empty" role="status">
            {search
              ? "No matching messages."
              : { Recent: "No messages yet.", Unread: "No unread messages.", Sent: "No recent mail sent to people." }[
                  scope
                ]}
          </p>
        )}
        {shown.slice(0, Math.max(12, drawn)).map((m, index) => (
          <MailRow
            key={m.id}
            m={m}
            sent={m.person_id === viewer}
            unread={ids.has(m.id)}
            toggle={() => toggle(m, index)}
          />
        ))}
        {drawn < shown.length && <div ref={marker} />}
      </div>
    </>
  );
}

export function Inbox({ state }: { state: HostState }) {
  const me = session()!.person;
  const address = personAddress(me.id);
  const mail = (state.humanMail ?? []).filter(
    (m) => m.recipients.includes(address) || m.recipients.includes("human") || m.person_id === me.id,
  );
  const marks = useMailMarks(mail, me.id);
  const unread = marks.unread.length;
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const label = `Signed in as ${recipientLabel(address)} · ${me.role}`;
  return (
    <>
      <button
        type="button"
        className="cell inbox-button"
        popoverTarget="inbox"
        title={`Inbox · ${unread} unread in recent mail · ${label}`}
        aria-haspopup="dialog"
        aria-label={`Inbox · ${label} · ${unread} unread in recent mail`}
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        >
          <rect x="1.5" y="3" width="13" height="10" rx="1.5" />
          <path d="m2 4 6 4.5L14 4" />
        </svg>
        <span className="mail-label">Inbox</span>
        <span className="mail-name">{me.name}</span>
        {unread > 0 && <b>{unread}</b>}
      </button>
      <div
        id="inbox"
        role="dialog"
        aria-label="Inbox"
        tabIndex={-1}
        popover="auto"
        onToggle={(e) => {
          if (e.target !== e.currentTarget) return;
          setOpen(e.newState === "open");
          if (e.newState === "open") e.currentTarget.focus({ preventScroll: true });
        }}
      >
        <div className="mail-heading">
          <div>
            <h2>Inbox</h2>
            <p title={label}>{label}</p>
          </div>
          {namedViewer() && (
            <button className="btn small" aria-expanded={writing} onClick={() => setWriting(!writing)}>
              {writing ? "Back to mail" : "New note"}
            </button>
          )}
          <button className="mail-close" aria-label="Close inbox" popoverTarget="inbox" popoverTargetAction="hide">
            ×
          </button>
        </div>
        {namedViewer() && (
          <div className="mail-compose" hidden={!writing}>
            <p>Direct messages are part of the shared history.</p>
            <DirectNote state={state} />
          </div>
        )}
        {open && !writing && <MailList mail={mail} viewer={me.id} {...marks} />}
      </div>
    </>
  );
}
