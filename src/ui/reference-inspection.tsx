import { createContext, useContext, useLayoutEffect, useRef, useState, type ContextType, type ReactNode } from "react";
import { parseDirectionRef } from "../core/direction-path.ts";
import { parseIdeaRef } from "../core/ideas.ts";
import { parseStateRef } from "../core/state-ref.ts";
import { introspect, showRefusal, taskCompletions } from "./api.ts";
import { Copy } from "./controls.tsx";
import { localOwner } from "./identity.ts";
import { completionRef } from "./route.ts";
import { inspectable, RefName, EvidenceRefs } from "./ref-chip.tsx";
import { useTaskRead } from "./task-read.ts";
import { fullTime } from "./time.tsx";
import { Workspace } from "./views/host.tsx";
import "./reference-inspection.css";

const Inspect = createContext<(ref: string) => void>(() => {});

// Inspect in place, including when a view opens a reference. Never fetch a
// historical record on hover, or send its contents back to the view.
export function ReferenceWorkspace({ value, children }: { value: ContextType<typeof Workspace>; children: ReactNode }) {
  const [trail, setTrail] = useState<string[]>([]);
  const address = trail.at(-1);
  const close = () => setTrail([]);
  useLayoutEffect(() => {
    addEventListener("paneactivate", close);
    return () => removeEventListener("paneactivate", close);
  }, []);
  function open(ref: string, from?: string) {
    if (!inspectable(ref) || parseIdeaRef(ref) || parseDirectionRef(ref)) {
      if (address) close();
      return value.open(ref, from);
    }
    inspect(ref);
  }
  function inspect(ref: string) {
    if (!localOwner()) return showRefusal("Only a local host owner can inspect historical records.");
    setTrail((refs) => [...refs, ref]);
  }
  return (
    <Workspace.Provider value={{ ...value, open }}>
      <Inspect.Provider value={inspect}>{children}</Inspect.Provider>
      {address && (
        <Inspection
          address={address}
          close={close}
          back={trail.length > 1 ? () => setTrail(trail.slice(0, -1)) : undefined}
        />
      )}
    </Workspace.Provider>
  );
}

export function InspectState({ address }: { address: string }) {
  const inspect = useContext(Inspect);
  if (!localOwner() || !parseStateRef(address)) return null;
  return (
    <button type="button" className="link" onClick={() => inspect(address)}>
      Inspect state
    </button>
  );
}

function Inspection({ address, close, back }: { address: string; close: () => void; back: (() => void) | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => dismiss.current?.focus(), [address]);
  return (
    <dialog ref={dialog} className="reference-inspection" aria-label={address} onCancel={close}>
      <header>
        {back && (
          <button className="link" onClick={back}>
            ← Back
          </button>
        )}
        <h2>
          <RefName value={address} />
        </h2>
        <button ref={dismiss} className="btn small" onClick={close}>
          Close
        </button>
      </header>
      <div key={address}>
        <RecordBody address={address} />
      </div>
    </dialog>
  );
}

// SQL NULL is a removal; JSON null is a value. Resolve the cited event and
// check for subsequent writes in the same snapshot, never substitute the head.
async function stateRecord(address: string, state: NonNullable<ReturnType<typeof parseStateRef>>) {
  const result = await introspect(
    `SELECT e.ref, e.value, e.created_at, coalesce(t.name, e.changed_by),
    (SELECT json_group_array(input ORDER BY rowid) FROM work_citations WHERE source=e.ref), r.advanced
    FROM state_events e JOIN state_revisions r ON r.revision=e.id
    LEFT JOIN trajectories t ON t.id=e.changed_by
    WHERE ${state.revision ? "e.ref=?" : "e.scope=? AND e.key=? AND NOT r.advanced"}`,
    undefined,
    state.revision ? [address] : [state.scope, state.key],
  );
  if ("error" in result) throw new Error(result.error);
  if (!result.rows.length) return null;
  const [ref, value, at, author, inputs, advanced] = result.rows[0]!;
  return {
    ref: String(ref),
    at: String(at),
    author: author as string | null,
    refs: JSON.parse(String(inputs)) as string[],
    label: [value === null ? "Removed" : "Saved", advanced && "later changes exist"].filter(Boolean).join(" · "),
    body: value === null ? null : JSON.stringify(JSON.parse(String(value)), null, 2),
  };
}

async function readRecord(ref: string) {
  const state = parseStateRef(ref);
  if (state) return stateRecord(ref, state);
  const [, task, id] = completionRef.exec(ref)!;
  if (!Number.isSafeInteger(Number(task))) return null;
  const history = await taskCompletions(Number(task));
  const record = history.find((r) => r.id === id && r.task === Number(task));
  if (!record) return null;
  const result =
    typeof record.result === "string"
      ? record.result
      : record.result === null
        ? null
        : JSON.stringify(record.result, null, 2);
  return {
    ref,
    at: record.completedAt,
    author: record.changedBy,
    refs: record.refs,
    label: `Closed · ${record.outcome}`,
    body: [record.detail, result].filter(Boolean).join("\n\n") || "No result recorded.",
  };
}

function RecordBody({ address }: { address: string }) {
  const { data, failed, retry } = useTaskRead(undefined, () => readRecord(address), address, 0);
  if (failed)
    return (
      <p role="alert">
        Couldn’t read this record.{" "}
        <button className="link" onClick={retry}>
          Retry
        </button>
      </p>
    );
  if (!data) return <p role="status">{data === null ? "No matching record." : "Reading record…"}</p>;
  return (
    <>
      <p>
        {data.label} · {data.author ?? "Human"} · {fullTime(data.at)}
      </p>
      {data.body !== null && <pre>{data.body}</pre>}
      <EvidenceRefs refs={data.refs} />
      <footer>
        <code>{data.ref}</code>
        <Copy value={data.ref} label="Copy exact reference" />
      </footer>
    </>
  );
}
