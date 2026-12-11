import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { actions, components, families, type ComponentDef } from "../src/instruments/catalog.ts";
import { viewReference } from "../src/instruments/reference.ts";
import { validateInstrument } from "../src/instruments/validate.ts";
import { tempDir } from "./harness.ts";

const example = readFileSync(new URL("../src/instruments/example.json", import.meta.url), "utf8");
const mutate = (change: (spec: any) => void) => {
  const spec = JSON.parse(example);
  change(spec);
  return JSON.stringify(spec);
};
const rejects = (text: string, pattern: RegExp) => {
  const result = validateInstrument(text);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.errors.join("\n"), pattern, result.errors.join("\n"));
};

test("the validated instrument is the input itself, with state, bindings and actions intact", () => {
  const result = validateInstrument(example);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  assert.deepEqual(result.spec, JSON.parse(example));
  assert.deepEqual(result.spec.elements.pick!.on, {
    select: { action: "choose", params: { option: { $state: "/choice" }, note: { $state: "/note" } } },
  });
  assert.ok(Object.isFrozen(result.spec.elements.pick));
});

test("a field json-render would drop is rejected", () =>
  rejects(
    mutate((s) => (s.elements.pick.watch = { "/choice": { action: "choose" } })),
    /Unrecognized/,
  ));
test("an unknown action is rejected", () =>
  rejects(
    mutate((s) => (s.elements.pick!.on.select.action = "deployToProd")),
    /action/,
  ));
test("a state action is checked against its params", () =>
  rejects(
    mutate((s) => (s.elements.pick!.on.select.action = "setState")),
    /params\/statePath/,
  ));
test("choose is bound only to a Choice", () =>
  rejects(
    mutate(
      (s) =>
        (s.elements.intro = {
          type: "Button",
          props: { label: "go" },
          on: { press: { action: "choose", params: { option: "A" } } },
        }),
    ),
    /choose is bound only/,
  ));
test("a child cycle is rejected", () =>
  rejects(
    mutate((s) => s.elements.a.children.push("compare")),
    /cycle/,
  ));
test("a wrong prop type is rejected", () =>
  rejects(
    mutate((s) => (s.elements.intro.props.text = 42)),
    /intro\/props\/text/,
  ));
test("a repeated option ID is rejected", () =>
  rejects(
    mutate((s) => s.elements.pick.props.options.push({ id: "A", label: "again" })),
    /option "A"/,
  ));

const chain = (depth: number) => {
  const elements: Record<string, unknown> = {};
  for (let i = 0; i < depth; i++)
    elements[`e${i}`] = { type: "Stack", props: {}, children: i + 1 < depth ? [`e${i + 1}`] : [] };
  return JSON.stringify({ root: "e0", elements });
};
test("a deep chain of elements is checked", () => assert.equal(validateInstrument(chain(2000)).ok, true));
test("input too deep to check is rejected, not thrown", () => rejects(chain(20000), /could not be checked/));

const view = (elements: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    root: "page",
    ...extra,
    elements: { page: { type: "Stack", props: {}, children: Object.keys(elements) }, ...elements },
  });

test("a tree rejects duplicate IDs across different levels", () =>
  rejects(
    view({
      tree: {
        type: "TreeList",
        props: {
          label: "Files",
          items: [{ id: "same", label: "Directory", children: [{ id: "same", label: "File" }] }],
        },
      },
    }),
    /Tree item "same" appears more than once/,
  ));

test("every registered component's example is a valid element", () => {
  for (const [type, def] of Object.entries(components as Record<string, ComponentDef>)) {
    const result = validateInstrument(
      view({ x: { ...def.example, children: [] } }, { state: { choice: null, note: "" } }),
    );
    assert.equal(result.ok, true, `${type}: ${JSON.stringify(result)}`);
  }
});

test("every example view under test/fixtures/views is valid", () => {
  const dir = new URL("./fixtures/views/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const result = validateInstrument(readFileSync(new URL(name, dir), "utf8"));
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`);
  }
});

test("a prop bound to a data source or a repeat item is checked when it renders, and a literal still here", () => {
  const live = readFileSync(new URL("../src/instruments/live.json", import.meta.url), "utf8");
  assert.equal(validateInstrument(live).ok, true, JSON.stringify(validateInstrument(live)));
  rejects(view({ f: { type: "Facts", props: { items: [{ label: "x", value: true }] } } }), /f\/props\/items\/0\/value/);
  rejects(view({ t: { type: "Text", props: { text: { $item: "name" } } } }), /only below an element with repeat/);
  rejects(view({ t: { type: "Text", props: { text: { $state: "/missing" } } } }), /t\/props\/text/);
  rejects(
    view({ r: { type: "Row", props: { cells: [] }, on: { press: { action: "open", params: { ref: "http://x" } } } } }),
    /a reference/,
  );
  rejects(view({}, { data: { rows: { sql: "SELECT 1", file: "x" } } }), /data\/rows/);
  rejects(view({}, { state: { data: 1 } }), /state.data/);
});

test("a sql source reads other sources by name; an unknown name and a cycle are refused, and a stream runs once", () => {
  const sql = (from: string[]) => ({ sql: "SELECT 1", from });
  assert.equal(
    validateInstrument(view({}, { data: { a: { files: "x/*.md" }, b: sql(["a"]), c: sql(["a", "b"]) } })).ok,
    true,
  );
  rejects(view({}, { data: { a: sql(["nope"]) } }), /data\/a\/from: no source "nope"/);
  rejects(view({}, { data: { a: sql(["a"]) } }), /data\/a\/from: cycle a -> a/);
  rejects(view({}, { data: { a: sql(["c"]), b: sql(["a"]), c: sql(["b"]) } }), /data\/a\/from: cycle a -> c -> b -> a/);
  rejects(view({}, { data: { a: { run: "tail -f log", stream: true, every: 1 } } }), /every is for one that ends/);
  rejects(view({}, { data: { a: { run: "tail -f log", stream: true, as: "csv" } } }), /lines or jsonl/);
  rejects(view({}, { data: { a: { run: "date", last: 5 } } }), /last is for a streamed command/);
});

test("the checker prints the errors the host shows and exits non-zero", () => {
  const dir = tempDir("apple-pi-view-");
  const file = join(dir, "broken.json");
  const text = view({ f: { type: "Facts", props: { items: 3 } }, g: { type: "Nope", props: {} } });
  writeFileSync(file, text);
  const run = spawnSync(process.execPath, [new URL("../src/instruments/check.ts", import.meta.url).pathname, file], {
    encoding: "utf8",
  });
  const result = validateInstrument(text);
  assert.equal(run.status, 1);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(run.stderr.trim(), result.errors.join("\n"));
  writeFileSync(file, readFileSync(new URL("../src/instruments/live.json", import.meta.url)));
  assert.equal(
    spawnSync(process.execPath, [new URL("../src/instruments/check.ts", import.meta.url).pathname, file]).status,
    0,
  );
});

test("the generated reference is an index with a line per component and every action, and a part per family with each component's example", () => {
  const parts = viewReference("/state");
  const index = parts["reference/views.md"];
  assert.ok(index);
  for (const [family, defs] of Object.entries(families as Record<string, Record<string, ComponentDef>>)) {
    const part = parts[`reference/views/${family}.md`];
    assert.ok(part);
    assert.ok(index.includes(`### ${family}: /state/reference/views/${family}.md`), family);
    for (const [type, def] of Object.entries(defs))
      assert.ok(
        index.includes(`\n- ${type}: `) && part.includes(`\n${type} {`) && part.includes(JSON.stringify(def.example)),
        type,
      );
  }
  assert.deepEqual(
    Object.keys(parts).length,
    Object.keys(families).length + 2,
    "an index, a part per family and the HTML part",
  );
  for (const action of Object.keys(actions)) assert.ok(index.includes(`\n- ${action} {`), action);
  assert.match(index, /check\.ts <file>/);
  const propose = index.split("\n").find((line) => line.startsWith("- propose "))!;
  assert.match(propose, /"task_create".*"task_rename".*"task_status"/);
  assert.doesNotMatch(propose, /"(?:start|create_task|set_task_title|set_task_status)"/);
});

test("the checker warns where ${…} sits in a plain string, which renders as written, and not inside $template", () => {
  const dir = tempDir("apple-pi-view-");
  const file = join(dir, "raw.json");
  const raw = "Total: ${/data/sum/0/n}";
  writeFileSync(
    file,
    view({
      t: { type: "Text", props: { text: raw } },
      u: { type: "Text", props: { text: { $template: raw } } },
      b: {
        type: "Button",
        props: { label: "Ask" },
        on: { press: { action: "draft", params: { text: "Hello ${name}" } } },
      },
    }),
  );
  const run = spawnSync(process.execPath, [new URL("../src/instruments/check.ts", import.meta.url).pathname, file], {
    encoding: "utf8",
  });
  assert.equal(run.status, 0, "a warning does not stop the view");
  assert.equal(
    run.stderr.trim(),
    [
      `warning: t/props/text: "${raw}" is a plain string and is shown as written; {"$template": "${raw}"} fills in \${…}`,
      `warning: b/on/press/params/text: "Hello \${name}" is a plain string and is shown as written; {"$template": "Hello \${name}"} fills in \${…}`,
    ].join("\n"),
  );
  assert.match(
    viewReference("/state")["reference/views.md"]!,
    /Only \$template fills in \$\{…\}; any other string is shown as written/,
  );
});

test("every component validates its own example, event names, strict props and child policy", () => {
  for (const [type, def] of Object.entries(components as Record<string, ComponentDef>)) {
    const element = { ...def.example, children: [] };
    const state = { state: { choice: null, note: "" } };
    assert.equal(def.example.type, type, "example must exercise its own component");
    const check = (changes: Record<string, unknown>) => view({ x: { ...element, ...changes } }, state);
    rejects(check({ props: { ...(def.example.props as object), unexpectedProp: 1 } }), /Unrecognized/);
    rejects(check({ on: { unexpectedEvent: { action: "draft", params: { text: "hello" } } } }), /has no event/);
    for (const event of def.events ?? []) {
      const result = validateInstrument(check({ on: { [event]: { action: "draft", params: { text: "hello" } } } }));
      assert.equal(result.ok, true, `${type}.${event}: ${JSON.stringify(result)}`);
    }
    const children = view(
      { x: { ...element, children: ["child"] }, child: { type: "Text", props: { text: "hello" } } },
      state,
    );
    assert.equal(validateInstrument(children).ok, !!def.children, `${type} child policy`);
  }
});

test("every action has one accepted parameter example and rejects an extra parameter", () => {
  const examples = {
    choose: {},
    draft: { text: "hello" },
    propose: { operation: "link", params: { from: "human", relation: "likes", to: "task:1" } },
    open: { ref: "task:1" },
    setState: { statePath: "/value", value: 1 },
    pushState: { statePath: "/items", value: 2 },
    removeState: { statePath: "/items", index: 0 },
  } satisfies Record<keyof typeof actions, Record<string, unknown>>;
  for (const [action, params] of Object.entries(examples)) {
    const check = (params: Record<string, unknown>) =>
      view({
        x:
          action === "choose"
            ? {
                type: "Choice",
                props: { question: "Pick", options: [{ id: "A", label: "A" }] },
                on: { select: { action, params } },
              }
            : { type: "Button", props: { label: "Go" }, on: { press: { action, params } } },
      });
    const result = validateInstrument(check(params));
    assert.equal(result.ok, true, `${action}: ${JSON.stringify(result)}`);
    rejects(check({ ...params, unexpectedParam: 0 }), /Unrecognized/);
  }
});
