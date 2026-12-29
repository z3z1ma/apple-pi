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

// Match the access store’s complete identity regardless of directory field order.
function audienceKey(target: Audience) {
  if ("owner" in target) return JSON.stringify({ owner: target.owner });
  const { id, owner, host, user } = target.peer;
  return JSON.stringify({ peer: { id, owner, host, user } });
}

function choices(sharing: NetworkDirectory["sharing"], id: string) {
  const options = new Map<string, { target: Audience; mode: Mode }>();
  for (const peer of sharing?.peers ?? []) {
    for (const target of [{ owner: peer.owner }, { peer }])
      options.set(audienceKey(target), { target, mode: "default" });
  }
  const rules = sharing?.rules.filter((r) => r.agent === id) ?? [];
  for (const { audience: target, visibility: mode } of rules) options.set(audienceKey(target), { target, mode });
  return { options, rules };
}

function fallbackRule(
  network: Visibility | undefined,
  rules: NonNullable<NetworkDirectory["sharing"]>["rules"],
  target?: Audience,
) {
  if (!network || !target) return;
  const ownerRule =
    "peer" in target && rules.find(({ audience }) => "owner" in audience && audience.owner === target.peer.owner);
  return ownerRule ? `${labels[ownerRule.visibility]} from owner` : `${labels[network]} from network`;
}

function ruleSummary(current: Mode | undefined, fallback: string | undefined, count: number) {
  if (fallback) return current === "default" ? `Inherited: ${fallback}` : `Override · Inherit restores ${fallback}`;
  if (count) return `${count} ${count === 1 ? "override stays" : "overrides stay"} in effect when the default changes.`;
  return "Applies to all other owners and their machines.";
}

function confirmSharing(name: string, next: Mode, fallback: string | undefined, target?: Audience) {
  if (next === "private") return true;
  const inherit = next === "default";
  const read = inherit || readable(next);
  return ask(
    `${name} · ${label(target)} · ${labels[next]}?`,
    [
      inherit
        ? `Remove this override. Current fallback: ${fallback}. Future changes to the broader rule may allow both reading and messaging.`
        : "The rule applies to people and agents. A machine rule overrides its owner’s rule, which overrides the network default.",
      read
        ? "Readers see past and future messages, tool calls and command output, including earlier requests for private advice. They can download files published in chat and see shared decision questions, advice and discussion status. Only your workspace can record an answer. Orbit shows active satellites’ names, states and general connections, even for private agents. Live readers also see each other’s names, pointers and reading positions unless paused. Changing access ends live prompts. Check for secrets before sharing. New forks start read-only for readers."
        : "They can find this agent and send messages, but cannot read history or pending decisions.",
      next === "read"
        ? "Read only does not allow sending messages or posting advice."
        : read
          ? "Writers can post recommendations and perspectives. Messages may wake the agent and trigger work."
          : "Messages may wake the agent and trigger work. Senders cannot act as the owner.",
      "Later changes do not revoke copies, existing forks or more specific rules.",
    ],
    inherit ? "Inherit" : "Share",
  );
}

function agentVisibility(data: NetworkDirectory | undefined, id: string | undefined) {
  return data?.agents.find((agent) => agent.id === id)?.visibility;
}

function useSharing(id: string) {
  const { data, error, refresh } = useDirectory();
  const live = useContext(Live);
  const [selected, choose] = useState("");
  const { options, rules } = choices(data?.sharing, id);
  const option = options.get(selected);
  const network = agentVisibility(data, id);
  const fallback = fallbackRule(network, rules, option?.target);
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
    if (!(await confirmSharing(name, next, fallback, option?.target)) || before !== revision.current) return;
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
  return { network, options, fallback, count: rules.length, selected, choose, current, ready, saving, save };
}

function SharingAudience({ sharing }: { sharing: ReturnType<typeof useSharing> }) {
  const { selected, saving, choose, count, current, options } = sharing;
  return (
    <label>
      Sharing audience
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
    </label>
  );
}

function SharingEffect({ sharing }: { sharing: ReturnType<typeof useSharing> }) {
  const { options, fallback, count, selected, current, ready, saving } = sharing;
  return (
    <span className="sharing-effect" role="status">
      {selected && current && <bdi>{label(options.get(selected)?.target)}</bdi>}
      {!ready ? "Sharing unavailable" : saving ? "Saving…" : ruleSummary(current, fallback, count)}
    </span>
  );
}

export function NetworkSharing({ info }: { info: TrajectoryInfo }) {
  const sharing = useSharing(info.id);
  const { network, selected, current, ready, saving, save } = sharing;
  if (!network) return null;
  return (
    <span className="network-sharing" role="group" aria-label="Network sharing">
      <SharingAudience sharing={sharing} />
      <label>
        Network sharing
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
      </label>
      <SharingEffect sharing={sharing} />
      <span>
        Machine rules take priority over owner rules, then the network default. Your own workspaces keep full access.
      </span>
    </span>
  );
}

export function ForkSharing({ id }: { id: string | undefined }) {
  const { data, enabled, error } = useDirectory();
  // An empty recipient is unselected. A fork by name may have no active directory ID.
  if (!enabled || id === "") return null;
  const visibility = agentVisibility(data, id);
  // Retired sources disappear from the directory, but their stored rules can still be copied.
  if (error || !visibility || !data?.sharing)
    return (
      <p className="network-inheritance">
        Sharing unknown. Network readers may see this fork, including your first message.
      </p>
    );
  const readers = data.sharing.rules.some((r) => r.agent === id && readable(r.visibility));
  return readers || readable(visibility) ? (
    <p className="network-inheritance">
      Network readers get read-only access to this fork, including your first message. Message-only access does not
      carry over.
    </p>
  ) : null;
}
