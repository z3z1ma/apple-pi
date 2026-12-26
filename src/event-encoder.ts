import type { HostEvent, HostState } from "./browser-contract.ts";
import { browserChanges, stateChanges } from "./changes.ts";

// The host broadcasts one event object to all subscribers. Share encoding, not socket queues:
// stalled clients can have different baselines, and member snapshots must never alias owner ones.
export function eventEncoder(compact = false) {
  const changes = compact ? browserChanges : stateChanges;
  const members = new WeakMap<HostState, HostState>();
  const deltas = new WeakMap<HostState, WeakMap<HostState, string>>();
  const lines = new WeakMap<HostEvent, string>();
  return {
    visible(state: HostState, member: boolean): HostState {
      if (!member) return state;
      return members.getOrInsertComputed(state, () => {
        const {
          supervisorRevision: _,
          supervisorPaused: _paused,
          supervisorRunning: _running,
          supervisorSettings: _settings,
          workspaceReport: _report,
          taskViewChanges: _taskViews,
          trustRevision: _trust,
          ...shared
        } = state;
        return { ...shared, browsers: [] };
      });
    },
    delta(before: HostState, after: HostState): string {
      const byBaseline = deltas.getOrInsertComputed(after, () => new WeakMap<HostState, string>());
      return byBaseline.getOrInsertComputed(
        before,
        () => `${JSON.stringify({ type: "state", changes: changes(before, after) })}\n`,
      );
    },
    line(event: HostEvent): string {
      return lines.getOrInsertComputed(event, () => `${JSON.stringify(event)}\n`);
    },
  };
}
