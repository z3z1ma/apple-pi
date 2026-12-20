import { useContext, useLayoutEffect, useRef, useState } from "react";
import { readable, type Audience, type NetworkDirectory, type Visibility } from "../core/network.ts";
import { showRefusal, type TrajectoryInfo } from "./api.ts";
import { ask } from "./controls.tsx";
import { share } from "./network-api.ts";
import { machineName, useDirectory } from "./remote-directory.tsx";
import { Live } from "./time.tsx";
import "./network-sharing.css";

type Mode = Visibility | "default";
const labels = {
  private: "Private",
  contact: "Message only",
  read: "Read only",
  write: "Read & write",
  default: "Inherit",
};
function label(target?: Audience) {
  if (!target) return "Network default";
  if ("owner" in target) return `All machines of ${target.owner}`;
  const p = target.peer;
  return `${machineName(p)} (${p.id} · ${p.owner})`;
}

function choices(sharing: NetworkDirectory["sharing"], id: string) {
  const options = new Map<string, { target: Audience; mode: Mode }>();
  for (const peer of sharing?.peers ?? []) {
    for (const target of [{ owner: peer.owner }, { peer }])
      options.set(JSON.stringify(target), { target, mode: "default" });
  }
  const rules = sharing?.rules.filter((r) => r.agent === id) ?? [];
  for (const { audience: target, visibility: mode } of rules) options.set(JSON.stringify(target), { target, mode });
  return { options, rules };
}

function confirmSharing(name: string, next: Mode, target?: Audience) {
  if (next === "private") return true;
  const inherit = next === "default";
  const read = inherit || readable(next);
  return ask(
    `${name} · ${label(target)} · ${labels[next]}?`,
    [
      inherit
        ? "Remove this override and follow the broader rule, now and when it changes. This may allow both reading and messaging."
        : "The rule applies to people and agents. A machine rule overrides its owner’s rule, which overrides the network default.",
      read
        ? "Readers see past and future messages, pending decision questions, tool calls and command output. Orbit shows active satellites’ names, states and general connections, even for private agents. Live readers also see each other’s names, pointers and reading positions unless paused. Changing access ends live prompts. Check for secrets before sharing. New forks start read-only for readers."
        : "They can find this agent and send messages, but cannot read history or pending decisions.",
      next === "read"
        ? "Read only does not allow sending messages."
        : "Messages may wake the agent and trigger work. Senders cannot act as the owner.",
      "Later changes do not revoke copies, existing forks or more specific rules.",
    ],
    inherit ? "Inherit" : "Share",
  );
}

function useSharing(id: string) {
  const { data, error, refresh } = useDirectory();
  const live = useContext(Live);
  const [selected, choose] = useState("");
  const { options, rules } = choices(data?.sharing, id);
  const option = options.get(selected);
  const network = data?.agents.find((agent) => agent.id === id)?.visibility;
  const current = selected ? option?.mode : network;
  const ready = live && !error && !!current;
  const revision = useRef(0);
  const policy = JSON.stringify([data?.self, id, network, rules, selected, ready]);
  // Consent must not survive a change of host, agent, audience or policy.
  useLayoutEffect(
    () => () => {
      revision.current++;
    },
    [policy],
  );
  const [saving, setSaving] = useState<Mode>();
  const waiting = useRef(false);
  useLayoutEffect(() => {
    if (waiting.current) {
      waiting.current = false;
      setSaving(undefined);
    }
  }, [data, error]);
  async function save(name: string, next: Mode) {
    if (!ready || current === next || saving) return;
    const before = revision.current;
    if (!(await confirmSharing(name, next, option?.target)) || before !== revision.current) return;
    setSaving(next);
    try {
      await share(id, next, option?.target);
      waiting.current = true;
    } catch (reason) {
      setSaving(undefined);
      showRefusal(String(reason));
    } finally {
      refresh();
    }
  }
  return { network, options, count: rules.length, selected, choose, current, ready, saving, save };
}

export function NetworkSharing({ info }: { info: TrajectoryInfo }) {
  const { network, options, count, selected, choose, current, ready, saving, save } = useSharing(info.id);
  if (!network) return null;
  return (
    <span
      className="network-sharing"
      title="Machine overrides owner, owner overrides network. Same-owner workspaces retain full access."
    >
      <select
        aria-label="Sharing audience"
        value={selected}
        disabled={!!saving}
        onChange={(event) => choose(event.target.value)}
      >
        <option value="">Network default{count ? ` · ${count} ${count === 1 ? "override" : "overrides"}` : ""}</option>
        {selected && !current && <option value={selected}>Unavailable</option>}
        {[...options].map(([key, { target, mode }]) => (
          <option key={key} value={key}>
            {label(target)} · {labels[mode]}
          </option>
        ))}
      </select>
      <select
        aria-label="Network sharing"
        disabled={!ready || !!saving}
        value={saving ?? current ?? "default"}
        onChange={(event) => void save(info.name, event.target.value as Mode)}
      >
        {selected && <option value="default">Inherit</option>}
        <option value="private">Private</option>
        <option value="contact">Message only</option>
        <option value="read">Read only</option>
        <option value="write">Read &amp; write</option>
      </select>
    </span>
  );
}

export function ForkSharing({ id }: { id: string | undefined }) {
  const { data } = useDirectory();
  const visibility = data?.agents.find((agent) => agent.id === id)?.visibility;
  const readers = data?.sharing?.rules.some((r) => r.agent === id && readable(r.visibility));
  return readers || (visibility && readable(visibility)) ? (
    <p className="network-inheritance">Current network readers can read this fork, including your first message.</p>
  ) : null;
}
