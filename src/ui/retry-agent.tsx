import { useContext, useState } from "react";
import { retry, showRefusal, type TrajectoryInfo } from "./api.ts";
import { Live } from "./facts.ts";
import { session } from "./identity.ts";

export function RetryAgent({ info, close }: { info: TrajectoryInfo; close?: () => void }) {
  const live = useContext(Live);
  const [pending, setPending] = useState<string>();
  const run = info.last_completion;
  if (info.state !== "idle" || run?.outcome !== "failure" || session()?.person.role !== "owner") return null;
  const busy = pending === run.runId;
  async function start(runId: string) {
    close?.();
    setPending(runId);
    try {
      await retry(info.id, runId);
    } catch (error) {
      showRefusal(`Could not confirm retry. ${String(error)}`);
    } finally {
      setPending(undefined);
    }
  }
  const props = {
    disabled: !live || busy || info.held,
    title: "Continue from the latest context without sending a message",
    onClick: () => void start(run.runId),
  };
  const text = busy ? "Retrying…" : "Retry";
  return close ? (
    <button role="menuitem" {...props}>
      <span>{text}</span>
    </button>
  ) : (
    <p>
      <button className="btn" {...props}>
        {text}
      </button>
    </p>
  );
}
