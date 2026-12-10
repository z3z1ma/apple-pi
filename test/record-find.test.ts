import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { RECORD_FIND_SQL, recordFindParams, recordHit, hitLine } from "../src/ui/record-find-model.ts";
import {
  call,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  type Step,
} from "./harness.ts";

test("record find counts and pages only scoped indexed entries, preferring recorded output", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE entries(id TEXT, trajectory_id TEXT, seq INTEGER, role TEXT, entry TEXT); CREATE VIRTUAL TABLE entry_text USING fts5(text, content='')",
    );
    const add = (id: string, trajectory: string, seq: number, data: Record<string, string>) => {
      const result = db
        .prepare("INSERT INTO entries VALUES (?, ?, ?, 'toolResult', ?)")
        .run(id, trajectory, seq, JSON.stringify(data));
      db.prepare("INSERT INTO entry_text(rowid, text) VALUES (?, ?)").run(
        result.lastInsertRowid,
        Object.values(data).join("\n"),
      );
    };
    add("old", "record", 1, { text: "Canary_100%", stdout: "first line\nCanary_100% second line" });
    add("new", "record", 99, { text: "CANARY_100% newest" });
    add("wildcard", "record", 100, { text: "Canary 1000" });
    for (let i = 0; i < 60; i++) add(`other${i}`, "other", i, { text: "Canary_100%" });
    const find = (index: number) => {
      const statement = db.prepare(RECORD_FIND_SQL);
      statement.setReturnArrays(true);
      return statement.all(...recordFindParams("Canary_100%", "record", index)) as unknown as unknown[][];
    };
    const recent = recordHit(find(0)[0]!);
    const old = recordHit(find(1)[0]!);
    assert.equal(recent.entry, "new");
    assert.equal(recent.total, 2);
    assert.equal(old.entry, "old");
    assert.equal(old.matched, "Canary_100%");
    assert.equal(hitLine(old), "stdout:2");
    assert.deepEqual(find(2), []);
  } finally {
    db.close();
  }
});

test("in-record find jumps across unloaded pages, discloses tools and moves between matching entries", async () => {
  const scripts: Record<string, Step[]> = {
    Mira: [
      call("bash", { command: "printf 'first line\\nold Quasar marker\\n'" }),
      () =>
        fauxAssistantMessage([
          { type: "thinking", thinking: "Consider the Obscura marker." },
          { type: "text", text: "The old result is ready." },
        ]),
    ],
    Sol: [say("Quasar belongs to another record.")],
  };
  const { faux } = scriptedProvider(scripts);
  const host = await startHost(tempDir("apple-pi-state-"), tempDir("apple-pi-work-"), faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  try {
    await send(host, "Mira", "Start the work.");
    await host.call(null, "start", { name: "Sol", message: "Keep separate." });
    await settled(host);
    for (let i = 0; i < 28; i++) {
      scripts.Mira!.push(say(`Intervening report ${i}. ${"Details follow. ".repeat(30)}`));
      await send(host, "Mira", `Review report ${i}.`);
      await settled(host);
    }
    scripts.Mira!.push(say("Recent Quasar marker."));
    await send(host, "Mira", "Finish the work.");
    await settled(host);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.goto(server.launch());
    await page.locator('nav button.trajectory[data-name="Mira"]').click();
    const log = page.locator(".log");
    await log.getByText("Recent Quasar marker.", { exact: true }).waitFor();
    assert.equal(
      await log.getByText("Start the work.", { exact: true }).count(),
      0,
      "old entry is outside the loaded page",
    );
    await page.keyboard.press("ControlOrMeta+f");
    const field = page.getByRole("searchbox", { name: "Find in this record" });
    await field.fill("Quasar");
    const status = page.locator(".record-find-count");
    await status.getByText("1 of 3", { exact: true }).waitFor();
    await log.locator("article.entry.highlight").getByText("Recent Quasar marker.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next match" }).click();
    await status.getByText("2 of 3", { exact: true }).waitFor();
    // Both the old command and its recorded result match, newest result first.
    await log.locator('pre[data-stream="stdout"] .ln.picked[data-n="2"]', { hasText: "old Quasar marker" }).waitFor();
    await page.getByRole("button", { name: "Previous match" }).click();
    await status.getByText("1 of 3", { exact: true }).waitFor();
    await log.locator("article.entry.highlight").getByText("Recent Quasar marker.", { exact: true }).waitFor();
    await field.fill("Obscura");
    await status.getByText("1 of 1", { exact: true }).waitFor();
    await log
      .locator("article.entry.highlight details.thinking[open]")
      .getByText("Consider the Obscura marker.", { exact: true })
      .waitFor();
    await field.fill("no-such-phrase-unlikely");
    await status.getByText("No matches", { exact: true }).waitFor();
    await field.press("Escape");
    await page.getByRole("button", { name: /^Find/ }).waitFor();
  } finally {
    await browser.close();
    await host.stop();
    await server.close();
  }
});
