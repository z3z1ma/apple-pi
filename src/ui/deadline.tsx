import { useContext, useId, useRef, type FormEvent } from "react";
import { deadlineText } from "../time.ts";
import { operation } from "./api.ts";
import { busy, Live, useNow } from "./facts.ts";

export function DeadlineForm({
  target,
  deadline,
  closed,
}: {
  target: { name: string } | { task: number };
  deadline: string | null;
  closed?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const now = useNow();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const value = (form.elements.namedItem("deadline") as HTMLInputElement).value.trim();
    if (await busy(form, operation("set_deadline", { ...target, deadline: value || null }))) ref.current?.hidePopover();
  }
  return (
    <>
      <button className="link" popoverTarget={id} disabled={!live} title="Advisory only; never stops work">
        {deadline ? (closed ? `Deadline ${deadline}` : deadlineText(deadline, now)) : "Set deadline"}
      </button>
      <div popover="auto" id={id} className="model-form" ref={ref}>
        <form className="form" onSubmit={submit} key={`${JSON.stringify(target)}:${deadline}`}>
          <span className="label">Advisory only · blank clears</span>
          <label>
            Deadline (UTC or offset){" "}
            <input name="deadline" defaultValue={deadline ?? ""} placeholder="2026-12-08T21:30:00Z" />
          </label>
          <div className="row">
            <button className="btn primary">Set</button>
          </div>
        </form>
      </div>
    </>
  );
}
