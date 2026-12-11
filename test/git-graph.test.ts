import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGitGraph, type GitGraphNode, type GitGraphRowLayout } from "../src/ui/git-graph.ts";

const node = (id: string, ...parents: string[]): GitGraphNode => ({ id, parents });
const parentsOf = (row: GitGraphRowLayout) => row.edges.filter((edge) => edge.kind === "parent");

test("linear history needs one lane and inherits the color along first parents", () => {
  const input = [node("work", "tip"), node("tip", "root"), node("root")];
  const layout = buildGitGraph(input);
  assert.equal(layout.lanes, 1);
  assert.deepEqual(
    layout.rows.map((row) => row.color),
    [0, 0, 0],
  );
  assert.deepEqual(
    layout.rows.map((row) => row.lane),
    [0, 0, 0],
  );
  assert.deepEqual(
    layout.rows.map((row) => row.edges.map((edge) => edge.kind)),
    [["parent"], ["incoming", "parent"], ["incoming"]],
  );
  assert.deepEqual(input, [node("work", "tip"), node("tip", "root"), node("root")]);
});

test("merge and split share a parent lane rather than duplicating ancestors", () => {
  const layout = buildGitGraph([
    node("merge", "main", "topic"),
    node("main", "root"),
    node("topic", "root"),
    node("root"),
  ]);
  const [merge, main, topic, root] = layout.rows;
  assert.equal(layout.lanes, 2);
  assert.ok(merge!.merge);
  assert.deepEqual(
    parentsOf(merge!).map((edge) => [edge.from, edge.to, edge.color]),
    [
      [0, 0, 0],
      [0, 1, 1],
    ],
  );
  assert.equal(main!.color, root!.color);
  assert.notEqual(topic!.color, root!.color);
  assert.deepEqual(
    parentsOf(topic!).map((edge) => [edge.from, edge.to, edge.color]),
    [[1, 0, 0]],
  );
  assert.equal(root!.edges.length, 1);
});

test("multiple roots compact unused lanes; every boundary connects in the same colors", () => {
  const layout = buildGitGraph([node("merge", "a", "b", "c"), node("a"), node("b", "d"), node("c"), node("d")]);
  assert.equal(layout.lanes, 3);
  assert.deepEqual(
    layout.rows.map((row) => row.lane),
    [0, 0, 0, 1, 0],
  );
  for (let i = 0; i < layout.rows.length - 1; i++) {
    const bottom = layout.rows[i]!.edges.filter((edge) => edge.kind !== "incoming");
    const top = layout.rows[i + 1]!.edges.filter((edge) => edge.kind !== "parent");
    assert.deepEqual(
      [...new Set(bottom.map((edge) => `${edge.to}:${edge.color}`))].sort(),
      [...new Set(top.map((edge) => `${edge.from}:${edge.color}`))].sort(),
    );
  }
});

test("a parent absent from the bounded history is dashed, not a root or invented node", () => {
  const layout = buildGitGraph([node("tip", "present", "outside"), node("present")]);
  assert.deepEqual(
    layout.rows.map((row) => row.id),
    ["tip", "present"],
  );
  assert.deepEqual(
    parentsOf(layout.rows[0]!).map((edge) => edge.outside),
    [false, true],
  );
  assert.equal(layout.rows[1]!.edges.find((edge) => edge.kind === "passing")?.outside, true);
});

test("malformed dynamic histories do not silently draw false ancestry", () => {
  assert.throws(() => buildGitGraph([node("a"), node("a")]), /duplicate/);
  assert.throws(() => buildGitGraph([node("root"), node("tip", "root")]), /children before parents/);
  assert.throws(() => buildGitGraph([node("self", "self")]), /children before parents/);
  assert.deepEqual(buildGitGraph([]), { rows: [], lanes: 1 });
});
