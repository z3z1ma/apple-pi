import assert from "node:assert/strict";
import { test } from "node:test";
import {
  codeLimit,
  codeSnapshot,
  codeUpdate,
  editUpdate,
  EditBuffer,
  editSnapshot,
  transform,
  applyParts,
  draftLimit,
} from "../src/core/shared-edit.ts";
import { SharedEdit } from "../src/shared-edit.ts";

const point = (head: number) => ({ anchor: head, head });
function edit(revision: number, parts: (string | number)[], head = 0) {
  return { revision, change: { id: crypto.randomUUID(), parts }, selection: point(head) };
}

test("two outstanding inserts, local buffered edits, a lost reply and stale polls converge", () => {
  const host = new SharedEdit("ab");
  const a = new EditBuffer(host.snapshot());
  const b = new EditBuffer(host.snapshot());
  a.input("aXb", 2);
  b.input("aYb", 2);
  const ra = a.request(point(2)),
    rb = b.request(point(2));
  a.input("aXxb", 3);
  a.input("aXxyb", 4);
  a.input("aXxyb!", 6);
  host.apply("a", ra);
  const delayed = host.snapshot();
  host.apply("b", rb);
  host.apply("b", rb);
  assert.equal(host.text, "aXYb");
  assert.deepEqual(host.snapshot().selections, { a: point(2), b: point(3) });
  assert.deepEqual(a.receive("a", host.snapshot(), point(6)), point(7));
  assert.equal(a.text, "aXYxyb!");
  a.receive("a", delayed, point(7));
  host.apply("a", a.request(point(7)));
  assert.equal(host.text, "aXYxyb!");
  for (const [client, buffer] of [
    ["a", a],
    ["b", b],
  ] as const) {
    buffer.receive(client, host.snapshot(), point(0));
    assert.equal(buffer.text, host.text);
    assert.equal(buffer.dirty, false);
  }
});

test("concurrent deletions never consume unseen insertions", () => {
  const host = new SharedEdit("abcdef");
  host.apply("a", edit(0, [3, "X", 3]));
  host.apply("b", edit(0, [1, -4, 1]));
  host.apply("c", edit(0, [-3, 3]));
  assert.equal(host.text, "Xf");
  assert.deepEqual(editSnapshot.parse(host.snapshot(3)).history, []);
});

test("selection-only updates rebase across UTF-16 edits and leave revision unchanged", () => {
  const host = new SharedEdit("😉abc");
  const a = new EditBuffer(host.snapshot());
  a.input("😀abc", 2);
  a.input("😀😌abc", 4);
  host.apply("a", a.request(point(4)));
  host.apply("b", { revision: 0, selection: { anchor: 5, head: 3 } });
  assert.deepEqual(host.snapshot().selections.b, { anchor: 7, head: 5 });
  assert.equal(host.revision, 1);
  host.remove("b");
  assert.equal(host.snapshot().selections.b, undefined);
});

test("merge conflicts outside history and malformed edits fail closed, preserving both drafts", () => {
  const host = new SharedEdit();
  const a = new EditBuffer(host.snapshot());
  a.input("unsynced", 8);
  for (let i = 0; i < 100; i++) host.apply("b", edit(i, i ? [i, "x"] : ["x"]));
  const before = host.snapshot();
  assert.equal(before.history.length, 96);
  assert.throws(() => a.receive("a", before, point(8)));
  assert.equal(a.text, "unsynced");
  for (const request of [
    a.request(null),
    edit(100, [99]),
    edit(100, [0]),
    edit(101, [100]),
    edit(100, [100, "a".repeat(draftLimit)]),
    edit(100, [100], 101),
  ])
    assert.throws(() => host.apply("a", request));
  assert.deepEqual(host.snapshot(), before);
});

test("all pairs of splices on a short base converge in either application order", () => {
  const base = "01234";
  const edits: (string | number)[][] = [];
  for (let i = 0; i <= base.length; i++)
    for (let j = i; j <= base.length; j++)
      for (const text of ["", "abc", "X"]) edits.push([i, text, i - j, base.length - j].filter(Boolean));
  for (const a of edits)
    for (const b of edits) {
      const { first, second } = transform(a, b);
      assert.equal(applyParts(applyParts(base, a), second), applyParts(applyParts(base, b), first));
    }
});

test("code buffers negotiate a separate larger limit without expanding chat requests", () => {
  const host = new SharedEdit("", codeLimit);
  const request = edit(0, ["x".repeat(codeLimit)], codeLimit);
  assert.equal(editUpdate.safeParse(request).success, false);
  host.apply("a", codeUpdate.parse(request));
  assert.equal(codeSnapshot.parse(host.snapshot()).text.length, codeLimit);
  assert.equal(editSnapshot.safeParse(host.snapshot()).success, false);
});

test("backward selection remains on the original word when typing on either side", () => {
  const host = new SharedEdit(" word ");
  host.apply("a", { revision: 0, selection: { anchor: 5, head: 1 } });
  host.apply("b", edit(0, [1, "(", 4, ")", 1]));
  assert.deepEqual(host.snapshot().selections.a, { anchor: 6, head: 2 });
});
