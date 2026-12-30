import { navigationIcons } from "../core/desktop-preferences.ts";
import { endpointList } from "../core/api.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { resourceFile, runtimeCommand } from "../layout.ts";
import { actions, families, proposable, type ComponentDef } from "./catalog.ts";

type Schema = {
  type?: string | string[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  const?: unknown;
  enum?: unknown[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
};

// A schema as a compact signature, such as { label: string, value: string | number | null }.
function arraySignature(items: Schema): string {
  const element = signature(items);
  return (items.anyOf || items.oneOf || Array.isArray(items.type) ? `(${element})` : element) + "[]";
}

function signature(s: Schema): string {
  const union = s.anyOf ?? s.oneOf;
  if (union) return union.map(signature).join(" | ");
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (Array.isArray(s.type)) return s.type.join(" | ");
  if (s.type === "array") return arraySignature(s.items ?? {});
  if (s.type === "object") return objectSignature(s);
  return s.type ?? "any";
}

function objectSignature(s: Schema): string {
  const fields = Object.entries(s.properties ?? {}).map(
    ([key, value]) => `${key}${s.required?.includes(key) ? "" : "?"}: ${signature(value)}`,
  );
  return fields.length ? `{ ${fields.join(", ")} }` : "{}";
}

const shape = (schema: z.ZodType) => signature(z.toJSONSchema(schema, { unrepresentable: "any" }) as Schema);

const component = ([name, def]: [string, ComponentDef]) =>
  [
    `${name} ${shape(def.props)}${def.events ? ` on: ${def.events.join(", ")}` : ""}${def.children ? " +children" : ""}`,
    def.description,
    JSON.stringify(def.example),
  ].join("\n");

const example = (name: string) => readFileSync(resourceFile(`apps/${name}`), "utf8").trim();
const examples: Record<string, string> = {
  inputs: "## Example: a decision\n\n" + example("example.json"),
  live: "## Example: live from the workspace\n\n" + example("live.json"),
};

const firstSentence = (text: string) => /^.*?[.](?=\s|$)/.exec(text)?.[0] ?? text;

// What an agent reads to write a view, generated from the registry so it cannot drift from what the host accepts: an
// index of how views work with one line per component, and per family a part with each component's props, description
// and example. Paths are relative to the state directory, which the index names the parts in.
export function viewReference(stateDir: string): Record<string, string> {
  const part = (family: string) => join(stateDir, "reference", "views", `${family}.md`);
  const parts = Object.entries(families as Record<string, Record<string, ComponentDef>>).map(([family, defs]) => [
    `reference/views/${family}.md`,
    `# ${family} components\n\nApps and inline views: ${join(stateDir, "reference", "views.md")}. Each component: name, props [events] [+children]; what it is; an example element.\n\n${Object.entries(defs).map(component).join("\n\n")}${examples[family] ? `\n\n${examples[family]}` : ""}\n`,
  ]);
  return {
    "reference/views.md": index(stateDir, part),
    ...Object.fromEntries(parts),
    "reference/views/html.md": html(stateDir),
    "reference/views/api.md":
      [
        "# Workspace reads",
        "In an HTML app call await applePi.api.NAME(params, {signal}). Omit params when there are no required fields. JSON reads return data or throw with status and body. Bytes and streams return a Response; check ok, consume it or cancel the reader. For tools, controls and other page methods see html.md. For return fields see ApiResults in apple-pi.d.ts.",
        ...endpointList.map(
          ({ name, parameters, method, path, description, result }) =>
            `## ${name} ${signature(parameters as Schema)}\n\n${method} ${path} · ${result}\n\n${description}`,
        ),
      ].join("\n\n") + "\n",
  };
}

const index = (stateDir: string, part: (family: string) => string) => `# Apps and inline views

For substantial replies, use inline views by default. Put each in its own fenced view block among the words it illustrates. One reply can have several views. No file is needed. See “In a reply or message” below.

For diagrams the human can edit with you, use Canvas instead: apple-pi controls canvas. JSON format and PNG preview: ${join(stateDir, "reference", "canvas.md")}.

## When to build an app

Build an app when someone needs a tool beyond the reply. Design it as if it were part of Apple Pi itself. A standalone tool such as a data diff is fine. Consider what access to the host and its agents makes possible: a review queue can read workspace records, open the evidence for a row and draft a request for the responsible agent to investigate.

- Use JSON to compose native components, bind them to live data and connect events to actions.
- Use HTML for custom layouts or behavior. Read the workspace with applePi.api, call applePi.tools and applePi.controls directly, or use applePi.fetch for raw HTTP. Mix the two: draw a custom timeline, then call applePi.render to show native components for the selected event. See ${part("html")}.

Put a .json or .html file directly in one of these locations:
- <open task directory>/apps/ for an app on the task. Closing the task hides its apps. Retiring the task creator leaves them in place but disables their commands and direct API calls.
- <your stack's directory>/apps/ for an app you own in the workspace's Apps list.
- ${join(stateDir, "shared", "apps")} for a shared app that outlives you.

Changing the file contents makes a new revision. HTML apps can publish a sidebar, store state and a badge, and declare an optional event-driven worker. See ${part("html")} before building a separate service.

Check a JSON app before a human sees it: ${runtimeCommand("apps/check")} <file> checks the spec and exits non-zero on errors. With host URL and token it also checks written-out view: open targets. It does not run data commands or prove rendering will succeed; for .html it checks worker declarations, not JavaScript behavior.

For an Improve request, work on the supplied copy. Keep relative paths meaningful in the original home, but do not change the live file or its dependencies. Only put the final proposal in the requested location. The person can compare and apply or discard it there; History restores source, not data or past actions.

Before publishing JSON or HTML, optionally capture the draft offline: ${runtimeCommand("apps/preview")} <file> <new-directory> [--width 390] [--theme dark] [--fixture samples.json]. Needs Google Chrome. Use a fresh output directory; captures may contain private content. Inspect PNGs and report.json for narrow and wide layouts, text, horizontal overflow and script errors. HTML scripts run sandboxed; no workspace connection or source commands. Supply fixture values by JSON source name or HTML file path, e.g. {"data":{"result":"example"},"files":{"notes.txt":"sample"}}. Stub a JSON read by method name for all arguments: {"api":{"decisionHistory":{"rows":[],"total":0,"tasks":[]}}}. Unsupported reads such as SQL fail offline. Test live behavior separately.

A path an app names (a file source, Code, Diff, Preview and the like) is relative to the directory that holds apps/, or absolute inside the working directory, a task directory, an agent's directory or the shared home (after resolving real paths); the host refuses any other. Create the task without path so its directory is in the host's state directory, keep apps and their data there, and point at project files by absolute path.

## JSON app

{ "root": key, "to"?: [agent names], "state"?: {...}, "data"?: { name: source }, "elements": { key: { "type", "props", "children"?: [keys], "visible"?, "repeat"?, "on"?: { event: { "action", "params"? } } } } }
Any other key is an error. A draft action can specify its own to and refs. Otherwise a draft from the app is addressed to the agents in "to"; without it, to those on the task (falling back to its creator if nobody joined), or to the owner of an app in its own directory.

Data sources load into state at /data/<name>, read by the host while a page shows the app, each again only on its own trigger; pages showing the app in the same state share each read. The app shows once each source has a value; a failing source prints its error in the app, one whose owner is stopped says so.
- {"sql": query, "params"?: [value or {"$state": "/pointer"}], "from"?: [source names]}: rows [{column: value}] of introspect (read-only), params bound to its ? in order; read again at each host change. from makes each named source a table of its name in the query, ahead of a workspace table: a row per array item (an object is one row), a column per object key, nested values as JSON text for -> and ->>, any other item or text in the column value; read again when one of them changes. A cycle or an unknown name is an error.
- {"file": path, "as"?: format}: a file, parsed as as says, else as json for .json, else text; read again when a file in its folder changes. A .json or .html directly in apps/ is an app, so data goes in a subfolder such as apps/data/.
- {"files": glob, "as"?: format}: a row per file the glob (*, ?, **, {a,b}) matches, by path: {path, name (no suffix), revision, modified, ref, value}, for markdown meta, body and sections in place of value; read again when a file under the glob's folder changes, which reads that file only.
- {"run": command, "args"?: [value or {"$state": "/pointer"}], "every"?: seconds, "as"?: format}: the command's stdout, parsed as as says, else as JSON if it parses, else text; run on opening, when an arg changes and every "every" seconds if supplied, one at a time. A non-zero exit is the error, with the end of stderr.
- {"run": command, "args"?, "stream": true, "as"?: "lines" or "jsonl", "last"?: n}: the lines printed so far (the last n), strings or jsonl values, as each arrives; the command runs while a page shows the app and restarts when an arg changes. Exit, even non-zero, leaves the lines already printed; inspect the command row for exit state. Launch failures, cancellation while still wanted, and stopped owners can instead show errors or stopped state.
SQL params and run args accept strings, numbers, null, or state bindings only (not literal booleans or objects). every must be positive; last is a positive integer for streams only. A stream cannot have every, e.g. {"run": "date", "stream": true, "every": 1} is invalid.
A command runs as the app's owner (the agent whose folder holds the app, or that created its task; the workspace for a task the human created and for ${join(stateDir, "shared", "apps")}, which outlives you, and whose choices and errors reach no agent) like its own bash, in the directory that holds apps/, args as $1, $2… (never part of the command text). These are ordinary OS commands, not read-only sandboxed operations: they can have side effects and execute automatically when shown without composer approval or an Act as me grant. Review the author and commands before showing an app; keep run commands read-only by convention. Their own execution does not trigger a host-change read and holds no Bash budget. Stopping the owner ends its runs and refuses new ones. The commands table keeps one row per app and source, call_id 'view:<app path>#<name>', with the latest run and its args.
A path or glob is a string or {"$state": "/pointer"}. Formats: text; lines (an array of lines); json; jsonl (a value per non-blank line); csv (rows keyed by the header line); markdown ({meta, body, sections: [{level, heading, line, end, text}]}, line and end 1-based source lines; a section ends before the next heading of its level or above). meta is the front matter between "---" lines: "key: value", "key: [a, b]", or "key:" over "  - item" lines; numbers, true and false are typed, quotes keep a string; any other line is an error.
A source bound to state is read again when that state changes, the latest winning: a SelectList, TextInput or RadioGroup bound to the same pointer drills down, searches or filters.
A prop naming a field of a row (a Table column's field and key, a Chart's x, y and series) takes a name or a path such as /meta/status.

Values in props and params:
- {"$state": "/pointer"} reads state; {"$bindState": "/pointer"} reads and writes it (inputs).
- {"$template": "text \${/pointer} \${field}"} builds a string; a bare name reads the repeat item first, then state. Only $template fills in \${…}; any other string is shown as written, such as "Total: \${/data/sum/0/n}".
- {"$item": "field"} ("" for the whole item) and {"$index": true} read the repeat item; only below an element with repeat. In action params $item gives the item's state path, so pass values with $template.
A prop bound to /data or to the item is checked each time it renders; a wrong type prints an error in place of that component.
"repeat": {"statePath": "/data/rows", "key"?: "id"} draws the element's children once per item of the array.
"visible": {"$state": "/pointer"} (truthy), with one of "eq", "neq", "gt", "gte", "lt", "lte": value, and "not": true to invert; {"$item": "field", ...} in a repeat; an array or {"$and": [...]} for all, {"$or": [...]} for any; true or false.

Actions:
${Object.entries(actions)
  .map(([name, a]) => `- ${name} ${shape(a.params)}: ${a.description}`)
  .join("\n")}
Only the human sends drafts. Proposed acts are committed by the human (or under the revision grant below); this approval boundary does not apply to owner-authorized run sources. Choices record the human's selection directly.
Only these tools can be proposed: ${proposable.join(", ")}. Use ordinary send (no requests, answers or decision advice), local spawn, or fork with name and entry. For task, supply id and action: rename with title, draft, ready, block with reason and optional refs, or close with completion (success, failure or cancelled) and optional result, refs and expected. For record, supply body with optional subject, refs and expected, or from, relation and to with optional note. Use expected for an array of state or decision revision pins; a conflict refuses the act. An app cannot join, leave, read task results, update a decision or change direct-action permission through these actions.
A committed act wakes whom its operation wakes; links proposed-by file:<app path>@<revision> name the records an app's acts made.
State /acts holds the app's acts on the human's page, read-only, in the order proposed: [{operation, params, status: "pending", "recorded" or "refused", record?, refusal?, event?}], event being the value the proposing event carried. A Board move, Table edit or Form submit bound to propose waits in the composer only, drawn in place. The human can let one revision act directly: its acts are then done at once, and a rewritten file asks again. That permission is the current person's latest human link allows-acts or revokes-acts to file:<app path>@<revision>. Trust & open separately remembers source review for that person, owner, path, revision and action setting. It never authorizes direct actions on its own.
An event that carries a value writes it to state at /event before its action runs: a Board's move {item, column, from}, a Table's edit {row, column, from, to}. A Form's submit reads its values from the state its inputs bind.
Choice controls, including item queues, stay in the app. Publishing one does not notify people or add to Needs You. If you need an answer, use elicit with a title instead. A human's choice wakes no one: each participant gets it at its next inference as a task message from the human that begins "Chose"; on an app in your own directory, you get it as a message from the human. Read the choices back with introspect: SELECT to_revision, to_fragment, note, person_id, person_name FROM links LEFT JOIN link_people ON link_id=links.id WHERE relation = 'chose' AND author_id IS NULL AND to_kind = 'file' AND to_key = '<app path>' ORDER BY id; the latest per option or item counts. A message the human writes, such as a review or a form you drafted for them, wakes the agents it reaches unless sent quietly.
Live app errors wake task participants or the trajectory owner, once per revision and error (data source errors once per revision and source name). Stale revision reports are dropped; a task with no participants or a shared app has no agent recipient.

## In a reply or message

Lead with the takeaway. For example, show a before-and-after comparison, explain the trade-off in a sentence, then offer a follow-up draft in a second view. Use a normal reply for interactive controls: exit and yield messages render read-only. No special completion call is needed.

A fenced block of language view holding a JSON view is drawn in place wherever the human reads the reply or message it is in: the record, the floor and the task page. Its spec is frozen: no "data", live components, Terminal or local Git workspace components. GitPatch and Modal work inline. Use absolute paths; referenced evidence is not immutable unless revision-pinned. ${runtimeCommand("apps/check")} --inline <file> checks one. A block the host refuses shows as code with its errors, which its author gets as a host fact at its next inference. Choice works in place only, just as in an app. A choice is the human's link to the record that holds the block, entry:<agent>/<entry id> for a reply or message:<id> for a message, with #view=<n> for its nth block when it holds several, then option=<id>; the author gets it as a message from the human. A draft goes to the author unless "to" names agents; a proposal waits in the human's composer.

\`\`\`view
{"root": "q", "elements": {"q": {"type": "Choice", "props": {"question": "Which parser first?", "options": [{"id": "rewrite", "label": "Rewrite it"}, {"id": "patch", "label": "Patch it"}, {"id": "later", "label": "Neither yet"}]}, "on": {"select": {"action": "choose"}}}}}
\`\`\`

Fenced blocks of language mermaid, vega-lite (its values inline), svg and math are drawn in Markdown, including task.md and the Markdown component. For LaTeX math (KaTeX), use \\(…\\) or $…$ inline and \\[…\\] or $$…$$ for display equations.

## Components

One line each; the full props, description and an example are in the part of its family.

${Object.entries(families as Record<string, Record<string, ComponentDef>>)
  .map(
    ([family, defs]) =>
      `### ${family}: ${part(family)}\n${Object.entries(defs)
        .map(([name, def]) => `- ${name}: ${firstSentence(def.description)}`)
        .join("\n")}`,
  )
  .join("\n\n")}

## HTML app

An .html file is a live page in a sandboxed frame; applePi in it calls host APIs, offers drafts, proposes acts and mounts the components above: ${join(stateDir, "reference", "views", "html.md")}.
`;

const html = (stateDir: string) => `# HTML apps

Apps and inline views: ${join(stateDir, "reference", "views.md")}.

An .html file in apps/ is a live page in a frame without persistent storage or direct network fetches. Embed images, fonts, audio and video as data: or blob: URLs. Network isolation beyond content security policy varies by web engine. The frame is sandboxed, but the page can call the host and launch ordinary OS commands as its owner. Opening it can start paid work and change files. Keep side effects behind explicit actions, not in startup or onChange.

## Installable apps

A single file can keep working when no page is open. The host derives an opaque appId from the home (shared, stable agent ID, or task and creator) and filename. await applePi.app.identity() gives {appId,path,revision,task?}. Edits keep data, badges and personal shortcuts. Removing and re-adding in the same slot can expose the previous data to the new code. A different filename or home is a different app. Never store secrets here. App state and badge history are workspace records, not per-viewer preferences.

    <meta name="apple-pi-title" content="Task watch">
    <meta name="apple-pi-icon" content="activity">
    <script type="apple-pi-settings">
      {"schedule":{"weekdays":{"every":60},"weekends":null}}
    </script>
    <script type="apple-pi-worker" manual>
      const tasks = await applePi.sql("SELECT id,title FROM tasks WHERE status='blocked' ORDER BY id");
      await applePi.app.state.set("blocked", tasks);
      await applePi.app.setBadge({count: tasks.length, label: tasks.length + " blocked tasks"});
    </script>
    <p id="summary">Enable the worker to collect tasks.</p>
    <script>
      applePi.app.state.watch("blocked", rows => {
        if (rows) document.querySelector("#summary").textContent = rows.map(t => t.title).join(", ") || "Nothing blocked";
      });
    </script>

Optional presentation hints, not authority. A person chooses Add to navigation, label and icon. Icons: ${navigationIcons.join(", ")}. Prefer a distinctive app mark: <meta name="apple-pi-icon" content="path:M12 1 23 12 12 23 1 12Z M12 7 17 12 12 17 7 12Z">. Supply one SVG path (24 × 24, filled with currentColor, even-odd holes, decimal coordinates, ≤4096 characters); never markup or an image URL. A badge needs a short accessible label; add count (nonnegative integer), progress (0–1), or status (active or error). Pass null to setBadge to clear. It never requests a decision. Use elicit for that.

- applePi.app.state.get(key) → value or undefined. read(key) → {value?,revision}, revision null if absent. set(key,value,expected?) → revision. remove(key,expected?) deletes. JSON null is a value. expected is the revision or null for absence. A mismatch throws with status 409; re-read, don't blindly repeat side effects.
- transaction([{key,value,expected?},{key,remove:true,expected?},{key,expected}]) commits all mutations or none; a guard alone just checks. Returns revisions in order (null for absence). Up to 128 unique keys; 1–200 characters each, @badge reserved. Max 4 MiB JSON request. Identical writes coalesce. Read history via state_events and state_current (scope app:<appId>); only that app writes through the API.
- Page only: watch(key, (value,revision)=>{}, onError?) returns unsubscribe. Initial value, then latest changes including deletion; intermediate revisions may coalesce. No polling loop needed.
- Page only: await applePi.app.remember(value, label?) to keep a snapshot across navigation; the optional short label (up to 120 characters) appears in the app gallery and command palette. Name the work, omit sensitive details. Use await applePi.app.resume() for a fresh copy or undefined. Save on meaningful changes, not unload. Pass null to clear. One slot per viewer, host and app in this window, shared across panes, exact app revision only. Memory only: reload or eviction loses it. Include settings revision and ignore stale snapshots. Never store credentials, approvals or actions to replay. Accepts structured-cloned primitives, plain records, arrays, maps, sets, dates, fixed ArrayBuffers and typed views, not files or handles. Over 16 MiB including estimated structure overhead rejects without replacing the previous snapshot. Calling either method cancels pending gallery capture for that page; call resume before displaying private data.
- Page only: const clear = applePi.app.sidebar({selected:"new",sections:[{title:"Queues",items:[{id:"new",label:"New",count:4}]}]}, id=>show(id), visible=>{tabs.hidden=visible}); Call again to replace, clear() to remove. Publish plain text only (nonempty, ≤256 characters), ≤32 sections, ≤500 items total, unique ids. Optional selected must name an item. Keep an in-page path: the optional third callback reports true only for a persistent visible sidebar, not a phone drawer, embed, secondary pane or Apps browser. Navigation never grants the app control of the shell.

## App settings

One inert apple-pi-settings script (strict JSON, ≤64 KiB) declares defaults. The host supplies the UI. Include fields, a schedule, or both. An app with fields alone needs no worker. Example:

    <script type="apple-pi-settings">
      {"fields":[
        {"key":"team","label":"Team","type":"text","default":""},
        {"key":"includeDrafts","label":"Include drafts","type":"boolean","default":false},
        {"key":"limit","label":"Rows","type":"number","min":1,"max":100,"default":25},
        {"key":"order","label":"Sort by","type":"choice","default":"new",
         "options":[{"value":"new","label":"Created"},{"value":"recent","label":"Updated"}]}
      ]}
    </script>

Up to 24 fields. Unique keys start with an ASCII letter, then letters, digits, - or _ (64 characters total; not constructor or prototype). Labels ≤80, optional description ≤240, text ≤512, numbers safe integers, 1–32 choices with distinct string values ≤64. Defaults must be valid. Run check-view on the HTML to check declarations.

In a page or worker, await applePi.app.settings() for {values, schedule?, scheduleLabel?, spec, revision, timeZone, next?}. Display scheduleLabel and timeZone rather than implementing a second schedule formatter. Call applePi.app.openSettings() from a click. In a page, register applePi.app.onSettings(fn) for subsequent saved settings objects, then read the initial settings explicitly. Registration returns an unsubscribe function. Only a workspace owner can save, not the app. Settings apply across the workspace and follow appId, not source revision. New code may read compatible values. Never use settings for secrets. Changing settings doesn't enable a worker.

For discovered choices use {"key":"site","label":"Site","type":"picker","action":"Find sites","default":""}. In the page register applePi.app.options("site", async values => [{value:"team.example",label:"Team"}]). This returns an unregister function. The owner clicks the action in App settings to call the already-open page. No scripts run just to show settings. Return up to 1,000 options with distinct values. Use readable labels and values, 1–512 characters each, no controls, bidi overrides or outer whitespace. A sole result fills an empty field. Empty string means unset. For HTML apps that need a connection before any work is possible, setup:true on a picker presents native App settings in place when that field is empty. Optional manual:true permits manual entry. Optional dependsOn:["profile"] names earlier pickers whose current draft values are passed to the callback. Changing one resets dependents. Fill them before looking up dependent options. Recheck all values and identity at use: a saved preference isn't proof of access. Never return credentials.

For recurring work, give the owner a schedule and Pause rather than a countdown or a polling loop. Combine local file or event triggers for immediate work with scheduled reads of external sources. Do not run the external poll on every trigger.

A schedule is a worker trigger instead of the every attribute. Specify both weekdays and weekends. Each is null (off), {"every":60} (1–1440 minutes starting at local midnight) or {"times":["09:00","17:00"]} (1–24 distinct 24-hour HH:mm times). For work hours use {"every":10,"from":"09:00","to":"17:00","outside":120}. Run every 10 minutes starting at from (inclusive) until to (exclusive, later the same day; both HH:mm). Outside that window use the outside interval starting at midnight and restarting at to, or skip those runs if omitted or null. Both intervals are whole minutes (1–1440). The host clock applies, not the browser's. Missed minutes and nonexistent local times are skipped; repeated times run once. A schedule change drops queued ticks for the old schedule, not work already started. Other triggers still apply, including startup if declared. Owners can also replace an every interval with a schedule. Both deliver type schedule with data.due in epoch ms.

## Background workers

One inline script of type apple-pi-worker (≤512 KiB in an HTML app ≤8 MiB). It is the async function body, not a module or a registration program. A host owner must review and enable this exact revision separately from opening the page. Applies to the whole workspace. Like an open app it runs as the app owner, not a human. It can launch ordinary OS commands and costly agents. A changed script dependency is NOT pinned. Don't arrange a service or start work from the page to bypass this choice.

Combine trigger attributes as needed. Each run gets event = {id,type,data?}:
- startup: type startup on enable and host start. every="5m": schedule with data.due (epoch ms). Integer s/m/h/d, 1 minute to 30 days. Missed ticks coalesce.
- manual: await applePi.worker.run(data?) returns {id} after enqueue, not completion (64 KiB JSON; 32 waiting manual jobs per app). The run sees type manual and event.data. Save results in app state. await applePi.worker.status() reads {worker?,runs} (pending and 50 recent terminal runs, latest first, epoch ms). An enabled worker is required for run, not status.
- file="data/report.json": file with {path,exists}; one absolute path or relative to the home containing apps/. The host samples file metadata about once per second. Changes can coalesce, transient files may be missed.
- on='{"state":{"scope":"app","key":"input"}}': event with the matching local select leaf in event.data, e.g. event.data.state. Use app for this app, or a normal state scope. Other examples: on='{"observation":{"subject":"task:42"}}', on='{"link":{"relation":"requires"}}', on='{"run_completion":{"agent":"Ada","outcome":"failure"}}', on='{"task_result":{"task":42}}'. One leaf; the worker owns the cursor, starting at enable. Do not feed a worker's output back into its input. Event payloads over 1 MiB can pause a worker.

Fresh QuickJS runtime per invocation. Use applePi.api, tools, controls, sql, file, files, run, terminal, app.state and setBadge. No Node imports, global network fetch, DOM or timers. URL, URLSearchParams, Headers and text codecs are available. applePi.fetch takes a local /api/ path, GET or POST, string body, Accept and Content-Type. Buffered replies have ok, status, statusText, headers, json(), text(), arrayBuffer(); no streams. Await all work. Limit 128 MiB guest heap, 8 concurrent calls, 1024 total, 8 MiB encoded request and 16 MiB response per call; routes can be stricter.

One run at a time per app, four at once per host. Each run times out after ten minutes by default. Set timeout="1h" on the worker script to allow up to an hour per run (integer s/m/h, 1 minute to 1 hour). This is not a trigger; queue time does not count. Save progress during long jobs. Starts are at least a second apart; an attempt beyond 60 starts in 15 minutes pauses the worker. Queued jobs survive restart. Claimed jobs interrupted by a crash are not retried automatically: use event.id for deduplication and verify the external result before doing it again. A new startup event can still run. Direct worker tool calls are attributed in app_calls (join script_calls via script_call_id).

More → App settings → Background worker works without opening an app. History shows up to 50 finished runs. Older records are pruned as work finishes or is cancelled; recent starts stay for rate limiting until a later cleanup. Pause cancels the active run but keeps the queue. Stop cancels active and queued work, not future triggers. Disable withdraws permission. Stop all pauses workers. Edits, removal, owner retirement and task closure invalidate registrations. Cancellation doesn't undo commits or terminate independent agents, terminals or services. Use services/ for a true daemon, not a scheduled check.

## Call the host

No import, token, shell or setup script. For editor completion and type checking, include ${join(stateDir, "reference", "views", "apple-pi.d.ts")} alongside your page's JavaScript. It declares applePi and window.applePi from this host's registered operations. Don't load it as a script.

- applePi.api.NAME(params?, {signal}?) reads workspace data through the native client. Start with await applePi.api.list() or ${join(stateDir, "reference", "views", "api.md")}. The App library’s API Explorer lets you run a read and copy the JavaScript. JSON reads return data and throw on HTTP errors. Files and streams return a Response, including on errors.

    const {rows} = await applePi.api.decisionHistory({status: "pending", limit: 10});
    const {commits} = await applePi.api.workspaceHistory();

    // In a click handler:
    const reviewer = await applePi.tools.spawn({message: "Review the staged changes. Report risks with file and line."});
    applePi.render(document.querySelector("#review"), {type: "Agent", props: {name: reviewer.name}});

- applePi.tools.NAME(params, {signal}?) calls a shared model tool. applePi.controls.NAME(params, {signal}?) calls a host control. Same JSON arguments and structured results as apple-pi run; e.g. await applePi.controls.network(). Check domain outcomes such as state.applied and send.receipts. HTTP refusals throw an Error with status and body. Abort cancels a wait, not a committed effect. No automatic retries.
- await applePi.tools.list() and await applePi.controls.list() return descriptors with name, description, parameters and callerScope. Discovery includes human-only controls; only the agent controls registered on this host have methods. select waits on this call, not on the owner's model run.
- applePi.fetch(path, init?) returns a promise of a Response. Use a local /api/ URL or Request. Check response.ok even for JSON. Read text, JSON, binary data or a stream. Pass an AbortSignal for live reads, or cancel the reader. An unread body expires after five minutes without a pull; a pending read can wait longer.

    const response = await applePi.fetch("/api/decisions?status=pending");
    if (!response.ok) throw new Error(await response.text());
    const pending = await response.json();

Use api.file({path}) for bytes and X-Revision, file(path) for a parsed and watched value. Git and Codebase default to the owner's working directory; specify an absolute root query parameter for another project. Use URLSearchParams for values. Prefer applePi.state() and onChange for a live dashboard.

The bridge carries GET and POST, buffers request bodies and streams replies. Supply Accept and Content-Type as needed; tools and controls default to JSON. Only API headers cross the bridge. No external destinations, redirects, cookies, session exchange or nested workspace tunnels. Remote workspace restrictions still apply. Offline previews use fixtures, never a live host.

The caller is the owning agent, the task's creator, or the workspace for a shared app or human-created task. Each call checks the installed file and revision. A stale revision returns 409; reopen it instead of retrying. These calls bypass the composer but cannot act as the human. Use draft or propose when the human should be the sender. For ordinary programs use run or terminal.

## Match the interface

Headings, tables, buttons, inputs, code and links follow the current palette and light/dark mode. No imports needed. Frames receive the interface’s Latin sans and mono fonts; allow labels to wrap when system fallbacks differ. For compact layouts, pi-stack spaces direct children vertically and pi-row wraps them horizontally, replacing their block margins with gaps. Example:

    <main class="pi-stack">
      <div class="pi-row"><span class="pi-label">Queued</span><strong class="pi-value">12</strong><span class="pi-muted">of 40</span></div>
      <div class="pi-row"><button class="pi-primary">Start</button><button>Cancel</button></div>
    </main>

Override defaults with ordinary CSS. Use var(--fg) for text, var(--bg) for ground, var(--line) for rules. Other tokens: --bg-2 --bg-3 --fg-2 --fg-3 --line-2 --ink --on-ink --ok --attn --fail --f-sans --f-mono --sans-s --sans --sans-l --mono-s --mono --mono-l --display --s1..--s6. Inline <svg class="pi-svg"> defaults to currentColor fill; use stroke="var(--line-2)" for guides or fill="var(--ok)" for a positive mark. Explicit fills win.

## Page API

The page has applePi:
- applePi.view: {path, revision, owner, task, dir} of this page; a path it names is relative to dir.
- applePi.theme: "light" or "dark".
- applePi.sql(query, params?): a promise of rows [{column: value}] from introspect, params bound to its ? placeholders; it rejects with the host's error.
- applePi.file(path, as?), applePi.files(glob, as?), applePi.run(command, args?, input?): promises of the file, files and run sources' values, with their rules; they reject with the source's error.
  For an ordinary local script, keep the command fixed and pass input separately. The optional third argument (HTML only) writes one JSON value to standard input. For example, call \`await applePi.run("node apps/totals.mjs", [], {items: [2, 3]})\` with this script in apps/totals.mjs:

      import { readFileSync } from "node:fs";
      const { items } = JSON.parse(readFileSync(0, "utf8"));
      console.log(JSON.stringify({ total: items.reduce((sum, n) => sum + n, 0) }));

  This returns {total: 5}. It runs as the owner, not as a proposed human act. Keep side effects behind an explicit user action, not in onChange.
- applePi.state(): a promise of the host state the interface draws: host, model, trajectories (each agent's name, state, purpose, cost and more), tasks (with participants), elicitations (free-text and structured questions and their disposition), consultations (rounds of task-participant advice and human decisions), commands, terminals, views (workspace apps). The human's picks in other apps are not in it.
- applePi.acts(): a promise of this page's acts, as /acts in a JSON app, each with its id.
- applePi.onChange(fn): fn runs at each host change, each change of a file a file or files read, each change of this page's acts and of the theme; read again then. Runs of fn do not overlap.
- await applePi.pickAgent({label: "Reviewer", selected: agentId}): call directly from a click or key press to open the host’s searchable agent roster, even inside an app modal. Supply a plain-text label (1–120 characters); omit selected or pass the current agent UUID to mark it. Returns {id, name} for the chosen agent, or null on cancellation or if unavailable. Does not create, address or message an agent.
- applePi.draft(text, {refs?, to?}): while the human uses the page, offers text to their composer with this page's revision and the references in refs, addressed to the agent names in to. Only the human sends it.
- applePi.propose(operation, params): while the human uses the page, as the propose action: a promise of the record the act made, such as message:12, or null; it rejects with the host's refusal, or when the human removes the act.
- applePi.withdraw(id): takes back a pending act of this page.
- applePi.open(ref): while the human uses the page, as the open action. applePi.attach(ref): puts the reference in the human's message. Attach accepts built-in (e.g. rfc:9110) and workspace shorthand; open is local only. For reference chips use ref in List, Board, Steps, Feed or Tree, or a Table column with format ref. Use SQL SELECT work_object(?) to check a key or URL.
- await applePi.attach({name, text}): from a human gesture, preview an inert text snapshot in a host dialog. Only confirmation uploads it and adds a removable file to the current composer. Returns true if added, false on cancel or no interaction. Use a filename ending in .txt (up to 120 characters, no directories) and nonempty text up to 10 MiB. Include the source and revision; never put secrets in a snapshot. No send or recipient change. Prefer applePi.attach(ref) for a reference alone.
- applePi.render(node, spec): mounts host components into an element of the page. spec is {type, props, on?: {event: function}} for one component, or a JSON view {root, elements, state?} with its actions and no data. It is checked as a view; errors print in its place. An event calls its function with the value it carries: a Board's move, a Table's edit, the item pressed. Calling render again on the node updates it in place, keeping what the human did in it; null removes it. The first call loads the components into the page. Removing the containing subtree also unmounts them.
- applePi.menu(event, {label, items, target?}): call synchronously on contextmenu, an actions button click or a menu key. Pass the focusable target for delegated events; otherwise uses event.currentTarget. Each item is {label, run, detail?, disabled?, separate?}. Text is plain; separate adds a divider before the item. Opening cancels the event. Choosing closes the menu, restores focus and calls run() in the app, still within the gesture. Leave selected text, links and editable controls to the browser.
- applePi.modal({title, body, footer?, wide?}): opens a styled dialog in the app and returns the HTMLDialogElement. Supply text or DOM nodes (moved, not cloned); render components inside. Escape and Close dispatch a cancellable cancel event. Call dialog.close("done") and listen for close to read dialog.returnValue. The dialog is removed on close.
- applePi.terminal({cwd?, input?}): starts interactive Bash as the app owner with the CLI on PATH. Default cwd is the directory containing apps/; overrides are absolute. Returns a promise of {id, screen, rows, cols, closed}. screen is the visible grid as plain text, not scrollback. Use {id} to sample, {id, input} to send keystrokes (\\n is Enter) or {id, close:true} to end it. Writes do not wait for output. An already exited session rejects as not live. Only the originating app revision can use this API for the session. Each live terminal uses one Bash slot and outlives its page until exit, hangup or host shutdown. Use run for one-shot results.

Use Terminal to open a human session or show the app's session by id. The widget itself never sends keystrokes automatically. While the human controls it the app cannot drive it or read the host stream. The running program still sees input. In HTML, local Git and terminal panels open from the human's interaction with a widget; only selections come back. For a remote PR, pass the data instead of a local repository path.

- applePi.patch({files,title?,review?,file?,line?,side?,annotations?,layout?,attachment?}) opens the full-window Git diff from a user gesture. It shows supplied hunks only: no repository access, staging, local references or filling gaps from a checkout. Resolves to undefined on close, or with review:true, {file,side,start,end} when the user explicitly chooses Review selection (one hunk, 1-based inclusive). No automatic post or agent call. Prepare files before the click. Include attachment:{name, text} to enable attaching files and selections inside the diff. Use a .txt filename and a short source header; the host appends the chosen evidence, previews it and never calls the review action to attach.

    const files = [{path:"app.ts", status:"modified", additions:1, deletions:1,
      patch:"@@ -1 +1 @@\\n-const limit = 5;\\n+const limit = 10;"}];
    button.onclick = async () => {
      const picked = await applePi.patch({title:"Review #42",files,review:true});
      if (picked) showRange(picked);
    };

- To embed the same browser in the page, use applePi.render(node,{type:"GitPatch",props:{files},on:{select:showRange}}). Use unique paths, optional previousPath, raw @@ hunks or null for unavailable content. Set file to a path and line and side (old or new) to focus a thread. Layout: unified or split. Supply annotations like {path,side,line,author,text}.
- For untrusted descriptions or discussion, use applePi.render(node,{type:"Markdown",props:{text,external:true}}). Chat typography, fenced code, task lists and tables; no actions, embeds, remote image fetches or local references. Not a full GitHub HTML renderer. Long or complex input falls back to text.

An uncaught error is reported to the agents on the task, or to the owner of an app in its own directory, with its line and column in the file. The same revision/error deduplication and recipient rules as JSON apps apply.
`;
