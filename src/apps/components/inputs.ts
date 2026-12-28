import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const option = z.strictObject({ id: z.string().min(1), label: z.string(), preview: z.string().min(1).optional() });
const item = z.object({ id: z.string().min(1), label: z.string(), detail: z.string().nullish() });
const required = z.boolean().optional();

type TreeNode = {
  id: string;
  label: string;
  detail?: string | null | undefined;
  marker?: string | undefined;
  children?: TreeNode[] | undefined;
};
const treeNode: z.ZodType<TreeNode> = z.strictObject({
  id: z.string().min(1),
  label: z.string(),
  detail: z.string().nullish(),
  marker: z.string().optional(),
  get children(): z.ZodOptional<z.ZodArray<z.ZodType<TreeNode>>> {
    return z.array(treeNode).optional();
  },
});

const treeItems = z.array(treeNode).superRefine((items, ctx) => {
  const seen = new Set<string>();
  const visit = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (seen.has(node.id)) ctx.addIssue({ code: "custom", message: `Tree item "${node.id}" appears more than once` });
      seen.add(node.id);
      if (node.children) visit(node.children);
    }
  };
  visit(items);
});

export const inputs = {
  Choice: {
    props: z.strictObject({
      question: z.string(),
      options: z.array(option).min(1),
      items: z.array(item).optional(),
      selected: z.string().nullable().optional(),
    }),
    events: ["select"],
    description:
      'Pick one option, recorded by choose. The host draws it below the view as its own control: the question, the note the choose binding reads (from a TextInput bound to it), and a tile per option with its preview file. Options are written literally; ids are unique in the view. Bind selected with $bindState; select fires after it changes. With items, an approval queue: a row per item with the options, one choice recorded per item; items is a list in the view or {"$state": "/data/<source>"}, read as the view starts: {"type": "Choice", "props": {"question": "Merge each change?", "options": [{"id": "merge", "label": "Merge"}, {"id": "hold", "label": "Hold"}], "items": {"$state": "/data/changes"}}, "on": {"select": {"action": "choose"}}}.',
    example: {
      type: "Choice",
      props: {
        question: "Which layout?",
        options: [
          { id: "A", label: "Layout A", preview: "a.html" },
          { id: "B", label: "Layout B" },
        ],
        selected: { $bindState: "/choice" },
      },
      on: { select: { action: "choose", params: { option: { $state: "/choice" }, note: { $state: "/note" } } } },
    },
  },
  Form: {
    props: z.strictObject({
      title: z.string(),
      submit: z.string(),
      steps: z.array(z.string().min(1)).min(2).optional(),
    }),
    children: true,
    events: ["submit"],
    description:
      'Groups the inputs below it under its title. submit (label it with what it does, such as "Put in my message") checks every input in place and, when all pass, puts one message in the composer: title, then each label with its value (a FilePick by its file name, with its exact reference), or with submit bound runs its action, which reads the values from the state the inputs bind. The human sends it; a Form never sends or records. Inputs need distinct labels. A wizard: with steps, the nth child (a Stack of inputs) is the nth step; Next checks that step only, Back keeps every value, the last step submits: {"type": "Form", "props": {"title": "Brief", "submit": "Put in my message", "steps": ["Goal", "Limits"]}, "children": ["goal", "limits"]}',
    example: {
      type: "Form",
      props: { title: "Brief for the board redesign", submit: "Put in my message" },
      children: ["goal", "priorities"],
    },
  },
  TextInput: {
    props: z.strictObject({
      label: z.string(),
      value: z.string().optional(),
      placeholder: z.string().optional(),
      multiline: z.boolean().optional(),
      required,
      pattern: z.strictObject({ regex: z.string().min(1), message: z.string() }).optional(),
    }),
    description:
      "Text, one line or multiline. Bind value with $bindState. pattern is a regex the whole value must match; its message is printed when it does not.",
    example: { type: "TextInput", props: { label: "Note", value: { $bindState: "/note" }, required: true } },
  },
  NumberInput: {
    props: z.strictObject({
      label: z.string(),
      value: z.number().nullable().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().positive().optional(),
      unit: z.string().optional(),
      required,
    }),
    description: "A number, checked against min and max, with its unit printed after it. Bind value with $bindState.",
    example: {
      type: "NumberInput",
      props: { label: "Budget", value: { $bindState: "/budget" }, min: 0, unit: "hours" },
    },
  },
  Select: {
    props: z.strictObject({ label: z.string(), options: z.array(item).min(1), value: z.string().optional(), required }),
    description: "One of a few options, in the platform's menu. Bind value (an option id) with $bindState.",
    example: {
      type: "Select",
      props: {
        label: "Audience",
        options: [
          { id: "eng", label: "Engineers" },
          { id: "ops", label: "Operators" },
        ],
        value: { $bindState: "/audience" },
      },
    },
  },
  Combobox: {
    props: z.strictObject({
      label: z.string(),
      options: z.array(item),
      value: z.string().optional(),
      placeholder: z.string().optional(),
      required,
    }),
    description:
      'One of many options, found by typing; options may come from state or a data source ({"$state": "/data/rows"} with id and label columns). Bind value (an option id) with $bindState.',
    example: {
      type: "Combobox",
      props: {
        label: "Owner",
        options: [
          { id: "mira", label: "Mira" },
          { id: "sol", label: "Sol" },
        ],
        value: { $bindState: "/owner" },
      },
    },
  },
  SelectList: {
    props: z.strictObject({ label: z.string(), items: z.array(item), selected: z.string().optional(), required }),
    description:
      "A list the human selects one row of; each row a label and an optional detail. The list of a master-detail Split. Bind selected (an item id) with $bindState.",
    example: {
      type: "SelectList",
      props: {
        label: "Fixtures",
        items: [
          { id: "117", label: "Fixture 117", detail: "fails" },
          { id: "204", label: "Fixture 204" },
        ],
        selected: { $bindState: "/selected" },
      },
    },
  },
  TreeList: {
    props: z.strictObject({
      label: z.string(),
      items: treeItems,
      selected: z.string().nullish(),
      expanded: z.array(z.string()).optional(),
    }),
    description:
      "A hierarchical navigation list, with collapsible parents and selectable rows. Each item has a unique id, label, optional detail, marker (short text), and optional children (the same shape). Bind selected (an item id) and expanded (parent ids) with $bindState to keep them in view state. Omit expanded to start with all parents open, or use [] to start folded. Arrow keys move focus and expand or fold; Enter or Space selects the focused row.",
    example: {
      type: "TreeList",
      props: {
        label: "Files",
        items: [{ id: "src", label: "src", children: [{ id: "main", label: "main.ts", marker: "M" }] }],
        selected: { $bindState: "/file" },
      },
    },
  },
  Segmented: {
    props: z.strictObject({ label: z.string(), options: z.array(item).min(2), value: z.string().optional() }),
    description:
      "One of a few options as one row of segments, for a toolbar or a filter; arrow keys move it. Bind value (an option id) with $bindState.",
    example: {
      type: "Segmented",
      props: {
        label: "Show",
        options: [
          { id: "open", label: "Open" },
          { id: "all", label: "All" },
        ],
        value: { $bindState: "/show" },
      },
    },
  },
  MultiSelect: {
    props: z.strictObject({
      label: z.string(),
      options: z.array(item),
      value: z.array(z.string()).optional(),
      placeholder: z.string().optional(),
      required,
    }),
    description:
      "Several of many options, found by typing and kept as chips; Backspace in the empty field removes the last. Bind value (a list of option ids) with $bindState.",
    example: {
      type: "MultiSelect",
      props: {
        label: "Reviewers",
        options: [
          { id: "mira", label: "Mira" },
          { id: "sol", label: "Sol" },
          { id: "kit", label: "Kit" },
        ],
        value: { $bindState: "/reviewers" },
      },
    },
  },
  DateRange: {
    props: z.strictObject({
      label: z.string(),
      value: z.strictObject({ from: z.string(), to: z.string() }).nullable().optional(),
      required,
    }),
    description:
      "A span of days, from and to as YYYY-MM-DD, to not before from. Bind value ({from, to}) with $bindState.",
    example: { type: "DateRange", props: { label: "Window", value: { $bindState: "/window" } } },
  },
  Checkbox: {
    props: z.strictObject({ label: z.string(), checked: z.boolean().optional(), required }),
    description: "Yes or no. required means it must be checked. Bind checked with $bindState.",
    example: { type: "Checkbox", props: { label: "Keep the current colours", checked: { $bindState: "/keep" } } },
  },
  RadioGroup: {
    props: z.strictObject({ label: z.string(), options: z.array(item).min(2), value: z.string().optional(), required }),
    description:
      "One of a few options shown at once, each with an optional detail. Bind value (an option id) with $bindState.",
    example: {
      type: "RadioGroup",
      props: {
        label: "Scope",
        options: [
          { id: "page", label: "This page" },
          { id: "app", label: "The whole app", detail: "slower" },
        ],
        value: { $bindState: "/scope" },
      },
    },
  },
  Scale: {
    props: z.strictObject({
      label: z.string(),
      points: z.array(z.string().min(1)).min(2),
      value: z.number().int().positive().nullable().optional(),
      required,
    }),
    description:
      'A rating on points from low to high, such as ["1", "2", "3", "4", "5"] or ["Unsure", "Fairly sure", "Certain"]. value is the point\'s position from 1. Bind value with $bindState.',
    example: {
      type: "Scale",
      props: { label: "Confidence", points: ["1", "2", "3", "4", "5"], value: { $bindState: "/confidence" } },
    },
  },
  Slider: {
    props: z.strictObject({
      label: z.string(),
      value: z.number().optional(),
      min: z.number(),
      max: z.number(),
      step: z.number().positive().optional(),
      unit: z.string().optional(),
    }),
    description: "A number on a continuous range, its value printed beside it. Bind value with $bindState.",
    example: {
      type: "Slider",
      props: { label: "Sidebar width", value: { $bindState: "/width" }, min: 200, max: 480, step: 8, unit: "px" },
    },
  },
  DateTime: {
    props: z.strictObject({
      label: z.string(),
      kind: z.enum(["date", "time", "datetime"]),
      value: z.string().optional(),
      required,
    }),
    description:
      "A date, a time or both, in the platform's picker; value is YYYY-MM-DD, HH:MM or YYYY-MM-DDTHH:MM. Bind value with $bindState.",
    example: { type: "DateTime", props: { label: "Due", kind: "date", value: { $bindState: "/due" } } },
  },
  TagInput: {
    props: z.strictObject({
      label: z.string(),
      value: z.array(z.string()).optional(),
      placeholder: z.string().optional(),
      required,
    }),
    description:
      "Free words as tokens: Enter or a comma adds one, Backspace in the empty field removes the last. Bind value (a list of strings) with $bindState.",
    example: { type: "TagInput", props: { label: "Keywords", value: { $bindState: "/tags" } } },
  },
  RankList: {
    props: z.strictObject({ label: z.string(), items: z.array(z.string()) }),
    description:
      "Items the human puts in order by dragging or with keys; first is most important. Bind items with $bindState to an array in state; the order is written back there.",
    example: { type: "RankList", props: { label: "Priorities", items: ["Speed", "Cost", "Polish"] } },
  },
  FilePick: {
    props: z.strictObject({
      label: z.string(),
      files: z.array(z.string().min(1)).min(1),
      value: z.string().optional(),
      required,
    }),
    description:
      "One of the given task files (paths relative to the task directory), with a preview of the one picked. A Form carries its exact reference, never its content. Bind value (the path) with $bindState.",
    example: {
      type: "FilePick",
      props: { label: "Reference layout", files: ["a.html", "b.html"], value: { $bindState: "/file" } },
    },
  },
  Button: {
    props: z.strictObject({ label: z.string() }),
    events: ["press"],
    description:
      'Runs draft, propose, open or a state action on press. Label it with what it does ("Draft a check-in"). It records and authorizes nothing.',
    example: {
      type: "Button",
      props: { label: "Ask Sol" },
      on: { press: { action: "draft", params: { text: "Sol, what is left on 204?" } } },
    },
  },
} satisfies Record<string, ComponentDef>;
