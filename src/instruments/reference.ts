import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { actions, components, type ComponentDef } from "./catalog.ts";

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

// What an agent reads to write a view, generated from the registry so it cannot drift from what the host accepts.
export const viewReference = () => `# Views

A view is a file in <task directory>/instruments/: a .json view drawn from the components below, or an .html page. The human sees it on the task inside a boundary labelled agent-made with its file and revision; rewriting the file makes a new revision. Check a JSON view before a human sees it: node ${join(import.meta.dirname, "check.ts")} <file> prints the errors the host would show and exits non-zero.

A path a view names (a file source, Code, Diff, Preview and the like) is relative to the task directory, or absolute inside the working directory or a task directory; the host refuses any other. Create the task without path so its directory is in the host's state directory, keep views and their data there, and point at project files by absolute path.

## JSON view

{ "root": key, "state"?: {...}, "data"?: { name: source }, "elements": { key: { "type", "props", "children"?: [keys], "visible"?, "repeat"?, "on"?: { event: { "action", "params"? } } } } }
Any other key is an error.

Data sources load into state at /data/<name>, and stay live with no agent involved; the view shows once all have loaded, and a failing source prints its error in the view.
- {"sql": "SELECT ..."}: rows of workspace_sql, the read-only read you have, as [{column: value}]; read again at every host change.
- {"file": "path"}: a file, parsed if it ends in .json, else its text; read again at every host change. A change under instruments/ is itself a host change, so keep files a script rewrites there, in a subfolder such as instruments/data/ (a .json or .html directly in instruments/ is a view).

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
A human's choice wakes no one: each participant gets it at its next inference as a task message from the human that begins "Chose", and workspace_sql reads it in messages. A message the human writes wakes the agents it reaches.

## Components

Name props [events] [+children], what it is, an example element.

${Object.entries(components as Record<string, ComponentDef>)
  .map(component)
  .join("\n\n")}

## Example: a decision

${example("example.json")}

## Example: live from the workspace

${example("live.json")}

## HTML page

An .html file is a live page in an isolated frame with no network or storage. Plain elements (headings, tables, buttons, inputs, code, links) already look like the interface in light and dark; its tokens are CSS variables: --bg --bg-2 --bg-3 --fg --fg-2 --fg-3 --line --line-2 --ink --ok --fail --f-sans --f-mono --sans-s --sans --sans-l --mono-s --mono --mono-l --display --s1..--s6. Use them so the page follows the theme. The page has applePi:
- applePi.sql(query): a promise of rows [{column: value}] from workspace_sql; it rejects with the host's error.
- applePi.onChange(fn): fn runs at every host change; read again then, never poll.
- applePi.draft(text): while the human is using the page, offers text to their composer with this page's revision. Only the human sends it.
`;
