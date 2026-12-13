// Same-owner rows in the shell act on the same records and preferences as the
// peer's workspace frame. Keep the peer bound even if navigation changes during undo.
import type { HostState, TrajectoryInfo } from "./api.ts";
import { useRoute } from "./route.ts";
import {
  archiveAgent,
  markSeen,
  notDone,
  snoozeAgent,
  togglePin,
  useTiers,
  type Need,
  type Tiers,
} from "./attention.ts";

export function useRemoteTiers(peer: string, state: HostState, needs: Need[]): Tiers {
  // The owner observer sits outside the routed app. Quiet and automatically
  // archived rows must follow navigation even if no host sends a new snapshot.
  useRoute();
  return useTiers(state, needs, peer)!;
}

export function remoteAttention(peer: string) {
  if (!peer) throw new Error("Missing network destination.");
  return {
    markSeen: (t: TrajectoryInfo, seq: number, written: number) => markSeen(t, seq, written, peer),
    togglePin: (t: TrajectoryInfo) => togglePin(t, peer),
    snoozeAgent: (id: string, name: string, until: number | null) => snoozeAgent(id, name, until, peer),
    archiveAgent: (state: HostState, name: string, needs: Need[]) => archiveAgent(state, name, needs, peer),
    notDone: (id: string) => notDone(id, peer),
  };
}
