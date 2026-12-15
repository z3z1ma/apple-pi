import type { NetworkAgent } from "../core/network.ts";
import { AgentMenuItems, AgentMenuTrigger } from "./agent-menu.tsx";
import { showRefusal } from "./api.ts";
import { manualArchiveBlockReason } from "./archive-policy.ts";
import { choicesOf, isArchived, pinsOf } from "./attention.ts";
import { DescendantActions } from "./descendant-actions.tsx";
import { copyEvidence } from "./evidence-menu.tsx";
import { indexOf } from "./facts.ts";
import { namedViewer } from "./identity.ts";
import { useOwners, type OwnerSnapshot } from "./owner-snapshots.tsx";
import { remoteAttention } from "./remote-attention.ts";
import { openSplit, paths } from "./route.ts";

export { agentContextMenu as remoteContextMenu, agentMenuKey as remoteMenuKey } from "./agent-menu.tsx";

// A directory entry is just an address, not authorization to act. Only a live
// owner snapshot may supply the record, descendant graph, needs and tier marks.
function ownedAgent(owner: OwnerSnapshot | undefined, id: string) {
  if (!owner?.live) return;
  const t = indexOf(owner.state).byId.get(id);
  if (t) return { ...owner, t };
  return;
}

export function useRemoteAction() {
  const owners = useOwners();
  return (peer: string, id: string, action: "pin" | "leave") => {
    const target = ownedAgent(owners.get(peer), id);
    if (!target) return showRefusal(`This action requires a live agent on a machine you own (${peer}).`);
    const { state, needs, tiers, t } = target;
    const actions = remoteAttention(peer);
    if (action === "pin") void actions.togglePin(t);
    else if (isArchived(tiers, t)) actions.notDone(id);
    else void actions.archiveAgent(state, t.name, needs);
  };
}

type Row = { peer: string; agent: NetworkAgent; live: boolean };

function RemoteItems({ peer, agent, live, close }: Row & { close: () => void }) {
  const owners = useOwners();
  const target = live && ownedAgent(owners.get(peer), agent.id);
  const address = `${peer}/${agent.id}`;
  const path = paths.remote(address);
  return (
    <>
      {target ? (
        <AgentMenuItems
          peer={peer}
          state={target.state}
          t={target.t}
          pinned={!!target.t.pinned}
          archived={isArchived(target.tiers, target.t)}
          snoozed={target.tiers.snoozed.get(target.t.name)}
          needs={target.needs}
          archiveReason={manualArchiveBlockReason(
            target.state,
            target.t,
            namedViewer() ? pinsOf(target.state) : new Set(),
            choicesOf(target.needs),
          )}
          close={close}
        />
      ) : (
        <button role="menuitem" disabled={!live} onClick={() => (close(), openSplit(path))}>
          <span>Open in split{!live && <small>Machine unavailable</small>}</span>
        </button>
      )}
      <button role="menuitem" onClick={() => (close(), copyEvidence(address))}>
        <span>Copy agent address</span>
      </button>
      <button role="menuitem" onClick={() => (close(), copyEvidence(new URL(path, location.origin).href))}>
        <span>Copy link</span>
      </button>
    </>
  );
}

export function RemoteMenu(row: Row) {
  const { peer, agent } = row;
  return (
    <AgentMenuTrigger name={`${agent.name} on ${peer}`} id={`network-${peer}-${agent.id}`}>
      {(close) => <RemoteItems {...row} close={close} />}
    </AgentMenuTrigger>
  );
}

export function RemoteDescendantMenu({ peer, agent, live }: Row) {
  const owners = useOwners();
  const target = live && ownedAgent(owners.get(peer), agent.id);
  if (!target) return null;
  return (
    <DescendantActions
      menu
      peer={peer}
      state={target.state}
      lead={target.t}
      needs={target.needs}
      tiers={target.tiers}
    />
  );
}
