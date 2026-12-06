import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateInstrument } from "../src/instruments/validate.ts";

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
  assert.deepEqual(result.spec.elements.pick.on, { select: { action: "choose", params: { option: { $state: "/choice" }, note: { $state: "/note" } } } });
  assert.ok(Object.isFrozen(result.spec.elements.pick));
});

test("a field json-render would drop is rejected", () => rejects(mutate((s) => (s.elements.pick.watch = { "/choice": { action: "choose" } })), /Unrecognized/));
test("an unknown action is rejected", () => rejects(mutate((s) => (s.elements.pick.on.select.action = "deployToProd")), /action/));
test("a built-in state action is rejected", () => rejects(mutate((s) => (s.elements.pick.on.select.action = "setState")), /action/));
test("a child cycle is rejected", () => rejects(mutate((s) => s.elements.a.children.push("compare")), /cycle/));
test("a wrong prop type is rejected", () => rejects(mutate((s) => (s.elements.intro.props.text = 42)), /intro\/props\/text/));
test("a repeated option ID is rejected", () => rejects(mutate((s) => s.elements.pick.props.options.push({ id: "A", label: "again" })), /option "A"/));

const chain = (depth: number) => {
  const elements: Record<string, unknown> = {};
  for (let i = 0; i < depth; i++) elements[`e${i}`] = { type: "Stack", props: {}, children: i + 1 < depth ? [`e${i + 1}`] : [] };
  return JSON.stringify({ root: "e0", elements });
};
test("a deep chain of elements is checked", () => assert.equal(validateInstrument(chain(2000)).ok, true));
test("input too deep to check is rejected, not thrown", () => rejects(chain(20000), /could not be checked/));
