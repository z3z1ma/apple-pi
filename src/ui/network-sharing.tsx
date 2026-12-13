import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { Visibility } from "../core/network.ts";
import { showRefusal, type TrajectoryInfo } from "./api.ts";
import { ask } from "./controls.tsx";
import { share } from "./network-api.ts";
import { useDirectory } from "./remote-directory.tsx";
import { Live } from "./time.tsx";
import "./network-sharing.css";

function confirmSharing(name: string, current: Visibility, next: Visibility) {
  if (next === "private" || (current === "write" && next === "read")) return true;
  return ask(
    `Share ${name} with the network?`,
    [
      "Everyone on the network, including agents, can read past and future messages, pending decision questions, tool calls and command output. Check for secrets before sharing.",
      next === "write"
        ? "Others can also send messages that may wake the agent and trigger work. They cannot act as the owner."
        : "Others can read but cannot send messages.",
      "New forks start shared read-only. Making this agent private later does not revoke forks or retract copies others have read.",
    ],
    "Share",
  );
}

export function NetworkSharing({ info }: { info: TrajectoryInfo }) {
  const { data, error, refresh } = useDirectory();
  const live = useContext(Live);
  const [saving, setSaving] = useState<Visibility>();
  const waiting = useRef(false);
  useLayoutEffect(() => {
    if (waiting.current) {
      waiting.current = false;
      setSaving(undefined);
    }
  }, [data, error]);
  const current = data?.agents.find((agent) => agent.id === info.id)?.visibility;
  const ready = live && !error ? current : undefined;
  const revision = useRef(0);
  // A modal outlives the initiating record on navigation. Do not use consent
  // collected for a different host, agent or previous permission level.
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [info.id, data?.self.id, ready],
  );
  if (!current) return null;
  async function save(next: Visibility) {
    if (!ready || ready === next || saving) return;
    const before = revision.current;
    if (!(await confirmSharing(info.name, ready, next)) || before !== revision.current) return;
    setSaving(next);
    try {
      await share(info.id, next);
      waiting.current = true;
    } catch (reason) {
      setSaving(undefined);
      showRefusal(String(reason));
    } finally {
      refresh();
    }
  }
  return (
    <label
      className="network-sharing"
      title="Who else on the network can read this agent’s transcript and send messages"
    >
      {saving ? "Saving…" : "Network"}
      <select
        aria-label="Network sharing"
        disabled={!ready || !!saving}
        value={saving ?? current}
        onChange={(event) => void save(event.target.value as Visibility)}
      >
        <option value="private">Private</option>
        <option value="read">Read only</option>
        <option value="write">Read &amp; write</option>
      </select>
    </label>
  );
}

export function ForkSharing({ id }: { id: string | undefined }) {
  const { data } = useDirectory();
  const visibility = data?.agents.find((agent) => agent.id === id)?.visibility;
  return visibility && visibility !== "private" ? (
    <p className="network-inheritance">This fork starts read-only on the network, including your first message.</p>
  ) : null;
}
