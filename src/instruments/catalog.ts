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
// what the host recorded (the Choice tiles are host chrome for that reason). A view never acts: choose records a choice
// pressed in host chrome; draft and propose only put words and acts in the human's composer, where the host prints each
// act from its operation and params, never from a view's label, and nothing is done until the human commits.
// Testing: the example must validate (test/instruments-validate.test.ts checks every one); the generated reference
// lists it in its family's part with no further work; put a browser test at the public seam in test/instruments.test.ts when it acts.
import { z } from "zod";
import { data } from "./components/data.ts";
import { display } from "./components/display.ts";
import { evidence } from "./components/evidence.ts";
import { inputs } from "./components/inputs.ts";
import { layout } from "./components/layout.ts";
import { live } from "./components/live.ts";
import { review } from "./components/review.ts";

export type ComponentDef = { props: z.ZodObject; description: string; example: Record<string, unknown>; children?: true; events?: string[] };

export const families = { layout, data, display, evidence, review, inputs, live };
export const components = { ...layout, ...data, ...display, ...evidence, ...review, ...inputs, ...live };
export type ComponentName = keyof typeof components;
export const componentNames = Object.keys(components) as [ComponentName, ...ComponentName[]];
export const definition = (type: string): ComponentDef => (components as Record<string, ComponentDef>)[type];

const pointer = z.string().startsWith("/");
export const reference = z.string().regex(/^(entry|file|task|agent|view):\S+$/, "a reference: entry:, file:, task:, agent: or view:");

// The operations a view can propose: every one the human can call, except bash and the reads and task membership that
// only an agent has.
export const proposable = ["send", "link", "create_task", "set_task_status", "start", "fork", "verify"] as const;

export const actions = {
  choose: {
    params: z.strictObject({ option: z.string().min(1).optional(), note: z.string().optional() }),
    description:
      "(Choice select only) records the option the human pressed in the host's control as a link human chose <option reference>, with a task message from the human: `Chose <label> (option <id>): file:<view path>@sha256:<hex>#option=<id>`, in a queue `Chose <label> for <item label> (option <id>, item <item id>): file:…#option=<id>&item=<item id, URI-encoded>`, then the note. An option param, if given, must name the pressed option. Participants get it at their next inference without being woken; it starts no work.",
  },
  draft: {
    params: z.strictObject({ text: z.string().min(1) }),
    description: "offers text to the human's composer on this task with a reference to this view's revision. Only the human sends it; it never replaces what they typed.",
  },
  propose: {
    params: z.strictObject({ operation: z.enum(proposable), params: z.record(z.string(), z.unknown()).optional() }),
    description:
      "puts one call of a host operation by the human in their composer, printed by the host from operation and params. On commit the host calls it as the human and links the record it made proposed-by this view's revision. A commit's acts run in order, not atomically: a refused one stays with the host's refusal.",
  },
  open: {
    params: z.strictObject({ ref: reference }),
    description: "asks the host to show entry:<agent>/<id>[#stdout:L2-L3], file:<path>[@sha256:<hex>][#L1-L5] (relative to the task directory or absolute), task:<id>, agent:<name> or view:<file in instruments/>.",
  },
  setState: { params: z.strictObject({ statePath: pointer, value: z.unknown() }), description: "sets view state." },
  pushState: { params: z.strictObject({ statePath: pointer, value: z.unknown(), clearStatePath: pointer.optional() }), description: "appends to an array in view state." },
  removeState: { params: z.strictObject({ statePath: pointer, index: z.number().int() }), description: "removes an item from an array in view state." },
};
export type ActionName = keyof typeof actions;
