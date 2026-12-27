import { Type, type Static } from "typebox";

export const explicitTaskOutcome = Type.Enum(["success", "failure", "cancelled"]);
const taskOutcome = Type.Enum([...explicitTaskOutcome.enum, "unspecified"], { type: "string" });
export type ExplicitTaskOutcome = Static<typeof explicitTaskOutcome>;
export type TaskOutcome = Static<typeof taskOutcome>;
export const taskCompletionFilter = Type.Object(
  {
    task: Type.Integer(),
    outcome: Type.Optional(taskOutcome),
    after: Type.Optional(Type.String({ pattern: "^(0|[1-9][0-9]*)$" })),
    completionId: Type.Optional(Type.String({ pattern: "^[1-9][0-9]*$" })),
  },
  { additionalProperties: false },
);

export type TaskCompletionFilter = Static<typeof taskCompletionFilter>;

export interface TaskCompletion {
  id: string;
  task: number;
  outcome: TaskOutcome;
  result: unknown;
  detail: string | null;
  changedBy: string | null;
  completedAt: string;
}

export type LocalTaskCompletion = TaskCompletion & { refs: string[] };
