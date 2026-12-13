import assert from "node:assert/strict";
import { test } from "node:test";
import { parseReference, reference, referencesIn, splitRefs, withReferences } from "../src/references.ts";
import { bareName, isHumanName, isNameWord } from "../src/core/trajectory-name.ts";

test("message reference footers preserve body spacing, order and repeated references", () => {
  const refs = ["entry:Kit/7#stdout:L1-L2", "file:/w/a@sha256:aa#L1-L1", "entry:Kit/7#stdout:L1-L2"];
  const footer = `References:\n${refs.map((ref) => `- ${ref}`).join("\n")}`;
  assert.equal(withReferences("words  ", refs), `words  \n\n${footer}`);
  assert.equal(withReferences("", refs), `\n\n${footer}`);
  assert.equal(withReferences("", refs, true), footer);
  assert.equal(withReferences("words  ", []), "words  ");
  for (const words of ["", "words"]) {
    for (const omit of [true, false]) assert.deepEqual(splitRefs(withReferences(words, refs, omit)), { words, refs });
  }
  assert.deepEqual(splitRefs(`${footer}\nmore words`), { words: `${footer}\nmore words`, refs: [] });
});

test("trajectory name syntax is independent of normalization, reservation and lookup", () => {
  assert.equal(bareName("  @Kit  "), "Kit");
  assert.equal(bareName("@@Kit"), "@Kit");
  assert.equal(bareName("@ Kit"), " Kit");
  for (const name of ["Kít-2._", "人", "Human", "workspace"]) assert.ok(isNameWord(name), name);
  for (const name of ["", "Kit Kat", "@Kit", "a/b", "😀"]) assert.ok(!isNameWord(name), name);
  assert.ok(isHumanName("HuMaN"));
  assert.ok(!isHumanName("@Human"));
});

test("lexical references retain exact spelling without performing agent resolution", () => {
  assert.deepEqual(parseReference(" FILE:/w/@scope/a@sha256:aa#L1-L2 "), {
    ref: "FILE:/w/@scope/a@sha256:aa#L1-L2",
    kind: "file",
    key: "/w/@scope/a",
    revision: "sha256:aa",
    fragment: "L1-L2",
  });
  assert.equal(parseReference("file:/w/@scope/a").revision, null);
  assert.equal(parseReference("https://host/a@b#c").revision, null);
  assert.equal(parseReference(" HUMAN ").ref, "human");
  assert.throws(() => parseReference("readme.md"), /not a reference/);
  const resolve = (name: string, entry?: string) => {
    assert.equal(name, "kit");
    assert.equal(entry, "7");
    return { id: "identity", name: "Kit" };
  };
  assert.deepEqual(reference("entry:kit/7@v#view=1", resolve), {
    ref: "entry:Kit/7@v#view=1",
    kind: "entry",
    key: "7",
    agent: "identity",
    revision: "v",
    fragment: "view=1",
  });
});

test("portable references survive prose and link parsing without resolving against local identities", () => {
  const refs = ["run:box/4", "observation:box/12#lines", "task:box/1@3", "entry:box/Ada/5", "file:box/w/a@sha256:ab"];
  assert.deepEqual(referencesIn(`${refs.join(", ")}.`), refs);
  for (const ref of refs) {
    const parsed = reference(ref, () => assert.fail("unexpected local lookup"));
    assert.equal(parsed.agent, null);
    assert.equal(parsed.ref, ref);
  }
});
