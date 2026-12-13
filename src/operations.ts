import type { Static, TObject } from "typebox";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import type { Trajectory } from "./store.ts";

// Who performs an operation: a trajectory, through its model's tool call or a script it launched, or the human (null).
export interface Caller {
  trajectory: Trajectory | null;
  cwd: string;
  // A program asked for a full structured response rather than a model-sized preview.
  fullResult?: boolean;
  toolCallId?: string;
  assistantEntry?: () => string | undefined;
  // The caller's latest transcript entry when it acts, and the script call record when a script acts.
  position: () => { seq: number; entryId: string | null; callId: number | null };
}

export interface Result {
  text: string;
  // The record the operation made, such as message:12, link:4, task:3 or trajectory:Kit.
  ref?: string;
  [field: string]: unknown;
}

export interface Operation<T extends TObject = TObject> {
  name: string;
  description: string;
  parameters: T;
  prepareArguments?: (input: unknown) => unknown;
  run: (caller: Caller, params: Static<T>, signal?: AbortSignal) => Result | Promise<Result>;
}

// What the operations list shows and checks of an operation.
export type Described = Pick<Operation, "name" | "description" | "parameters" | "prepareArguments">;

export const defineOperation = <T extends TObject>(operation: Operation<T>) => operation as unknown as Operation;

// Gives an enum value written with other case or surrounding whitespace its one declared spelling. Pi's validation
// coerces the rest: a single value for a list, numbers and booleans written as text, a number for a string.
export function coerce(schema: any, value: any): any {
  if (typeof value === "string" && schema.enum)
    return schema.enum.find((option: unknown) => String(option).toLowerCase() === value.trim().toLowerCase()) ?? value;
  if (Array.isArray(value) && schema.items) return value.map((item) => coerce(schema.items, item));
  if (value && typeof value === "object" && schema.properties)
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        schema.properties[key] ? coerce(schema.properties[key], item) : item,
      ]),
    );
  return value;
}

// Validates parameters as Pi validates a model's tool call, coercion included.
export const validate = (operation: Described, params: unknown) =>
  validateToolArguments(operation, {
    type: "toolCall",
    id: "",
    name: operation.name,
    arguments: coerce(operation.parameters, operation.prepareArguments ? operation.prepareArguments(params) : params),
  });

export function toTool(operation: Operation, caller: Caller) {
  return defineTool({
    name: operation.name,
    label: operation.name,
    description: operation.description,
    parameters: operation.parameters,
    prepareArguments: (args) =>
      coerce(operation.parameters, operation.prepareArguments ? operation.prepareArguments(args) : args),
    execute: async (toolCallId, params, signal) => {
      const result = await operation.run({ ...caller, toolCallId }, params, signal);
      return { content: [{ type: "text" as const, text: result.text }], details: result };
    },
  });
}

// A JSON schema as a short type, such as {to: string[], note?: string}.
function shape(schema: any): string {
  if (schema.anyOf) return schema.anyOf.map(shape).join(" | ");
  if (schema.enum) return schema.enum.map((value: unknown) => JSON.stringify(value)).join(" | ");
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.type === "array") return schema.items.anyOf ? `(${shape(schema.items)})[]` : `${shape(schema.items)}[]`;
  if (schema.type !== "object") return schema.type ?? "JSON";
  const fields = Object.entries(schema.properties ?? {}).map(
    ([name, field]) => `${name}${schema.required?.includes(name) ? "" : "?"}: ${shape(field)}`,
  );
  return `{${fields.join(", ")}}`;
}

export const describe = (operations: Described[]) =>
  operations.map((o) => `${o.name} ${shape(o.parameters)}\n  ${o.description}`).join("\n");
