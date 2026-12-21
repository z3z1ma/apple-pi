import { useEffect, useState, type FormEvent } from "react";
import { AgentPicker } from "./agent-picker.tsx";
import { operation, type HostState } from "./api.ts";
import { humanAuthor, namedViewer, personalKey, personAddress, recipientLabel, session } from "./identity.ts";
import "./inbox.css";

// This is an address book and recent mail, not private chat. One exact target
// per direct note; use the main composer for task posts or multi-address sends.
function DirectNote({ state }: { state: HostState }) {
  const [selected, setSelected] = useState("");
  const people = session()!.people.map((p) => {
    const id = personAddress(p.id);
    return { id, label: recipientLabel(id) };
  });
  const to = people.find((p) => p.id === selected)?.id ?? state.trajectories.find((t) => t.id === selected)?.name;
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
      const result = await operation("send", { to: [to], message });
      if (!result) return setReceipt("Not sent. Check the host refusal.");
      sessionStorage.removeItem(key);
      form.reset();
      setSelected("");
      setReceipt(result.text);
    } catch (error) {
      setReceipt(String(error));
    } finally {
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
        selected={to ? selected : ""}
        onSelect={setSelected}
        disabled={pending}
      />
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
        title={label}
        aria-label={`Inbox · ${label} · ${unread} unread`}
      >
        <span>{me.name}</span>
        {unread > 0 && <b>{unread}</b>}
      </button>
      <div
        id="inbox"
        popover="auto"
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
          </article>
        ))}
      </div>
    </>
  );
}
