import { forMe } from "./identity.ts";
import type { AttentionEvent, HostState } from "../browser-contract.ts";

// Each host has its own monotonic sequence. The first state (or a restarted host) establishes a baseline;
// reconnecting to the same host retains the cursor, including when the state stream is coalesced.
export function trackAttention(deliver: (event: AttentionEvent) => void) {
  let host: string | undefined;
  let started: string | undefined;
  let through = 0;
  return (state: Pick<HostState, "host" | "attention">) => {
    const latest = state.attention.at(-1)?.id ?? 0;
    if (host !== state.host.id || started !== state.host.started_at) {
      started = state.host.started_at;
      host = state.host.id;
      through = latest;
      return;
    }
    for (const event of state.attention) {
      if (event.id <= through) continue;
      through = event.id;
      if (forMe(event.personId)) deliver(event);
    }
  };
}
