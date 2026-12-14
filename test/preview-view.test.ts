import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./harness.ts";

function preview(input: string, output: string, extras: string[], status: number) {
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../src/instruments/preview.ts"), basename(input), basename(output), ...extras],
    {
      cwd: dirname(input),
      encoding: "utf8",
      timeout: 60000,
    },
  );
  assert.equal(result.status, status, result.stderr + result.stdout);
  const report = JSON.parse(readFileSync(join(output, "report.json"), "utf8"));
  assert.deepEqual(report, JSON.parse(result.stdout));
  assert.equal(report.offline, true);
  assert.equal(realpathSync(report.file), realpathSync(input));
  assert.equal(realpathSync(report.directory), realpathSync(output));
  assert.match(report.revision, /^sha256:[0-9a-f]{64}$/);
  return report.captures as {
    width: number;
    theme: string;
    text: string;
    png: string;
    errors: string[];
    overflow: number;
  }[];
}

test("offline JSON captures substitute fixtures for commands, with an actual PNG at each size", () => {
  const dir = tempDir("preview-json-");
  const input = join(dir, "sample.json"),
    output = join(dir, "captures"),
    fixture = join(dir, "fixture.json");
  writeFileSync(
    input,
    JSON.stringify({
      root: "a",
      data: { sample: { run: `touch ${join(dir, "ran")}` } },
      elements: { a: { type: "Text", props: { text: { $state: "/data/sample" } } } },
    }),
  );
  writeFileSync(fixture, JSON.stringify({ data: { sample: "Sample value" } }));
  const captures = preview(input, output, ["--fixture", fixture, "--theme", "light"], 0);
  assert.deepEqual(
    captures.map((c) => c.width),
    [390, 480, 1280],
  );
  for (const capture of captures) {
    const png = readFileSync(join(output, capture.png));
    assert.equal(png.readUInt32BE(16), capture.width);
    assert.equal(capture.text, "Sample value");
    assert.deepEqual(capture.errors, []);
  }
  assert.equal(existsSync(join(dir, "ran")), false);
});

test("HTML captures report script errors, blocked commands and viewport overflow, even in a sandbox", () => {
  const dir = tempDir("preview-html-");
  const input = join(dir, "sample draft.html");
  writeFileSync(
    input,
    `<h1 style="width:800px"></h1>
    <script>document.querySelector("h1").textContent = applePi.theme;
    applePi.run(${JSON.stringify(`touch ${join(dir, "ran")}`)}).catch(() => {});
    throw Error("broken preview");</script>`,
  );
  const [capture] = preview(input, join(dir, "out"), ["--width", "320", "--theme", "dark"], 1);
  assert.ok(capture);
  assert.ok(capture.overflow >= 480);
  assert.equal(capture.text, "dark");
  assert.match(capture.errors.join("\n"), /broken preview.*line 4/);
  assert.match(capture.errors.join("\n"), /Offline preview cannot answer/);
  assert.equal(existsSync(join(dir, "ran")), false);
});
