import { useState } from "react";
import type { Agent, Scene } from "./model.ts";
import type { Connection } from "./connections.ts";
import { between } from "./connections.ts";
import { When, fullTime } from "../time.tsx";
import { go, paths } from "../route.ts";
import { Tool } from "./controls.tsx";
import "./bond.css";

export function sharedTime(
  agent: Agent,
  pair: Agent | null,
  anchor?: number,
  exact?: { lane: string; entry: string; at: number },
) {
  const latest = (a: Agent) => Date.parse(a.t.last_entry_at ?? a.t.created_at);
  const at = exact?.at ?? anchor ?? (pair ? Math.min(latest(agent), latest(pair)) : latest(agent));
  const names = pair ? `${pair.name},${agent.name}` : agent.name;
  const q = new URLSearchParams({ names, range: "1h" });
  if (Number.isFinite(at) && Date.now() - at > 3600000) q.set("range", `${at - 3300000}-${at + 300000}`);
  if (exact && Number.isFinite(at)) {
    // Preserve the surrounding exchange, not just a two-minute slice. Keep a
    // fixed window so returning to a link cannot drift past the delivery.
    const end = Math.min(Date.now(), at + 30 * 60000);
    q.set("range", `${end - 3600000}-${Math.max(at, end)}`);
    q.set("moment", String(at));
    q.set("at", `${exact.lane}/${exact.entry}`);
    q.set("timeKind", "handoff");
  }
  go(`${paths.timeline()}?${q}`);
}
function stamp(at: number) {
  return new Date(at).toLocaleTimeString([], { hourCycle: "h23" });
}
type Contact = NonNullable<Scene["contacts"]>[number];
function stampOf(c: Contact) {
  return c.delivery?.at ?? c.at;
}
function sample(scene: Scene, row: Connection, moment: string | undefined) {
  const contacts = scene.contacts?.filter((c) => between(row, c.from, c.to)) ?? [];
  contacts.sort((a, b) => stampOf(b) - stampOf(a));
  const last = contacts[0];
  const left = contacts.filter((c) => c.from === row.from).length;
  const right = contacts.length - left;
  const latest = row.facts.find((e) => e.kind === "message" && e.at === row.at);
  const current = moment ? contacts.find((c) => c.delivery?.entry === moment) : undefined;
  const when = current?.delivery?.at ?? last?.delivery?.at ?? row.at;
  return { contacts, last, left, right, latest, current, when };
}
type Sample = ReturnType<typeof sample>;
function direction(row: Connection, { left, right, latest }: Sample) {
  if (left && right) return "⇄";
  if (!latest) return "·";
  return latest.from === row.from ? "→" : "←";
}
function Exchange({
  row,
  messages,
  pin,
  local,
  moment,
  seek,
}: {
  row: Connection;
  messages: Sample;
  pin: boolean;
  local: boolean;
  moment: string | undefined;
  seek: (entry: string | undefined) => void;
}) {
  const { contacts, last, left, right, latest, current } = messages;
  return last ? (
    <div className="nu-exchange">
      <div>
        <span title="Recent sample of direct messages sent within 24 hours">
          Sample · {left} → · {right} ←
        </span>
        <span>
          {last.delivery ? "Delivered" : "Last sent"} <When at={new Date(stampOf(last)).toISOString()} /> ago
        </span>
      </div>
      {pin && local && (
        <div className="nu-series" aria-label="Sampled messages, oldest delivery first">
          {contacts
            .slice(0, 24)
            .reverse()
            .map((c, i) => (
              <button
                key={c.delivery?.entry ?? i}
                type="button"
                data-out={c.from === row.from}
                title={`${c.from} → ${c.to} · ${fullTime(new Date(stampOf(c)).toISOString())}`}
                aria-pressed={c.delivery?.entry === moment}
                onClick={() => seek(c.delivery?.entry === moment ? undefined : c.delivery?.entry)}
                aria-label={`Show ${c.from} to ${c.to} at ${stamp(stampOf(c))}`}
              >
                {c.from === row.from ? "→" : "←"}
              </button>
            ))}
        </div>
      )}
      {pin && current && (
        <p className="nu-instant">
          {current.from} → {current.to}
          <br />
          Sent {stamp(current.at)} · Delivered {stamp(stampOf(current))}
        </p>
      )}
    </div>
  ) : (
    latest && (
      <p>
        {latest.from} → {latest.to} · Message at {stamp(row.at)}
      </p>
    )
  );
}
function BondActions({
  a,
  b,
  step,
  local,
  when,
  current,
}: {
  a: Agent;
  b: Agent;
  step: (d: number) => void;
  local: boolean;
  when: number;
  current: Contact | undefined;
}) {
  return (
    <footer>
      <button type="button" onClick={() => step(-1)} title="Previous connection · [" aria-label="Previous connection">
        ‹
      </button>
      <button type="button" onClick={() => step(1)} title="Next connection · ]" aria-label="Next connection">
        ›
      </button>
      {local && (
        <button
          type="button"
          onClick={() =>
            sharedTime(
              b,
              a,
              when || undefined,
              current?.delivery ? { ...current.delivery, lane: current.to } : undefined,
            )
          }
        >
          {current ? "Show in Time ↗" : "Compare in Time ↗"}
        </button>
      )}
    </footer>
  );
}
export function Bond({
  scene,
  row,
  pin,
  select,
  step,
  close,
}: {
  scene: Scene;
  row: Connection;
  pin: boolean;
  select: (name: string) => void;
  step: (d: number) => void;
  close: () => void;
}) {
  const [moment, seek] = useState<string>();
  const a = scene.agents.find((a) => a.name === row.from),
    b = scene.agents.find((a) => a.name === row.to);
  if (!a || !b) return null;
  const messages = sample(scene, row, moment);
  const { current } = messages;
  const local = !a.network && !b.network;
  const endpoint = (agent: Agent) => (
    <button type="button" title={`Chat with ${agent.name}`} disabled={!pin} onClick={() => select(agent.name)}>
      <i className="nu-dot" data-status={agent.status} />
      <strong>{agent.name}</strong>
    </button>
  );
  return (
    <aside
      className="nu-bond"
      data-pinned={pin || undefined}
      aria-label="Connection"
      aria-live={pin ? "polite" : "off"}
    >
      <header>
        {endpoint(a)}
        <span>{direction(row, messages)}</span>
        {endpoint(b)}
        {pin && <Tool icon="close" label="Close connection" action={close} />}
      </header>
      {row.facts.map((f, i) =>
        f.kind === "message" ? null : (
          <p key={i} data-kind={f.kind}>
            {f.kind === "task"
              ? f.task
              : `${f.from} ${f.kind === "wait" ? "waits for" : f.kind === "fork" ? "forked" : "started"} ${f.to}`}
          </p>
        ),
      )}
      <Exchange row={row} messages={messages} pin={pin} local={local} moment={moment} seek={seek} />
      {pin ? (
        <BondActions a={a} b={b} step={step} local={local} when={messages.when} current={current} />
      ) : (
        <small>Click to explore</small>
      )}
    </aside>
  );
}
