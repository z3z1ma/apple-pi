import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/check-architecture.mjs", import.meta.url));
function check(sources: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "apple-pi-architecture-"));
  try {
    for (const directory of ["src", "extensions", "examples"]) mkdirSync(join(root, directory));
    for (const [file, content] of Object.entries(sources)) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    return spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const host = 'import { DatabaseSync } from "node:sqlite"; export type Row = DatabaseSync;';
const base = {
  "src/store.ts": host,
  "src/budgets.ts": "export const budget = 1;",
  "src/ui/view.ts": "export const display = 1;",
  "extensions/tasks.ts": "export const task = 1;",
  "examples/activity/inbox.ts": host,
};

test("architecture accepts pure contracts, existing type-only DTO facade, verifier adapter, and standalone recipe", () => {
  const result = check({
    ...base,
    "src/ui/api.ts": 'import type { Row } from "../store.ts"; type R = import("../store.ts").Row;',
    "src/ui/view.ts": 'import { budget } from "../budgets.ts"; import "react";',
    "src/verify.ts": 'import "node:child_process"; import "./shell.ts";',
    "src/shell.ts": 'import "node:fs";',
    "extensions/verify.ts": 'import "../src/verify.ts";',
    "src/stack-validation.ts": 'import { estimateTokens } from "@earendil-works/pi-coding-agent";',
    "extensions/context.ts": 'import "../src/stack-validation.ts";',
    "examples/activity/run.ts": 'import "./inbox.ts"; import("playwright-core");',
  });
  assert.equal(result.status, 0, result.stderr);
});

const violations = [
  ["src/ui/view.ts", 'import "@earendil-works/pi-coding-agent";', "browser must not import package"],
  ["src/store.ts", 'import "react";', "host must not import package"],
  ["src/stack-validation.ts", 'import "./store.ts";', "sdk-contract must not import host"],
  ["examples/other/main.ts", 'import "../activity/inbox.ts";', "example must not import example"],
  ["src/ui/view.ts", 'import Row = require("../store.ts");', "browser must not import host"],
  ["src/ui/view.ts", 'import "../store.ts";', "browser must not import host"],
  ["src/ui/view.ts", 'export * from "../store.js";', "browser must not import host"],
  ["src/ui/view.ts", 'import("../store.ts");', "browser must not import host"],
  ["src/ui/view.ts", 'require("../store.ts");', "browser must not import host"],
  ["src/ui/view.ts", 'type R = import("../store.ts").Row;', "browser must not import host"],
  ["src/ui/api.ts", 'import { type Row } from "../store.ts";', "browser must not import host"],
  ["src/ui/view.ts", 'import "fs";', "browser must not import package"],
  ["src/ui/view.ts", "import(`../${name}.ts`);", "module specifier must be a string literal"],
  ["src/core/new.ts", 'import "../store.ts";', "pure must not import host"],
  ["src/budgets.ts", 'import "node:fs";', "pure must not import package"],
  ["src/store.ts", 'import "./ui/view.ts";', "host must not import browser"],
  ["src/store.ts", 'import "../extensions/tasks.ts";', "host must not import native"],
  ["extensions/tasks.ts", 'import "../src/store.ts";', "native must not import host"],
  ["src/verify.ts", 'import "./store.ts";', "engine must not import host"],
  ["examples/activity/inbox.ts", 'import "../../src/budgets.ts";', "example must not import pure"],
  ["src/store.ts", 'import "../examples/activity/inbox.ts";', "host must not import example"],
];
for (const [file, source, reason] of violations) {
  test(`architecture rejects ${file}: ${source}`, () => {
    const result = check({ ...base, [file!]: source! });
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes(reason!), result.stderr);
  });
}
