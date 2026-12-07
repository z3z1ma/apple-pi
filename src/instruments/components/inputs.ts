import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const option = z.strictObject({ id: z.string().min(1), label: z.string(), preview: z.string().min(1).optional() });

export const inputs = {
  Choice: {
    props: z.strictObject({ question: z.string(), options: z.array(option).min(1), selected: z.string().nullable() }),
    events: ["select"],
    description:
      "Pick one option, recorded by choose. The host draws it below the view as its own control: the question, the note the choose binding reads (from the TextInput bound to it), and one tile per option with its preview file (as Preview shows it). Options are written literally; IDs are unique in the view. Bind selected with $bindState; select fires after it changes.",
    example: {
      type: "Choice",
      props: { question: "Which layout?", options: [{ id: "A", label: "Layout A", preview: "a.html" }, { id: "B", label: "Layout B" }], selected: { $bindState: "/choice" } },
      on: { select: { action: "choose", params: { option: { $state: "/choice" }, note: { $state: "/note" } } } },
    },
  },
  TextInput: {
    props: z.strictObject({ label: z.string(), value: z.string() }),
    description: "Free text. Bind value with $bindState.",
    example: { type: "TextInput", props: { label: "Note", value: { $bindState: "/note" } } },
  },
  Button: {
    props: z.strictObject({ label: z.string() }),
    events: ["press"],
    description: "Runs draft, open or a state action on press. The host prints what it does; it records nothing and authorizes nothing.",
    example: { type: "Button", props: { label: "Ask Sol" }, on: { press: { action: "draft", params: { text: "Sol, what is left on 204?" } } } },
  },
} satisfies Record<string, ComponentDef>;
