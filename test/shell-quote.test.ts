import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { quoteShellArgument } from "../src/core/shell-quote.ts";

test("shell argument representation retains its existing spelling", () => {
  assert.equal(quoteShellArgument("/tmp/report-1.txt"), "/tmp/report-1.txt");
  assert.equal(quoteShellArgument(""), "''");
  assert.equal(quoteShellArgument("two words"), "'two words'");
  assert.equal(quoteShellArgument("O'Brien"), "'O'\\''Brien'");
});

test("ordinary arguments survive a POSIX shell round trip", () => {
  const args = ["", "report.txt", "two words", "O'Brien", '"a title"', "café", "first\nsecond", "folder\\file"];
  const command = `printf '%s\\0' ${args.map(quoteShellArgument).join(" ")}`;
  const output = execFileSync("sh", ["-c", command], { encoding: "utf8" });
  assert.equal(output, args.join("\0") + "\0");
});
