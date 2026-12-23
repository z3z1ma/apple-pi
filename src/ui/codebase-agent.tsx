import { useState } from "react";
import type { HostState, TrajectoryInfo } from "./api.ts";
import { AgentPicker } from "./agent-picker.tsx";
import { CodeIcon } from "./codebase-tools.tsx";
import { primaryAgents } from "./facts.ts";
import { useComposerAnchor, releaseComposer } from "./composer-anchor.tsx";
import { revealCodebaseComposer } from "./codebase-compose-events.ts";
import { codebaseAgent, codebaseOnly, setParam } from "./route.ts";
import { networkPeer } from "./network-scope.ts";
import { roomAudiences } from "./code-room-handoff.ts";
import { AgentAccess, type AgentSession } from "./code-room-loop.tsx";

type Props = { state: HostState; session: AgentSession | undefined; split: (tab: string) => void };
function sessionLabels(session: AgentSession | undefined) {
  if (!session) return {};
  const granted = new Set(session.agents.map((a) => a.id));
  const audience = roomAudiences(session.directory);
  return {
    roster: true,
    describeAgent: (id: string) => {
      const chat = audience(id).label;
      return granted.has(id) ? `Session access · ${chat}` : chat;
    },
  };
}
function permission(session: AgentSession | undefined, agent: TrajectoryInfo | undefined) {
  if (!session || !agent) return;
  const audience = roomAudiences(session.directory)(agent.id);
  return {
    ...audience,
    id: agent.id,
    name: agent.name,
    granted: session.agents.some((a) => a.id === agent.id),
    disabled: agent.held || !audience.known,
    key: JSON.stringify([
      session.current.host.id,
      session.current.id,
      session.root,
      agent.id,
      agent.name,
      audience.policy,
      agent.held,
    ]),
  };
}

type Permission = ReturnType<typeof permission>;
function SessionOptions({
  session,
  access,
  launch,
}: {
  session: AgentSession;
  access: Permission;
  launch: (key: string) => void;
}) {
  return (
    <div className="codebase-agent-access">
      <div>
        <strong>Session access</strong>
        <button className="link" onClick={() => launch("manage")}>
          Manage access · {session.agents.length}
        </button>
      </div>
      {access ? (
        <div>
          <span>
            <bdi>{access.name}</bdi> · {access.granted ? "Live access" : "No access"}
          </span>
          <button className="btn small" disabled={access.disabled} onClick={() => launch(access.key)}>
            {access.granted ? "Request review…" : `Loop ${access.name} in…`}
          </button>
        </div>
      ) : (
        <p>Choose an agent below to loop them in. Selecting one never shares files.</p>
      )}
    </div>
  );
}
function AnchorNotice() {
  const anchor = useComposerAnchor();
  if (!anchor) return null;
  return (
    <div className="codebase-agent-anchor">
      <span>
        π stays anchored to <bdi>{anchor.name}</bdi>.
      </span>
      <button className="link" onClick={releaseComposer}>
        Unanchor
      </button>
    </div>
  );
}
function ReturnPanel({ agent, split }: { agent: TrajectoryInfo | undefined; split: Props["split"] }) {
  const panel = new URLSearchParams(location.search).get("panel");
  if (!panel || !codebaseOnly()) return null;
  if (agent && (panel === `agent:${agent.name}` || panel === `agent:${agent.id}`)) return null;
  return (
    <button className="btn small codebase-return-to-panel" onClick={() => split(panel)}>
      Return to side panel
    </button>
  );
}
function Conversation({ name, split }: { name: string; split: Props["split"] }) {
  const label = `Open ${name} in split`;
  return (
    <button
      className="btn small codebase-agent-split"
      aria-label={label}
      title={label}
      onClick={() => split(`agent:${name}`)}
    >
      <CodeIcon name="split" />
    </button>
  );
}

function agentTitle(agent: TrajectoryInfo | undefined, access: Permission) {
  if (!agent) return "Choose an agent for π";
  return `Working with ${agent.name}${access?.granted ? " · Live session access" : ""}`;
}
function AccessDialog({
  session,
  access,
  dialog,
  close,
}: {
  session: AgentSession;
  access: Permission;
  dialog: string;
  close: () => void;
}) {
  if (!dialog) return null;
  return (
    <AgentAccess
      session={session}
      agent={dialog === "manage" ? undefined : access}
      stale={dialog !== "manage" && access?.key !== dialog}
      close={close}
    />
  );
}
// A pairing names the project draft. It neither opens a reader nor changes who
// can see the session. Recheck the exact audience the user saw before granting.
export function CodebaseAgent({ state, session, split }: Props) {
  const selected = codebaseAgent();
  const agent = primaryAgents(state).find((a) => a.id === selected);
  const [dialog, show] = useState("");
  const local = networkPeer ? undefined : session;
  const access = permission(local, agent);
  const anchor = useComposerAnchor();
  function choose(id: string) {
    if (selected !== id) setParam("agent", id || null);
  }
  return (
    <>
      <div className="codebase-agent" data-linked={access?.granted || undefined}>
        <AgentPicker
          label="Choose Codebase agent"
          placeholder={selected === "new" ? "New agent" : "Agent"}
          title={agentTitle(agent, access)}
          clearLabel="Clear selection"
          state={state}
          selected={selected}
          onSelect={choose}
          {...sessionLabels(local)}
          {...(!anchor && {
            onNew: () => {
              choose("new");
              requestAnimationFrame(() => revealCodebaseComposer(true));
            },
          })}
          footer={(close) => (
            <>
              <AnchorNotice />
              {local && (
                <SessionOptions
                  session={local}
                  access={access}
                  launch={(key) => {
                    close();
                    show(key);
                  }}
                />
              )}
            </>
          )}
        />
        {agent && <Conversation name={agent.name} split={split} />}
        {local && <AccessDialog session={local} dialog={dialog} access={access} close={() => show("")} />}
      </div>
      <ReturnPanel agent={agent} split={split} />
    </>
  );
}
