// The registry of components and actions an agent-made view can use.
//
// Adding a component:
// 1. Schema side, in the family file under components/ (or a new family file listed below): a strict zod props
//    schema, a one-line description for agents, a minimal valid example element, `children: true` if it takes
//    children, `events` if it emits any. This side never imports React; the host validates and documents from it.
// 2. Renderer side, in the same-named family file under src/ui/views/: a function of ViewProps<props>. The props
//    arrive checked against the schema; data-bound props are checked again on every render, and a mismatch or a
//    throw prints an error in its place without touching the rest of the view.
// 3. List the family once here and once in src/ui/views/registry.tsx. Styles go in src/ui/views/views.css, tokens only.
// What a renderer gets: useView() for the task directory, the theme, attach(ref) to put an exact reference in the
// human's message, draft(text) to offer the composer text, open(ref) to ask the host to show something, live for the
// workspace as the page holds it and the host's read-only reads (for components that draw host facts the agent only
// names); useViewFile(path) for a task file read live with its revision; and useCarried(view, event) for an event that
// carries a value to its action through /event. It reads nothing else.
// Trust: everything it draws stays inside the view's boundary. A pressed, picked, approved or sealed look is only for
// what the host recorded (the Choice tiles are host chrome for that reason). For actions, choose records a choice
// pressed in host chrome; draft and propose only put words and acts in the human's composer, where the host prints each
// act from its operation and params, never from a view's label, and only commit (including the human's direct-act
// grant) calls it. Run sources are separate: they execute under the owner's authority, not as proposed acts.
// Testing: the example must validate (test/instruments-validate.test.ts checks every one); the generated reference
// lists it in its family's part with no further work; put a browser test at the public seam in test/instruments.test.ts when it acts.
import { z } from "zod";
import { canonicalOperationName } from "../core/operation-names.ts";
import { parameters } from "../parameters.ts";
import { charts } from "./components/charts.ts";
import { data } from "./components/data.ts";
import { display } from "./components/display.ts";
import { drawing } from "./components/drawing.ts";
import { evidence } from "./components/evidence.ts";
import { inputs } from "./components/inputs.ts";
import { layout } from "./components/layout.ts";
import { live } from "./components/live.ts";
import { review } from "./components/review.ts";

export type ComponentDef = {
  props: z.ZodObject;
  description: string;
  example: Record<string, unknown>;
  children?: true;
  events?: string[];
};

export const families = { layout, data, display, charts, drawing, evidence, review, inputs, live };
type Family = (typeof families)[keyof typeof families];
type FamilyKey<F> = F extends unknown ? keyof F : never;
type FamilyComponent<F, K> = F extends Record<K & string, unknown> ? F[K & string] : never;
type Components = { [K in FamilyKey<Family>]: FamilyComponent<Family, K> };

// The family list is the sole enumeration of schema families. Reject duplicate names rather than silently
// overwriting a definition when two families grow a component with the same name.
const entries = Object.values(families).flatMap((family) => Object.entries(family));
if (new Set(entries.map(([name]) => name)).size !== entries.length)
  throw new Error("Duplicate instrument component name");
export const components = Object.fromEntries(entries) as Components;
export type ComponentName = keyof typeof components;
export const componentNames = Object.keys(components) as [ComponentName, ...ComponentName[]];
export const definition = (type: string): ComponentDef => (components as Record<string, ComponentDef>)[type]!;

const pointer = z.string().startsWith("/");
export const reference = z
  .string()
  .regex(/^((entry|file|task|agent):\S+|view:\S.*)$/, "a reference: entry:, file:, task:, agent: or view:");

// The operations a view can propose: every host operation except introspect and verify, which make no record to link
// to the view; task_join and task_leave, which only an agent can call; and stop, retire, budget and deadline, which are
// dedicated host controls. In particular a view's durable allows-acts grant must not permit budget adjustments.
// bash is a tool, not an operation.
export const proposable = Object.keys(parameters) as [keyof typeof parameters, ...(keyof typeof parameters)[]];
// Reserved host operations cannot be treated as extension-defined names by either proposal path.
export const nonProposable = new Set([
  "introspect",
  "workspace_sql",
  "verify",
  "task_join",
  "task_leave",
  "stop",
  "retire",
  "retry_directory",
  "team_directory",
  "team_send",
  "team_task",
  "team_spawn",
  "budget",
  "deadline",
  "select",
  "yield",
  "exit",
  "checkpoint",
  "stats",
  "runs",
  "task_results",
  "task_control",
  "attentiveness",
  "task_usage",
  "state",
  "lock",
]);
// The name of an operation an agent made: its file name without suffix.
export const madeName = /^[a-z0-9-]+$/;

type ActionDef = {
  params: z.ZodObject;
  description: string;
  verb: string;
  execution: "host" | "state";
  only?: { component: ComponentName; event: string };
};

export const actions = {
  choose: {
    execution: "host",
    verb: "records your choice",
    only: { component: "Choice", event: "select" },
    params: z.strictObject({ option: z.string().min(1).optional(), note: z.string().optional() }),
    description:
      "(Choice select only) records the option the human pressed in the host's control as a link human chose <option reference>, with a task message from the human: `Chose <label> (option <id>): file:<view path>@sha256:<hex>#option=<id>`, in a queue `Chose <label> for <item label> (option <id>, item <item id>): file:…#option=<id>&item=<item id, URI-encoded>`, then the note. An option param, if given, must name the pressed option. Participants get it at their next inference without being woken; it starts no work.",
  },
  draft: {
    execution: "host",
    verb: "drafts a message for you to send",
    params: z.strictObject({ text: z.string().min(1) }),
    description:
      "offers text to the human's composer on this task with a reference to this view's revision. Only the human sends it; it never replaces what they typed.",
  },
  propose: {
    execution: "host",
    verb: "proposes an act for you to commit",
    params: z.strictObject({
      operation: z.union([
        z.enum(proposable),
        z.string().refine((name) => {
          const canonical = canonicalOperationName(name);
          return Object.hasOwn(parameters, canonical) || (madeName.test(name) && !nonProposable.has(canonical));
        }, "a host operation a view proposes, or an operation an agent made: lower-case letters, digits and hyphens"),
      ]),
      params: z.record(z.string(), z.unknown()).optional(),
    }),
    description:
      "puts one call of a host operation, or of an operation an agent made, by the human in their composer, printed by the host from operation and params. On commit the host calls it as the human and links the record it made proposed-by this view's revision. A commit's acts run in order, not atomically: a refused one stays with the host's refusal. The checker checks built-in params against their schemas, as GET /api/ops lists them; a $template where a number goes is one ${…}. Custom params pass through as JSON and are validated by the operation itself; its registration is checked on commit.",
  },
  open: {
    execution: "host",
    verb: "opens",
    params: z.strictObject({ ref: reference }),
    description:
      "asks the host to show entry:<agent>/<id>[#stdout:L2-L3], file:<path>[@sha256:<hex>][#L1-L5] (relative to the task directory or absolute), task:<id>, agent:<name> or view:<name>, a view of yours, of the task or of the workspace.",
  },
  setState: {
    execution: "state",
    verb: "changes this view",
    params: z.strictObject({ statePath: pointer, value: z.unknown() }),
    description: "sets view state.",
  },
  pushState: {
    execution: "state",
    verb: "changes this view",
    params: z.strictObject({ statePath: pointer, value: z.unknown(), clearStatePath: pointer.optional() }),
    description: "appends to an array in view state.",
  },
  removeState: {
    execution: "state",
    verb: "changes this view",
    params: z.strictObject({ statePath: pointer, index: z.number().int() }),
    description: "removes an item from an array in view state.",
  },
} satisfies Record<string, ActionDef>;
export type ActionName = keyof typeof actions;
export type HostActionName = {
  [K in ActionName]: (typeof actions)[K]["execution"] extends "host" ? K : never;
}[ActionName];
export const hostActionNames = (Object.keys(actions) as ActionName[]).filter(
  (name): name is HostActionName => actions[name].execution === "host",
);
export const actionDefinition = (name: ActionName): ActionDef => actions[name];
