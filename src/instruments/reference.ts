import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { actions, families, type ComponentDef } from "./catalog.ts";

type Schema = { type?: string | string[]; anyOf?: Schema[]; oneOf?: Schema[]; const?: unknown; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema>; required?: string[] };

// A schema as a compact signature, such as { label: string, value: string | number | null }.
function signature(s: Schema): string {
  const union = s.anyOf ?? s.oneOf;
  if (union) return union.map(signature).join(" | ");
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (Array.isArray(s.type)) return s.type.join(" | ");
  if (s.type === "array") return (s.items!.anyOf || s.items!.oneOf || Array.isArray(s.items!.type) ? `(${signature(s.items!)})` : signature(s.items!)) + "[]";
  if (s.type === "object") {
    const fields = Object.entries(s.properties ?? {}).map(([key, value]) => `${key}${s.required?.includes(key) ? "" : "?"}: ${signature(value)}`);
    return fields.length ? `{ ${fields.join(", ")} }` : "{}";
  }
  return s.type ?? "any";
}

const shape = (schema: z.ZodType) => signature(z.toJSONSchema(schema, { unrepresentable: "any" }) as Schema);

const component = ([name, def]: [string, ComponentDef]) =>
  [`${name} ${shape(def.props)}${def.events ? ` on: ${def.events.join(", ")}` : ""}${def.children ? " +children" : ""}`, def.description, JSON.stringify(def.example)].join("\n");

const example = (name: string) => readFileSync(join(import.meta.dirname, name), "utf8").trim();
const examples: Record<string, string> = { inputs: "## Example: a decision\n\n" + example("example.json"), live: "## Example: live from the workspace\n\n" + example("live.json") };

const firstSentence = (text: string) => /^.*?[.](?=\s|$)/.exec(text)?.[0] ?? text;

// What an agent reads to write a view, generated from the registry so it cannot drift from what the host accepts: an
// index of how views work with one line per component, and per family a part with each component's props, description
// and example. Paths are relative to the state directory, which the index names the parts in.
export function viewReference(stateDir: string): Record<string, string> {
  const part = (family: string) => join(stateDir, "views", `${family}.md`);
  const parts = Object.entries(families as Record<string, Record<string, ComponentDef>>).map(([family, defs]) => [
    `views/${family}.md`,
    `# Views: ${family} components\n\nHow views work: ${join(stateDir, "views.md")}. Each component: name, props [events] [+children]; what it is; an example element.\n\n${Object.entries(defs).map(component).join("\n\n")}${examples[family] ? `\n\n${examples[family]}` : ""}\n`,
  ]);
  return { "views.md": index(stateDir, part), ...Object.fromEntries(parts) };
}

const index = (stateDir: string, part: (family: string) => string) => `# Views

A view is a file in <task directory>/instruments/ or <your stack's directory>/instruments/: a .json view drawn from the components below, or an .html page. A task's view is a page of the task; one in your own directory is a page of the workspace, owned by you, in the human's navigation. Rewriting the file makes a new revision. Check a JSON view before a human sees it: node ${join(import.meta.dirname, "check.ts")} <file> prints the errors the host would show and exits non-zero.

A path a view names (a file source, Code, Diff, Preview and the like) is relative to the directory that holds instruments/, or absolute inside the working directory, a task directory or an agent's directory; the host refuses any other. Create the task without path so its directory is in the host's state directory, keep views and their data there, and point at project files by absolute path.

## JSON view

{ "root": key, "to"?: [agent names], "state"?: {...}, "data"?: { name: source }, "elements": { key: { "type", "props", "children"?: [keys], "visible"?, "repeat"?, "on"?: { event: { "action", "params"? } } } } }
Any other key is an error. A draft from the view is addressed to the agents in "to"; without it, to those on the task, or to the owner of a view in its own directory.

Data sources load into state at /data/<name>, and stay live with no agent involved; the view shows once all have loaded, and a failing source prints its error, with its name, in the view.
- {"sql": "SELECT ... WHERE trajectory = ?", "params"?: [value or {"$state": "/pointer"}]}: rows of workspace_sql, the read-only read you have, as [{column: value}]; read again at every host change. SQLite binds params to the ? placeholders in order; they are never spliced into the text.
- {"file": "path" or {"$state": "/pointer"}}: a file, parsed if it ends in .json, else its text; read again at every host change. A change under instruments/ is itself a host change, so keep files a script rewrites there, in a subfolder such as instruments/data/ (a .json or .html directly in instruments/ is a view).
A source bound to state is read again when that state changes, one read at a time, the latest winning: a SelectList, TextInput or RadioGroup bound to the same pointer drills down, searches or filters.

Values in props and params:
- {"$state": "/pointer"} reads state; {"$bindState": "/pointer"} reads and writes it (inputs).
- {"$template": "text \${/pointer} \${field}"} builds a string; a bare name reads the repeat item first, then state. Only $template fills in \${…}; any other string is shown as written, so "Total: \${/data/sum/0/n}" must be {"$template": "Total: \${/data/sum/0/n}"}.
- {"$item": "field"} ("" for the whole item) and {"$index": true} read the repeat item; only below an element with repeat. In action params $item gives the item's state path, so pass values with $template.
A prop bound to /data or to the item is checked each time it renders; a wrong type prints an error in place of that component.
"repeat": {"statePath": "/data/rows", "key"?: "id"} draws the element's children once per item of the array.
"visible": {"$state": "/pointer"} (truthy), with one of "eq", "neq", "gt", "gte", "lt", "lte": value, and "not": true to invert; {"$item": "field", ...} in a repeat; an array or {"$and": [...]} for all, {"$or": [...]} for any; true or false.

Actions:
${Object.entries(actions)
  .map(([name, a]) => `- ${name} ${shape(a.params)}: ${a.description}`)
  .join("\n")}
Only choose records anything; nothing in a view sends.
A human's choice wakes no one: each participant gets it at its next inference as a task message from the human that begins "Chose"; on a view in your own directory, you get it as a message from the human. Read the choices back with workspace_sql: SELECT id, body, created_at FROM messages WHERE task_id = <task> AND kind = 'message' AND sender_id IS NULL AND body LIKE 'Chose %' AND body LIKE '%file:<view path>@%' ORDER BY id; the latest per option or item counts. A message the human writes, such as a review or a form you drafted for them, wakes the agents it reaches.

## Components

One line each; the full props, description and an example are in the part of its family.

${Object.entries(families as Record<string, Record<string, ComponentDef>>)
  .map(([family, defs]) => `### ${family}: ${part(family)}\n${Object.entries(defs).map(([name, def]) => `- ${name}: ${firstSentence(def.description)}`).join("\n")}`)
  .join("\n\n")}

## HTML page

An .html file is a live page in an isolated frame with no network or storage. Plain elements (headings, tables, buttons, inputs, code, links) already look like the interface in light and dark; its tokens are CSS variables: --bg --bg-2 --bg-3 --fg --fg-2 --fg-3 --line --line-2 --ink --ok --fail --f-sans --f-mono --sans-s --sans --sans-l --mono-s --mono --mono-l --display --s1..--s6. Use them so the page follows the theme. The page has applePi:
- applePi.sql(query, params?): a promise of rows [{column: value}] from workspace_sql, with params bound to its ? placeholders; it rejects with the host's error.
- applePi.onChange(fn): fn runs at every host change; read again then, never poll.
- applePi.draft(text, to?): while the human is using the page, offers text to their composer with this page's revision, addressed to the agent names in to if given. Only the human sends it.
An uncaught error is reported to the agents on the task, or to the owner of a view in its own directory, with its line and column in the file.
`;
