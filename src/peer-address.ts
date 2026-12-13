import { createHash, randomUUID } from "node:crypto";
import type { Caller } from "./operations.ts";

// Parse before dispatch. A malformed or conflicting route must never become a local action.
export function splitAddress(value: string, host?: string) {
  if (!value.includes("/")) return { host, agent: value };
  const match = /^([\w-]{1,64})\/([^/]+)$/.exec(value.trim());
  if (!match || !match[2]!.trim() || (host !== undefined && host !== match[1]))
    throw new Error("Use host/name or host/UUID without a conflicting host.");
  return { host: match[1]!, agent: match[2]! };
}

// A tool invocation, not its payload, identifies an effect. Two identical messages
// in a single assistant turn are distinct; replay of the same call is not.
export function retryKey(caller: Caller, id?: string) {
  if (id !== undefined) return id;
  if (!caller.toolCallId) return randomUUID();
  return (
    "call:" +
    createHash("sha256")
      .update(JSON.stringify([caller.assistantEntry?.(), caller.toolCallId]))
      .digest("hex")
  );
}
