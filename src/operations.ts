import type { Static, TObject } from "typebox";
import { validateToolArguments, type ToolCall } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { Trajectory } from "./store.ts";

// Who performs an operation: a trajectory, through its model's tool call or a script it launched, or the human (null).
export interface Caller {
  trajectory: Trajectory | null;
  cwd: string;
  // The caller's latest transcript entry when it acts, and the script call record when a script acts.
  position: () => { seq: number; entryId: string | null; callId: number | null };
}

export interface Result {
  text: string;
  [field: string]: unknown;
}

export interface Operation<T extends TObject = TObject> {
  name: string;
  description: string;
  parameters: T;
  run: (caller: Caller, params: Static<T>, signal?: AbortSignal) => Result | Promise<Result>;
}

export const defineOperation = <T extends TObject>(operation: Operation<T>) => operation as unknown as Operation;

// Validates parameters as Pi validates a model's tool call, coercion included.
export const validate = (operation: Operation, params: unknown) =>
  validateToolArguments(operation, { type: "toolCall", id: "", name: operation.name, arguments: params as ToolCall["arguments"] });

export function toTool(operation: Operation, caller: Caller) {
  return defineTool({
    name: operation.name,
    label: operation.name,
    description: operation.description,
    parameters: operation.parameters,
    execute: async (_id, params, signal) => {
      const result = await operation.run(caller, params, signal);
      return { content: [{ type: "text" as const, text: result.text }], details: result };
    },
  });
}
