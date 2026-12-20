import { useEffect, useLayoutEffect, useState } from "react";
import { message } from "./api.ts";
import type { Archive } from "./use-replies.ts";

type Reply = Archive["items"][number];
type Place = Reply["place"]["input"];

// Older hosts only have wake metadata. Never borrow a prompt from a nearby reply.
function context(data: Reply) {
  const humans = (data.humans ?? []).map(({ id, sender, starter }) => ({
    id,
    sender,
    label: starter ? "Request" : "Follow-up",
  }));
  const first = data.originWakes?.[0] ?? data.wakes?.[0];
  if (first?.kind === "message" && !data.humans?.some((m) => m.starter))
    humans.unshift({ id: first.id, sender: first.sender, label: "Input" });
  return humans;
}
export function extraWakes(data: Reply) {
  const shown = new Set(context(data).map((m) => m.id));
  const wakes = [...(data.originWakes ?? []), ...(data.wakes ?? [])];
  return data.wakeCount + (data.originWakeCount ?? 0) > wakes.length || wakes.some((m) => !shown.has(m.id));
}
function Text({ id, place, clipped }: { id: number; place: Place; clipped: () => void }) {
  const [text, set] = useState<string | null | undefined>(() => place.texts.get(id));
  useEffect(() => {
    if (text !== undefined) return;
    let active = true;
    message(id).then(
      (row) => {
        if (!active) return;
        const body = row.body.trim() || "No message text.";
        place.texts.set(id, body);
        set(body);
      },
      () => active && set(null),
    );
    return () => {
      active = false;
    };
  }, [id, place, text]);
  if (text === null)
    return (
      <button className="deck-action" onClick={() => set(undefined)}>
        Retry message
      </button>
    );
  return (
    <div
      className="reply-question"
      ref={(node) => {
        if (!node || !text) return;
        const watch = new ResizeObserver(() => {
          if (node.scrollHeight > node.clientHeight + 1) clipped();
        });
        watch.observe(node);
        return () => watch.disconnect();
      }}
    >
      {text ?? "Loading message…"}
    </div>
  );
}
function omitted(data: Reply) {
  return (data.humanCount ?? 0) - (data.humans?.length ?? 0);
}
export function ReplyInput({ data }: { data: Reply }) {
  const place = data.place.input;
  const [mode, set] = useState(place.mode);
  const [long, clip] = useState(false);
  useLayoutEffect(() => {
    place.mode = mode;
  }, [mode, place]);
  const items = context(data);
  if (!items.length) return null;
  const count = items.length + omitted(data);
  const hidden = mode === "hidden";
  const full = mode === "full";
  const visible = full || items.length <= 2 ? items : [items[0]!, items.at(-1)!];
  return (
    <section className="reply-input" data-mode={mode} aria-label="Reply context">
      <Controls mode={mode} set={set} expandable={long || count > 2} />
      {visible.map((item, i) => (
        <div key={item.id} hidden={hidden && i > 0}>
          <div className="reply-label">
            {item.sender === "human" ? "Human" : item.sender} · {item.label}
            {!i && count > 2 && ` (${count})`}
          </div>
          {!hidden && <Text id={item.id} place={place} clipped={() => clip(true)} />}
          {!i && full && count > items.length && <small>{count - items.length} more in conversation</small>}
        </div>
      ))}
    </section>
  );
}
function Controls({
  mode,
  set,
  expandable,
}: {
  mode: Place["mode"];
  set: (mode: Place["mode"]) => void;
  expandable: boolean;
}) {
  const hidden = mode === "hidden";
  const full = mode === "full";
  return (
    <div className="reply-controls">
      {!hidden && (full || expandable) && (
        <button className="deck-action" onClick={() => set(full ? "compact" : "full")}>
          {full ? "Show less" : "Show all"}
        </button>
      )}
      <button className="deck-action" aria-expanded={!hidden} onClick={() => set(hidden ? "compact" : "hidden")}>
        {hidden ? "Show input" : "Collapse"}
      </button>
    </div>
  );
}
