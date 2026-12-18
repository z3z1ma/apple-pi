// Keep the fast lane explicit and browser-free. New tests automatically run
// in the complementary suite until promoted here; renamed entries fail loudly.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const fast = new Set(
  [
    "activity-config",
    "activity-github-attention",
    "activity-inbox",
    "architecture",
    "archive-policy",
    "browser-input",
    "browser-stream",
    "chat-focus-model",
    "codebase-buffers",
    "context-prefix",
    "decision-artifacts",
    "decision-field-model",
    "domain",
    "drafts",
    "event-encoder",
    "git-graph",
    "host-performance",
    "network-codec",
    "network-health",
    "network-owner-projection",
    "network-rpc",
    "notification-sounds",
    "nucleus-flight",
    "nucleus-orbital",
    "nucleus-route",
    "record-tail",
    "release",
    "shell-quote",
    "sqlite-runtime",
    "stack-validation",
    "task-view-queue",
    "ui-cost",
  ].map((name) => `${name}.test.ts`),
);
const suite = process.argv[2];
if (suite !== "fast" && suite !== "integration") throw new Error("Expected fast or integration");
const all = readdirSync("test")
  .filter((file) => file.endsWith(".test.ts"))
  .sort();
for (const name of fast) if (!all.includes(name)) throw new Error(`Missing fast test: ${name}`);
const selected = all.filter((file) => fast.has(file) === (suite === "fast"));
console.log(`${suite}: ${selected.length} of ${all.length} test files`);
const result = spawnSync(
  process.execPath,
  ["--test", "--test-timeout=300000", ...process.argv.slice(3), ...selected.map((file) => `test/${file}`)],
  { stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
