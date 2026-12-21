// The parameters of the operations a view can propose, one schema each: the host's operations take them and the view
// checker reads them, in the page as well as on the command line, so this module imports nothing of the host.
import { Type } from "typebox";
import { MAX_ATTACHMENTS } from "./core/attachments.ts";
import { explicitTaskOutcome } from "./core/task-outcome.ts";

export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

const model = {
  model: Type.Optional(
    Type.String({ description: "provider/id, or a unique ending of it; default: the host's model." }),
  ),
  effort: Type.Optional(
    Type.Enum([...EFFORTS], { description: "Thinking effort; the nearest level the model supports is used." }),
  ),
};

const budgetTarget = Type.Object(
  { usd: Type.Optional(Type.Number({ minimum: 0 })), responses: Type.Optional(Type.Integer({ minimum: 0 })) },
  {
    description:
      "Optional advisory subtree targets from creation; not reserved or enforced. Descendants share all enclosing targets.",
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

const deadline = Type.String({ description: "Advisory absolute ISO 8601 deadline with timezone; not enforced." });
const attachments = Type.Optional(
  Type.Array(Type.String(), {
    maxItems: MAX_ATTACHMENTS,
    description: "IDs of uploaded attachments to include with the message.",
  }),
);
const detach = Type.Optional(
  Type.Boolean({
    description:
      "Start permanently lifted: top-level and outside the starter’s Stop, Leave and Retire cascades. Keeps provenance, budgets and permissions.",
  }),
);
const spawn = Type.Object({
  name: Type.Optional(Type.String()),
  message: Type.String(),
  attachments,
  detach,
  ...model,
  budget: Type.Optional(budgetTarget),
  task: Type.Optional(
    Type.Integer({ minimum: 1, description: "Assign the initial task owner; independent of membership." }),
  ),
  deadline: Type.Optional(deadline),
  cwd: Type.Optional(Type.String({ description: "Working directory; default yours." })),
  namespace: Type.Optional(
    Type.Boolean({
      description:
        "Use the explicit task’s workspace as cwd; cannot be combined with cwd. Shared filesystem, not a sandbox.",
    }),
  ),
});
export const parameters = {
  spawn,
  fork: Type.Object({
    name: Type.Optional(Type.String({ description: "New agent name; required unless sideThread is true." })),
    from: Type.String(),
    entry: Type.Optional(
      Type.String({
        description:
          "Committed entry id; required unless sideThread is true, when omission means the latest committed cut.",
      }),
    ),
    message: Type.String(),
    refs: Type.Optional(
      Type.Array(Type.String(), { description: "Exact references to include with the fork's first message." }),
    ),
    detach,
    sideThread: Type.Optional(
      Type.Boolean({
        description: "Human only: generate an internal name and present this normal fork as a Side-Thread.",
      }),
    ),
    ...model,
    budget: Type.Optional(budgetTarget),
    task: Type.Optional(
      Type.Integer({ minimum: 1, description: "Assign the initial task owner; independent of membership." }),
    ),
    deadline: Type.Optional(deadline),
    model: Type.Optional(
      Type.String({ description: "provider/id, or a unique ending of it; default: from's model and effort." }),
    ),
    cwd: Type.Optional(Type.String({ description: "Working directory; default from's." })),
    namespace: Type.Optional(
      Type.Boolean({
        description:
          "Use the explicit task’s workspace as cwd; cannot be combined with cwd. Shared filesystem, not a sandbox.",
      }),
    ),
  }),
  send: Type.Object({
    message: Type.String(),
    attachments,
    refs: Type.Optional(
      Type.Array(Type.String(), { description: "Exact references to hand off alongside the unchanged message body." }),
    ),
    to: Type.Optional(Type.Array(Type.String())),
    task: Type.Optional(Type.Integer()),
    broadcast: Type.Optional(Type.Boolean()),
    quiet: Type.Optional(Type.Boolean({ description: "Explicit compatibility override: true queues, false wakes." })),
    wake: Type.Optional(
      Type.Boolean({
        description:
          "Wake the recipient for an actionable handoff; ordinary peer messages default to passive delivery.",
      }),
    ),
    request: Type.Optional(Type.String()),
    answers: Type.Optional(Type.Integer()),
    id: Type.Optional(Type.String()),
  }),
  observe: Type.Object({
    body: Type.String({ minLength: 1 }),
    subject: Type.Optional(Type.String()),
    refs: Type.Optional(Type.Array(Type.String())),
  }),
  link: Type.Object({
    from: Type.String(),
    relation: Type.String(),
    to: Type.String(),
    note: Type.Optional(Type.String()),
  }),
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
  task_rename: Type.Object({ task: Type.Integer(), title: Type.String() }),
  task_status: Type.Object({
    task: Type.Integer(),
    status: Type.Enum(["draft", "ready", "blocked", "closed"]),
    reason: Type.Optional(Type.String({ description: "Required nonblank blocker reason when setting blocked." })),
    refs: Type.Optional(
      Type.Array(Type.String(), { description: "Optional references supporting the blocker; blocked only." }),
    ),
    outcome: Type.Optional(Type.String()),
    completion: Type.Optional(explicitTaskOutcome),
    result: Type.Optional(Type.Unknown()),
  }),
};
