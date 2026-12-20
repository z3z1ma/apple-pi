import { useEffect, useId, useState } from "react";
import { message, type MessageRecord, type Turn } from "./api.ts";
import { Icon } from "./nucleus/controls.tsx";
import { When } from "./time.tsx";

type Inputs = Pick<Turn, "wakes" | "wakeCount" | "originWakes" | "originWakeCount">;

// Never guess from the most recent sender: a turn can wake on a batch,
// or without any message at all. Only read the message on display.
function Message({ id, preview }: { id: number; preview?: boolean }) {
  const [row, set] = useState<MessageRecord | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    message(id).then(
      (m) => active && set(m),
      () => active && set(null),
    );
    return () => {
      active = false;
    };
  }, [id, attempt]);
  if (row === undefined) return <span role="status">Loading message…</span>;
  if (!row)
    return (
      <span role="status">
        Message unavailable.{" "}
        {!preview && (
          <button
            className="deck-action"
            onClick={() => {
              set(undefined);
              retry(attempt + 1);
            }}
          >
            Retry
          </button>
        )}
      </span>
    );
  const text = row.body.trim() || "No message text.";
  if (preview) return <span className="turn-excerpt">{text}</span>;
  return (
    <>
      <When at={row.created_at} />
      <div className="deck-message" tabIndex={0}>
        {text}
      </div>
    </>
  );
}

function collect(data?: Inputs) {
  if (!data?.wakes) return [];
  const origin = data.originWakes ?? [];
  return [
    ...origin.map((item) => ({ ...item, label: "Original input" })),
    ...data.wakes.map((item) => ({ ...item, label: origin.length ? "Resumed by" : "Turn input" })),
  ];
}
function author(sender: string) {
  return sender === "human" ? "Human" : sender;
}
function Messages({ items, count }: { items: ReturnType<typeof collect>; count: number }) {
  const [index, move] = useState(0);
  const wake = items[index]!;
  return (
    <>
      <div className="deck-origin-head">
        <strong>
          {wake.label} · {author(wake.sender)}
        </strong>
        {items.length > 1 && (
          <>
            <button
              className="deck-action"
              aria-label="Previous input"
              disabled={!index}
              onClick={() => move(index - 1)}
            >
              ←
            </button>
            <span>
              {index + 1} / {items.length}
            </span>
            <button
              className="deck-action"
              aria-label="Next input"
              disabled={index + 1 === items.length}
              onClick={() => move(index + 1)}
            >
              →
            </button>
          </>
        )}
        <button
          className="deck-action"
          aria-label="Close input"
          onClick={(e) => e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
        >
          <Icon name="close" />
        </button>
      </div>
      {count > items.length && (
        <small>
          Showing {items.length} of {count} inputs · See conversation for more
        </small>
      )}
      <Message key={wake.id} id={wake.id} />
    </>
  );
}
export function TurnInput({ data, preview = false }: { data: Inputs | undefined; preview?: boolean }) {
  const id = useId();
  const [open, show] = useState(false);
  const items = collect(data);
  const first = items[0];
  if (!first || !data) return null;
  const count = data.wakeCount + (data.originWakeCount ?? 0);
  return (
    <>
      <button
        className={preview ? "turn-origin" : "deck-action"}
        aria-label="Turn input"
        title="See what started this turn"
        popoverTarget={id}
      >
        <span>
          <Icon name="inspect" /> {preview ? `${first.label} · ${author(first.sender)}` : "Input"}
          {count > 1 && ` (${count})`}
        </span>
        {preview && <Message id={first.id} key={first.id} preview />}
      </button>
      <div
        className="deck-origin"
        role="dialog"
        aria-label="Turn input"
        id={id}
        popover="auto"
        onToggle={(e) => show(e.newState === "open")}
      >
        {open && <Messages items={items} count={count} />}
      </div>
    </>
  );
}
