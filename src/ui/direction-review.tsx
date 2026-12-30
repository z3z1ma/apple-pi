import { useContext, useRef, useState, useLayoutEffect } from "react";
import type { DirectionEdition, DirectionReview } from "../core/tool-results.d.ts";
import { reviewDirection } from "./direction-api.ts";
import { Live } from "./time.tsx";
import { RefChip } from "./words.tsx";

const labels = { adopt: "Adopt", decline: "Decline", retire: "Retire" };
const consequence = {
  adopt: "This becomes active guidance for agents in scope. It does not grant permissions.",
  decline: "The proposal stays in history. Any active direction stays in effect.",
  retire: "Agents will no longer receive this as active guidance. The record stays in history.",
};
type Action = DirectionReview["action"];
export function ChangedInputs({ edition, plain = false }: { edition: DirectionEdition; plain?: boolean }) {
  const render = (ref: string) => (plain ? <code>{ref}</code> : <RefChip value={ref} />);
  return (
    <div className="dir-changes">
      {edition.changes.map(({ input, current }) => (
        <div key={input}>
          {render(input)} <span>→</span> {current ? render(current) : "No current revision"}
        </div>
      ))}
    </div>
  );
}
type Props = {
  edition: DirectionEdition;
  action: Action;
  done: (ref: string) => void;
  retry: () => void;
  disabled: boolean;
};
export function Review(props: Props) {
  // A refresh must never transfer a checked acknowledgement to a new set of changed inputs.
  const [snapshot, show] = useState<DirectionEdition>();
  return (
    <>
      <button
        className={props.action === "adopt" ? "btn primary" : "btn"}
        aria-haspopup="dialog"
        disabled={props.disabled}
        onClick={() => show(props.edition)}
      >
        {labels[props.action]}…
      </button>
      {snapshot && <Confirmation {...props} edition={snapshot} close={() => show(undefined)} />}
    </>
  );
}
function reasonLabel(action: Action, e: DirectionEdition) {
  return action === "retire" && e.kind === "goal" ? "Final result or reason for retiring" : "Reason for this decision";
}
function Confirmation({ edition: e, action, done, retry, disabled, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, set] = useState(false);
  const [issue, fail] = useState("");
  const [reason, edit] = useState("");
  const live = useContext(Live);
  const label = labels[action];
  const stale = action === "adopt" && e.changes.length > 0;
  const locked = busy || disabled;
  async function submit() {
    if (locked || !reason.trim() || issue) return;
    set(true);
    try {
      const result = await reviewDirection({
        action,
        ref: e.ref,
        reason: reason.trim(),
        ...(stale && { seen: e.changes }),
      });
      if (!result.applied || !result.ref) {
        fail("Not applied. Review the latest revision and its inputs.");
        return;
      }
      dialog.current?.close();
      done(result.ref);
    } catch {
      fail("Review not confirmed. Check the record before trying again.");
    } finally {
      set(false);
    }
  }
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  return (
    <dialog
      className="dir-dialog"
      aria-label={`${label} revision ${e.revision}`}
      ref={dialog}
      onClose={close}
      onKeyDown={(ev) => ev.stopPropagation()}
      onCancel={(ev) => {
        if (busy) ev.preventDefault();
        else if (issue) retry();
      }}
    >
      <form
        className="form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit();
        }}
      >
        <h2>
          {label} <bdi>{e.title}</bdi>?
        </h2>
        <p>
          <bdi>{e.scope}</bdi> · r{e.revision}
        </p>
        <div className="prose" dir="auto">
          {e.statement}
        </div>
        <div>{consequence[action]}</div>
        {stale && (
          <>
            <ChangedInputs edition={e} plain />
            <label className="dir-confirm">
              <input type="checkbox" name="seen" required disabled={busy} />I reviewed these changed inputs and want to
              adopt this revision as written.
            </label>
          </>
        )}
        <label>
          {reasonLabel(action, e)}
          <textarea
            rows={3}
            maxLength={1000}
            required
            value={reason}
            onChange={(event) => edit(event.target.value)}
            readOnly={busy}
          />
        </label>
        {issue && <div role="alert">{issue}</div>}
        {!live && <div role="status">Reconnect to submit a review.</div>}
        <div className="row">
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              dialog.current!.close();
              if (issue) retry();
            }}
          >
            {issue ? "Close and refresh" : "Cancel"}
          </button>
          {!issue && (
            <button type="submit" className="btn primary" disabled={locked || !reason.trim()}>
              {busy ? "Recording…" : `${label} r${e.revision}`}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
