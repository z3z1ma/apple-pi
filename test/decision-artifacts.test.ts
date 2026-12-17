import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { validateElicitationAnswer, validateElicitationSpec } from "../src/core/elicitation.ts";
import { loadDecisionSpec, loadDecisionVisual } from "../src/decision-artifacts.ts";

function directory(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "decision-artifacts-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
const field = { id: "rate", kind: "number", label: "Rate", min: -0.5, max: 0 } as const;
const spec = { title: "Set a rate", fields: [field] };
const visual = { title: "Chart", html: "<h1>First</h1>" };

test("inclusive number limits apply to suggestions, partial proposals and human answers", () => {
  validateElicitationSpec({ ...spec, fields: [{ ...field, default: 0, recommended: -0.5 }] });
  for (const value of [-0.5, -0.25, 0]) validateElicitationAnswer(spec, { rate: value });
  for (const value of [1, -1, NaN, Infinity, "0"]) {
    for (const partial of [true, false])
      assert.throws(() => validateElicitationAnswer(spec, { rate: value }, partial), /rate/);
    for (const key of ["default", "recommended"])
      assert.throws(() => validateElicitationSpec({ ...spec, fields: [{ ...field, [key]: value }] }));
  }
  assert.throws(() => validateElicitationSpec({ ...spec, fields: [{ ...field, min: 1 }] }), /limits/);
});

test("a manifest snapshots inline and adjacent files in order without retaining paths", (t) => {
  const cwd = directory(t);
  const dir = join(cwd, "nested");
  mkdirSync(dir);
  const file = join(dir, "decision.json");
  writeFileSync(file, JSON.stringify({ ...spec, presentations: [visual, { title: "Model", path: "demo.html" }] }));
  const html = "<title>Simulator</title><script>throw Error()</script>";
  writeFileSync(join(dir, "demo.html"), html);
  const loaded = loadDecisionSpec(cwd, "nested/decision.json");
  assert.deepEqual(loadDecisionSpec(cwd, file), loaded);
  assert.deepEqual(loadDecisionVisual(dir, "demo.html"), { title: "Simulator", html });
  writeFileSync(join(dir, "demo.html"), "Changed");
  assert.deepEqual(loadDecisionVisual(cwd, join(dir, "demo.html")), { title: "demo.html", html: "Changed" });
  assert.deepEqual(loaded, { ...spec, presentations: [visual, { title: "Model", html }] });
});

test("reject invalid manifest properties, ambiguous sources and excessive or blank visuals", (t) => {
  const cwd = directory(t);
  for (const override of [
    { to: "person:1" },
    { task: 1 },
    { visual: { title: "Chart", path: "chart.html" } },
    { presentations: [{ ...visual, path: "chart.html" }] },
    { presentations: [{ title: " ", html: "test" }] },
    { presentations: [{ title: "test", html: " " }] },
    { visual, presentations: Array(16).fill(visual) },
    { presentations: Array(2).fill({ ...visual, html: "a".repeat(64000) }) },
  ]) {
    writeFileSync(join(cwd, "decision.json"), JSON.stringify({ ...spec, ...override }));
    assert.throws(() => loadDecisionSpec(cwd, "decision.json"), /manifest|Visuals|16 visuals|too large/);
  }
});

test("only bounded regular UTF-8 files are accepted, including nested HTML", (t) => {
  const cwd = directory(t);
  const file = join(cwd, "model.html");
  writeFileSync(
    join(cwd, "decision.json"),
    JSON.stringify({ ...spec, presentations: [{ title: "Demo", path: "model.html" }] }),
  );
  for (const data of [" ", Buffer.from([0xff]), "x".repeat(64001), Buffer.alloc(512 * 1024 + 1)]) {
    writeFileSync(file, data);
    assert.throws(() => loadDecisionVisual(cwd, "model.html"));
    assert.throws(() => loadDecisionSpec(cwd, "decision.json"));
  }
  assert.throws(() => loadDecisionSpec(cwd, file), /512 KiB/);
  assert.throws(() => loadDecisionVisual(cwd, "."), /regular file/);
  writeFileSync(file, visual.html);
  symlinkSync(file, join(cwd, "link"));
  assert.throws(() => loadDecisionVisual(cwd, "link"));
});

test("both bundled rollout views target the same answer contract", () => {
  const example = loadDecisionSpec(import.meta.dirname, "../examples/decisions/rollout/decision.json");
  assert.deepEqual(
    example.presentations?.map((item) => item.title),
    ["Traffic model", "Compare plans"],
  );
  for (const item of example.presentations!) {
    assert.match(item.html, /window\.decision\.propose\(/);
    assert.match(item.html, /window\.decision\.onDraft\(/);
  }
  validateElicitationAnswer(example, { percent: 25, hours: 24 });
  assert.throws(() => validateElicitationAnswer(example, { percent: 101, hours: 24 }), /percent/);
});
