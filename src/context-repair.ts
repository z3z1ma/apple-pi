import { isContextOverflow, type AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { Store, Trajectory } from "./store.ts";
import type { createContexts } from "./context.ts";
import { overflowTokens } from "./context-overflow.ts";

const limit = 8;

// The SDK also classifies byte limits, bodyless errors and some quota
// responses as overflow. None proves the working context was rejected.
export function contextRefusal(error: string) {
  if (!isContextOverflow({ stopReason: "error", errorMessage: error } as AssistantMessage)) return false;
  if (/request_too_large|decoded body exceeds|maximum (?:request|body) size/i.test(error)) return false;
  return /context[_ ](?:window|length|size)|prompt (?:is |too |exceeds|length|token|has|contains)|input (?:token|length|is too long)|range of input length|reduce the length of the messages|exceeded model token limit/i.test(
    error,
  );
}

type Repair = {
  rejected: number;
  version: number;
  steps: number;
  feedback: string;
  retry: boolean;
};

export interface RepairSession {
  trajectory: Trajectory;
  session: AgentSession;
  runId?: string | undefined;
  repair?: Repair | undefined;
  replacementFor?: number | undefined;
  checked?: boolean;
}

export function contextRepair(store: Store, contexts: ReturnType<typeof createContexts>) {
  // Like interrupted commands, unfinished repairs are not replayed at startup.
  store.recoveries.interrupt();

  function open(live: RepairSession, model: string, window: number) {
    const t = live.trajectory;
    const rejected = store.recoveries.previous(t.id, store.latestStackVersionId(t.id), model);
    if (!rejected || !contextRefusal(rejected.error)) return;
    const system = store.systemState(t.id)?.entry.message;
    if (!system) return;
    const through = store.transcriptWindow(t.id, {}, 1)[0]!.seq;
    const counts = overflowTokens(rejected.error);
    const size = counts
      ? `${counts.prompt} input tokens > ${counts.limit} maximum`
      : `configured window ${window} tokens`;
    const content = [
      `Context recovery · provider rejected inference ${rejected.id} (${size}).`,
      `Your editable working stack through transcript seq ${rejected.through_seq} is at ${contexts.paths(t).context}. Later events and new mail will follow your edit automatically.`,
      `Use bash to inspect and replace that JSON array. Keep a leading system message with the prompt and tools. Decide what to carry forward so you can resume the interrupted work. The transcript remains available via introspect (trajectory_id ${t.id}). Check committed actions; don't repeat them.`,
      `Only repair the file. Do not perform the work, contact others or reply here. A valid edit at the end of a tool batch returns you immediately to ordinary work; repair exchanges stay in history only. A reply without tools ends recovery as a failure.`,
    ].join("\n");
    contexts.pin(t, rejected.through_seq);
    const version = store.transaction(() => {
      const version = store.addStackVersion({
        trajectory_id: t.id,
        base_seq: through,
        origin: "edit",
        note: `Detached context repair for inference ${rejected.id}`,
        messages: [
          {
            ...system,
            toolsAdded: system.toolsAdded?.filter((tool) => ["bash", "introspect"].includes(tool.name)) ?? [],
          },
          { role: "user", content, timestamp: Date.now() },
        ],
      });
      store.recoveries.begin(t.id, rejected.id, version, live.runId!);
      return version;
    });
    live.repair = { rejected: rejected.id, version, steps: 0, feedback: "", retry: live.session.autoRetryEnabled };
  }

  function reading(repair: Repair, session: AgentSession) {
    // Provider backoff also consumes repair dispatches. Prevent the SDK
    // from crossing the bound on an error at the final step.
    if (++repair.steps === limit) session.setAutoRetryEnabled(false);
    return ` | context recovery ${repair.steps}/${limit} · only bash and introspect; edit context.json to resume. ${repair.feedback}`;
  }

  function advance(live: RepairSession, window: number) {
    const repair = live.repair!;
    const result = contexts.reconcile(
      live.trajectory,
      `during recovery from inference ${repair.rejected}`,
      window,
      repair.rejected,
    );
    if (typeof result === "number") {
      live.replacementFor = repair.rejected;
      live.session.setAutoRetryEnabled(repair.retry);
      live.repair = undefined;
      return true;
    }
    repair.feedback = result ? `Rejected edit: ${result}. Original restored.` : "";
    return repair.steps < limit;
  }

  function stop(live: RepairSession, reason?: string) {
    const repair = live.repair;
    if (repair) {
      const detail =
        reason ??
        (repair.steps >= limit ? `Reached ${limit} repair steps. ${repair.feedback}` : "No replacement submitted.");
      const error = `Context recovery failed for inference ${repair.rejected}: ${detail} The original stack is intact.`;
      store.recoveries.end(repair.rejected, error);
      live.session.setAutoRetryEnabled(repair.retry);
      live.repair = undefined;
      contexts.materialize(live.trajectory);
      return error;
    }
    if (live.replacementFor && reason) {
      const error = `After context recovery for inference ${live.replacementFor}: ${reason}`;
      store.recoveries.failedReplacement(live.replacementFor, error);
      live.replacementFor = undefined;
      return error;
    }
    return undefined;
  }
  return { open, reading, advance, stop };
}
