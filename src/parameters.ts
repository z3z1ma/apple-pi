// The parameters of the operations a view can propose, one schema each: the host's operations take them and the view
// checker reads them, in the page as well as on the command line, so this module imports nothing of the host.
import { Type } from "typebox";

export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

const model = {
  model: Type.Optional(
    Type.String({ description: "provider/id, or a unique ending of it; default: the host's model." }),
  ),
  effort: Type.Optional(
    Type.Enum([...EFFORTS], { description: "Thinking effort; the nearest level the model supports is used." }),
  ),
};

export const budgetTarget = Type.Object(
  { usd: Type.Optional(Type.Number({ minimum: 0 })), responses: Type.Optional(Type.Integer({ minimum: 0 })) },
  {
    description:
      "Optional advisory subtree targets from creation; not reserved or enforced. Descendants share all enclosing targets.",
  },
);

const deadline = Type.String({ description: "Advisory absolute ISO 8601 deadline with timezone; not enforced." });
const spawn = Type.Object({
  name: Type.Optional(Type.String()),
  message: Type.String(),
  ...model,
  budget: Type.Optional(budgetTarget),
  deadline: Type.Optional(deadline),
  cwd: Type.Optional(Type.String({ description: "Working directory; default yours." })),
});
export const parameters = {
  spawn,
  start: spawn, // compatibility for existing views and scripts
  fork: Type.Object({
    name: Type.String(),
    from: Type.String(),
    entry: Type.String(),
    message: Type.String(),
    ...model,
    budget: Type.Optional(budgetTarget),
    deadline: Type.Optional(deadline),
    model: Type.Optional(
      Type.String({ description: "provider/id, or a unique ending of it; default: from's model and effort." }),
    ),
    cwd: Type.Optional(Type.String({ description: "Working directory; default from's." })),
  }),
  send: Type.Object({
    message: Type.String(),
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
  create_task: Type.Object({
    title: Type.String(),
    body: Type.Optional(Type.String()),
    path: Type.Optional(Type.String()),
    parent: Type.Optional(Type.Integer()),
    deadline: Type.Optional(deadline),
  }),
  set_task_title: Type.Object({ task: Type.Integer(), title: Type.String() }),
  set_task_status: Type.Object({
    task: Type.Integer(),
    status: Type.Enum(["draft", "ready", "closed"]),
    outcome: Type.Optional(Type.String()),
  }),
};
