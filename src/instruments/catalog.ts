// The components and actions a task instrument can use. An instrument is a JSON file in a task
// directory's instruments/ folder: { "root": key, "state"?: {...}, "elements": { key: { "type",
// "props", "children": [keys], "on"?: { event: { "action", "params"? } } } } }. A prop or param can be
// {"$state": "/pointer"} (read state) or {"$bindState": "/pointer"} (read and write state); nothing
// else is evaluated. See example.json next to this file. The host validates strictly and shows any
// file that fails, with its errors, instead of rendering it.
// Beside the view, the host lists each message and link citing file:<absolute path>@sha256:<hex of the file's
// bytes>[#option=<id>] under the revision it cites; a human's choice is such a message. Rewriting the file
// makes a new revision; records citing the old one stay with it.
import { z } from "zod";
import { schema } from "@json-render/react/schema";

const option = z.strictObject({ id: z.string().min(1), label: z.string() });
const cell = z.union([z.string(), z.number()]);

const target = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("entry"), id: z.string().min(1) }),
  z.strictObject({ kind: z.literal("file"), path: z.string().min(1), revision: z.string().optional() }),
]);

export const catalog = schema.createCatalog({
  components: {
    Stack: { props: z.strictObject({}), slots: ["default"], description: "Children one below another." },
    Columns: { props: z.strictObject({ title: z.string().optional() }), slots: ["default"], description: "Children side by side, for comparison." },
    Text: { props: z.strictObject({ text: z.string() }), slots: [], description: "A paragraph." },
    Preview: {
      props: z.strictObject({ path: z.string().min(1) }),
      slots: [],
      description:
        "The content of a file in the task directory (path relative to it): an image as an image, an HTML file as a live page in an isolated frame that runs its scripts and cannot load other files or reach the network, any other file as text.",
    },
    Table: { props: z.strictObject({ columns: z.array(z.string()), rows: z.array(z.array(cell)) }), slots: [], description: "Rows of values." },
    Choice: {
      props: z.strictObject({ question: z.string(), options: z.array(option).min(1), selected: z.string().nullable() }),
      slots: [],
      events: ["select"],
      description: "Pick one option. Bind selected with $bindState; emits select after the bound value changes. Option IDs are unique within an instrument.",
    },
    TextInput: { props: z.strictObject({ label: z.string(), value: z.string() }), slots: [], description: "Free text. Bind value with $bindState." },
    Ref: {
      props: z.strictObject({ label: z.string(), target }),
      slots: [],
      description: "A chip that opens exact evidence in the host view: an entry as <trajectory>/<entry id>, or a file (path relative to the task directory) with an optional sha256:<hex> revision.",
    },
  },
  actions: {
    choose: {
      params: z.strictObject({ option: z.string().min(1), note: z.string().optional() }),
      description:
        "Record the human's choice of an option as a task message from the human, with the body `Chose <label> (option <id>): file:<absolute path>@sha256:<hex>#option=<id>`, then a blank line and the note when one is given. Each current task participant gets it at its next inference boundary without being woken. It starts no work.",
    },
  },
});
