import type { entriesPreview, StoredEntry } from "./api.ts";
import { wordsOf } from "./record-facts.ts";

function excerpt({ entry }: StoredEntry) {
  if (entry.type === "custom_message") return wordsOf(entry);
  if (entry.type === "message" && ["user", "assistant"].includes(entry.message.role)) return wordsOf(entry.message);
  return "";
}

// No Markdown, attachment fetches, actions, or record affordances until the
// authoritative read completes. Only inert text is shown while refreshing.
export function RecordPreview({
  preview,
  empty,
  live,
}: {
  preview: Awaited<ReturnType<typeof entriesPreview>>;
  empty: boolean;
  live: boolean;
}) {
  if (!preview || !empty || !live) return null;
  const lines = preview.rows
    .map((row) => ({ seq: row.seq, source: row.source, text: excerpt(row).slice(0, 480) }))
    .filter((row) => row.text)
    .slice(-4);
  if (!lines.length) return null;
  return (
    <aside className="record-preview">
      <strong role="status">Last known · {new Date(preview.stamp).toLocaleTimeString()} · Refreshing…</strong>
      {lines.map((row) => (
        <p key={row.seq}>
          <small>
            #{row.seq} · {row.source}
          </small>{" "}
          {row.text}
        </p>
      ))}
    </aside>
  );
}
