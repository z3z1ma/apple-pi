import { useEffect, useRef, useState, type FormEvent } from "react";
import { operation, type HostState } from "./api.ts";
import { openNeeds } from "./attention.ts";
import { forMe, humanAuthor, namedViewer, personalKey, personAddress, recipientLabel, session } from "./identity.ts";
import "./inbox.css";

// This is an address book and recent mail, not private chat. One exact target
// per direct note; use the main composer for task posts or multi-address sends.
function DirectNote({ state }: { state: HostState }) {
  const [to, setTo] = useState("");
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState("");
  const key = personalKey(`apple-pi-note:${to}`);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const message = String(fields.get("message")).trim();
    if (!to || !message || pending) return;
    setPending(true);
    setReceipt("");
    try {
      const result = await operation("send", { to: [to], message, ...(fields.has("request") && { request: to }) });
      if (!result) return setReceipt("Not sent. Check the host refusal.");
      sessionStorage.removeItem(key);
      form.reset();
      setTo("");
      setReceipt(result.text);
    } catch (error) {
      setReceipt(String(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="form" onSubmit={send}>
      <select
        aria-label="Direct recipient"
        required
        value={to}
        disabled={pending}
        onChange={(e) => setTo(e.target.value)}
      >
        <option value="">Choose a person or agent…</option>
        <optgroup label="People">
          {session()!.people.map((p) => (
            <option key={p.id} value={personAddress(p.id)}>
              {recipientLabel(personAddress(p.id))}
            </option>
          ))}
        </optgroup>
        <optgroup label="Agents">
          {state.trajectories.map((t) => (
            <option key={t.id} value={t.name}>
              {t.name}
            </option>
          ))}
        </optgroup>
      </select>
      {to && (
        <fieldset key={to} disabled={pending}>
          <textarea
            name="message"
            aria-label="Direct message"
            rows={3}
            required
            defaultValue={sessionStorage.getItem(key) ?? ""}
            onChange={(e) => sessionStorage.setItem(key, e.currentTarget.value)}
          />
          <label>
            <input type="checkbox" name="request" /> Request an answer
          </label>
          <button className="btn primary" type="submit">
            Send
          </button>
        </fieldset>
      )}
      {receipt && <p role="status">{receipt}</p>}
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
  // Needs You already counts requests for this viewer. Keep them in the
  // history, but don't badge the same work twice in the host bar.
  const waiting = new Set(state.requests.filter((r) => forMe(r.responder_person_id)).map((r) => r.id));
  const unread = mail.filter((m) => m.id > read && m.person_id !== me.id && !waiting.has(m.id)).length;
  const panel = useRef<HTMLDivElement>(null);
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
        title={label}
        aria-label={`Inbox · ${label} · ${unread} unread`}
      >
        <span>{me.name}</span>
        {unread > 0 && <b>{unread}</b>}
      </button>
      <div
        id="inbox"
        popover="auto"
        ref={panel}
        onToggle={(e) => {
          if (e.newState !== "open" || !mail.length) return;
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
            {waiting.has(m.id) && (
              <button
                className="link"
                onClick={() => {
                  panel.current?.hidePopover();
                  openNeeds(`request:${m.id}`);
                }}
              >
                Answer request
              </button>
            )}
          </article>
        ))}
      </div>
    </>
  );
}
