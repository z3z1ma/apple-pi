import { endMarked, HOST_MARKER } from "./shell.ts";
import type { Store, Trajectory } from "./store.ts";

// What the trajectory had in progress on a host that ended without finishing it.
// A call it left without a result is answered by its tool result when the trajectory next activates.
function priorWork(store: Store, trajectory: Trajectory, hostId: string, inferenceEnd = "no response recorded") {
  return [
    ...store
      .openInferences(trajectory.id, hostId)
      .map((inference) => `inference ${inference.id} dispatched ${inference.created_at} (${inferenceEnd})`),
    ...store
      .openMonitors(trajectory.id, hostId)
      .map(
        (command) =>
          `command ${command.id} ${JSON.stringify(command.command)} (monitor) ${command.state === "queued" ? "was queued; never started" : "was running; not restored"}`,
      ),
  ];
}

// The interruption fact of each trajectory the host left work open for, as [trajectory id, fact].
export function interruptions(store: Store, hostId: string, how: string, inferenceEnd?: string) {
  const host = store.host(hostId);
  return store.trajectories().flatMap((trajectory): [string, string][] => {
    const work = priorWork(store, trajectory, hostId, inferenceEnd);
    const fact = `Interruption: host ${host.hostname} (host id ${hostId}, pid ${host.pid}, state directory ${host.state_dir}) stopped ${how}.`;
    return work.length ? [[trajectory.id, `${fact}\nInterrupted or unknown prior work: ${work.join("; ")}.`]] : [];
  });
}

// A host that never recorded its stop ended without a deliberate shutdown. Its processes are ended first; then
// each trajectory it left work open for gets the interruption as a fact, recorded with its stop; nothing is rerun.
export async function recoverCrashedHosts(store: Store, crashed: string[]) {
  for (const id of crashed) {
    await endMarked(HOST_MARKER, id);
    store.transaction(() => {
      for (const [trajectory, fact] of interruptions(store, id, "without a deliberate shutdown"))
        store.addFact(trajectory, fact, { kind: "interruption" });
      store.markHostStopped(id, "crash");
    });
  }
}
