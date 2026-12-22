import { useEffect, useRef, useState, type FormEvent } from "react";
import { AgentPicker } from "./agent-picker.tsx";
import { operation, type HostState } from "./api.ts";
import { humanAuthor, namedViewer, personalKey, personAddress, recipientLabel, session } from "./identity.ts";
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

export function Inbox({ state }: { state: HostState }) {
  const me = session()!.person;
  const address = personAddress(me.id);
  const mail = (state.humanMail ?? []).filter(
    (m) => m.recipients.includes(address) || m.recipients.includes("human") || m.person_id === me.id,
  );
  const key = personalKey("apple-pi-inbox-read");
  const [read, setRead] = useState(() => Number(localStorage.getItem(key)) || 0);
  const unread = mail.filter((m) => m.id > read && m.person_id !== me.id).length;
  useEffect(() => {
    const refresh = () => setRead(Number(localStorage.getItem(key)) || 0);
    addEventListener("storage", refresh);
    return () => removeEventListener("storage", refresh);
  }, [key]);
  const label = `Signed in as ${recipientLabel(address)} · ${me.role}`;
  return (
    <>
      <button
        type="button"
        className="cell inbox-button"
        popoverTarget="inbox"
        title={`Inbox · ${unread} unread · ${label}`}
        aria-haspopup="dialog"
        aria-label={`Inbox · ${label} · ${unread} unread`}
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
          if (e.target !== e.currentTarget || e.newState !== "open") return;
          e.currentTarget.focus({ preventScroll: true });
          e.currentTarget.scrollTop = 0;
          if (!mail.length) return;
          const latest = Math.max(Number(localStorage.getItem(key)) || 0, mail[0]!.id);
          localStorage.setItem(key, String(latest));
          setRead(latest);
        }}
      >
        <strong>{label}</strong>
        {namedViewer() && (
          <>
            <p>Direct messages are part of the shared history.</p>
            <DirectNote state={state} />
          </>
        )}
        <h3 className="label">Recent mail</h3>
        {!mail.length && <p>No messages yet.</p>}
        {mail.map((m) => (
          <article key={m.id}>
            <strong>
              {m.sender ?? humanAuthor(m)} → {m.recipients.map(recipientLabel).join(", ")}
            </strong>
            <small>
              m{m.id} · {new Date(m.created_at).toLocaleString()}
              {m.answers !== null && ` · answers m${m.answers}`}
              {m.is_request ? " · request" : ""}
            </small>
            <p>{m.body}</p>
          </article>
        ))}
      </div>
    </>
  );
}
