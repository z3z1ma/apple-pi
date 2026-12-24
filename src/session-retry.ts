import type { ImageContent } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";

export const INFERENCE_RETRY = "inference_retry";

// Pi 1.9 starts an AgentSession only with a message. Keep its normal abort,
// automatic retry and settlement lifecycle, but consume our trigger before
// Agent.prompt emits or persists any messages. An empty prompt starts a fresh
// inference; context_with_system supplies the actual stack, not the SDK seed.
export function installRetry(session: AgentSession, recovering: () => boolean) {
  const { agent, sessionManager } = session;
  const prompt = agent.prompt.bind(agent);
  agent.prompt = (input, images?: ImageContent[]) => {
    if (typeof input === "string") return prompt(input, images);
    if (!Array.isArray(input)) return prompt(input);
    return prompt(
      input.filter((message) => {
        if (message.role !== "custom" || message.customType !== INFERENCE_RETRY) return true;
        sessionManager.appendCustomEntry(INFERENCE_RETRY, message.details);
        return false;
      }),
    );
  };
  // On a subsequent provider backoff, Pi omits only the newest failed
  // response. Its sparse native branch may still end in an older assistant
  // error (or just system), neither of which Agent.continue accepts.
  const resume = agent.continue.bind(agent);
  agent.continue = () => {
    if (!recovering()) return resume();
    sessionManager.appendCustomEntry(INFERENCE_RETRY, { automatic: true });
    return prompt([]);
  };
}

export function retryInference(session: AgentSession, runId: string) {
  return session.sendCustomMessage(
    { customType: INFERENCE_RETRY, content: [], display: false, details: { runId } },
    { triggerTurn: true },
  );
}
