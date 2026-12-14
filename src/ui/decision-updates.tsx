import { useContext, useState } from "react";
import type { DecisionDetail, DecisionType } from "./api.ts";
import { useDecisionRecord } from "./decision-record.ts";
import { RefChip, Workspace } from "./instruments.tsx";
import { When } from "./time.tsx";
import "./decision-updates.css";

const labels = { implementation: "Implementation", concern: "Concern", outcome: "Outcome", revisited: "Revisited" };

// Read only the successor's title and disposition here. Don't recursively mount decision forms or update chains.
function SuccessorInfo({ value }: { value: string }) {
  const [type, id] = value.split(":");
  const { state } = useContext(Workspace);
  const { row, error, retry } = useDecisionRecord(type as DecisionType, Number(id), state, undefined, true);
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <button className="btn small" onClick={retry}>
          Retry
        </button>
      </p>
    );
  return <p>{row ? `${row.title} · ${row.status}` : "Loading decision…"}</p>;
}

function Successor({ value }: { value: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Successor · {value}</summary>
      {open && <SuccessorInfo value={value} />}
    </details>
  );
}

export function DecisionUpdates({ detail }: { detail: DecisionDetail }) {
  if (!detail.updates?.length) return null;
  return (
    <section className="decision-updates" aria-label="Decision updates">
      <span className="label">After the decision</span>
      <ol>
        {detail.updates.map((update) => (
          <li key={update.observation}>
            <div className="decision-card-meta">
              <strong>{labels[update.kind]}</strong>
              <span title={update.authorId}>{update.author}</span>
              <When at={update.createdAt} />
              <RefChip value={`observation:${update.observation}`} />
            </div>
            <p>{update.body}</p>
            {update.successor && <Successor value={update.successor} />}
            <div className="evidence">
              {update.refs
                .filter((ref) => ref !== update.successor)
                .map((ref, i) => (
                  <RefChip key={i} value={ref} />
                ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
