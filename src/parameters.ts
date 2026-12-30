// The parameters of the operations a view can propose, one schema each: the host's operations take them and the view
// checker reads them, in the page as well as on the command line, so this module imports nothing of the host.
import { expectedPins } from "./core/revision.ts";
import { Type } from "typebox";
import { MAX_ATTACHMENTS } from "./core/attachments.ts";
import { explicitTaskOutcome } from "./core/task-outcome.ts";

export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

const model = {
  model: Type.Optional(Type.String({ description: "provider/id or unique suffix; default host model." })),
  effort: Type.Optional(Type.Enum([...EFFORTS], { description: "Nearest supported effort." })),
};

const budgetTarget = Type.Object(
  { usd: Type.Optional(Type.Number({ minimum: 0 })), responses: Type.Optional(Type.Integer({ minimum: 0 })) },
  {
    description: "Advisory subtree targets, shared with descendants.",
  },
);

export const taskBudgetTarget = Type.Object(
  {
    usd: Type.Optional(Type.Number({ minimum: 0 })),
    responses: Type.Optional(Type.Integer({ minimum: 0 })),
    max_concurrent_runs: Type.Optional(Type.Integer({ minimum: 0 })),
    max_active_commands: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  {
    description:
      "USD and responses are advisory lifetime subtree targets. Concurrent run and outstanding command caps are enforced.",
  },
);

const deadline = Type.String({ description: "Advisory ISO 8601 with timezone." });
const attachments = Type.Optional(
  Type.Array(Type.String(), {
    maxItems: MAX_ATTACHMENTS,
    description: "Upload IDs.",
  }),
);
const detach = Type.Optional(
  Type.Boolean({
    description: "Outside parent Stop/Leave/Retire cascades; keeps provenance, budgets and permissions.",
  }),
);
const spawn = Type.Object({
  name: Type.Optional(Type.String()),
  message: Type.String(),
  attachments,
  detach,
  ...model,
  budget: Type.Optional(budgetTarget),
  task: Type.Optional(Type.Integer({ minimum: 1, description: "Initial task owner, not membership." })),
  deadline: Type.Optional(deadline),
  cwd: Type.Optional(Type.String({ description: "Working directory; default yours." })),
  namespace: Type.Optional(
    Type.Boolean({
      description: "Use task workspace instead of cwd. Not a sandbox.",
    }),
  ),
});
const strict = { additionalProperties: false };
const forkFields = {
  message: Type.String(),
  refs: Type.Optional(Type.Array(Type.String(), { description: "References for first message." })),
  detach,
  ...model,
  budget: Type.Optional(budgetTarget),
  task: Type.Optional(Type.Integer({ minimum: 1, description: "Initial task owner, not membership." })),
  deadline: Type.Optional(deadline),
  model: Type.Optional(Type.String({ description: "provider/id or unique suffix; inherits from source." })),
  cwd: Type.Optional(Type.String({ description: "Working directory; default from's." })),
  namespace: Type.Optional(
    Type.Boolean({
      description: "Use task workspace instead of cwd. Not a sandbox.",
    }),
  ),
};
export const sideThreadParameters = Type.Object(
  { from: Type.String(), entry: Type.Optional(Type.String()), ...forkFields },
  strict,
);
const decisionRef = Type.String({ pattern: "^(decision|elicitation|consultation):[1-9][0-9]*$" });
const actions = ["join", "leave", "rename", "draft", "ready", "block", "close", "results"] as const;
export const parameters = {
  spawn,
  fork: Type.Object({ name: Type.String(), from: Type.String(), entry: Type.String(), ...forkFields }, strict),
  send: Type.Object({
    message: Type.String(),
    attachments,
    refs: Type.Optional(
      Type.Array(Type.String(), { description: "Exact references to hand off alongside the unchanged message body." }),
    ),
    to: Type.Optional(Type.Array(Type.String())),
    task: Type.Optional(Type.Integer()),
    broadcast: Type.Optional(Type.Boolean()),
    quiet: Type.Optional(Type.Boolean({ description: "Override: true queues, false wakes." })),
    wake: Type.Optional(
      Type.Boolean({
        description: "Wake for handoff.",
      }),
    ),
    id: Type.Optional(Type.String()),
  }),
  record: Type.Object(
    {
      expected: Type.Optional(expectedPins),
      body: Type.Optional(Type.String({ minLength: 1 })),
      subject: Type.Optional(Type.String()),
      refs: Type.Optional(Type.Array(Type.String())),
      from: Type.Optional(Type.String()),
      relation: Type.Optional(Type.String()),
      to: Type.Optional(Type.String()),
      note: Type.Optional(Type.String()),
      decision: Type.Optional(decisionRef),
      kind: Type.Optional(Type.Enum(["implementation", "concern", "outcome", "revisited"])),
      successor: Type.Optional(decisionRef),
    },
    strict,
  ),
  task_create: Type.Object({
    title: Type.String(),
    body: Type.Optional(Type.String()),
    path: Type.Optional(Type.String()),
    workspace: Type.Optional(
      Type.String({
        description:
          "Optional task execution directory, relative to the caller cwd; defaults to task directory/workspace.",
      }),
    ),
    budget: Type.Optional(taskBudgetTarget),
    parent: Type.Optional(Type.Integer()),
    deadline: Type.Optional(deadline),
  }),
  task: Type.Object(
    {
      id: Type.Integer(),
      action: Type.Enum([...actions]),
      pickup: Type.Optional(Type.Boolean()),
      when: Type.Optional(Type.String()),
      params: Type.Optional(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Null()]))),
      title: Type.Optional(Type.String()),
      reason: Type.Optional(Type.String({ description: "Required nonblank blocker reason for block." })),
      refs: Type.Optional(Type.Array(Type.String(), { description: "Evidence for block or close." })),
      expected: Type.Optional(expectedPins),
      completion: Type.Optional(explicitTaskOutcome),
      result: Type.Optional(Type.Unknown()),
    },
    strict,
  ),
};

// A single flat schema works across model providers. Check variant-specific field sets
// before execution and in the view checker, even when field values are still templates.
interface Fields {
  required: string[];
  optional: string[];
}
export const recordFields = {
  decision: { required: ["decision", "kind", "body", "refs"], optional: ["successor"] },
  link: { required: ["from", "relation", "to"], optional: ["note"] },
  observation: { required: ["body"], optional: ["subject", "refs", "expected"] },
};
const none: Fields = { required: [], optional: [] };
export const taskFields: Record<(typeof actions)[number], Fields> = {
  join: { required: [], optional: ["pickup", "when", "params"] },
  rename: { required: ["title"], optional: [] },
  block: { required: ["reason"], optional: ["refs"] },
  close: { required: ["completion"], optional: ["result", "refs", "expected"] },
  leave: none,
  draft: none,
  ready: none,
  results: none,
};
const publication = ["slug", "scope", "body", "expected"];
export const directionFields = {
  list: { required: [], optional: ["scope", "kind", "status", "query", "limit", "offset", "task", "input"] },
  read: { required: ["ref"], optional: [] },
  propose: { required: [...publication, "base"], optional: ["change"] },
  investigate: { required: publication, optional: ["change"] },
} satisfies Record<string, Fields>;
export function directionFieldError(input: Record<string, unknown>, action: keyof typeof directionFields) {
  return fields(input, directionFields[action]);
}
export const ideaFields = {
  list: { required: [], optional: ["task", "query", "archived", "sort", "offset", "limit"] },
  archive: { required: ["slug", "expected", "archiveRevision"], optional: [] },
  restore: { required: ["slug", "expected", "archiveRevision"], optional: [] },
  read: { required: ["ref"], optional: [] },
  publish: {
    required: ["slug", "title", "markdown", "expected"],
    optional: ["summary", "change", "questions", "refs", "parent"],
  },
} satisfies Record<string, Fields>;
export function ideaFieldError(input: Record<string, unknown>, action: keyof typeof ideaFields) {
  return fields(input, ideaFields[action]);
}
function fields(input: Record<string, unknown>, { required, optional }: Fields) {
  const missing = required.find((key) => !Object.hasOwn(input, key));
  if (missing) return `Missing required field: ${missing}.`;
  const extra = Object.keys(input).find((key) => !required.includes(key) && !optional.includes(key));
  if (extra !== undefined) return `Unexpected field: ${extra}.`;
  return undefined;
}
export function recordInputError(input: Record<string, unknown>) {
  return fields(
    input,
    "decision" in input ? recordFields.decision : "from" in input ? recordFields.link : recordFields.observation,
  );
}
export function taskInputError({ id: _id, action, ...input }: Record<string, unknown>) {
  if (action === "join" && "params" in input && !("when" in input)) return "params requires when.";
  const variant = actions.find((key) => key === action);
  return fields(input, variant ? taskFields[variant] : none);
}
