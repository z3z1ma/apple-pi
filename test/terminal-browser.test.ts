import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { quoteShellArgument } from "../src/core/shell-quote.ts";
import { type Page } from "playwright-core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import {
  call,
  humanToken,
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  startHost,
  type Step,
  tempDir,
  textOf as resultText,
  until,
} from "./harness.ts";

const pty = (args: (messages: Message[]) => JsonObject) => call("terminal", args);
const last = (messages: Message[]) => resultText(messages.filter((message) => message.role === "toolResult").at(-1));
const canary = (tag: string) => `${tag}-${randomBytes(12).toString("hex")}`;

const screen = (page: Page) => page.locator(".xterm-rows").innerText();
const control = (page: Page) => page.locator(".terminal-view .term-bar .control");
const takeControl = (page: Page) => page.locator(".term-bar").getByRole("button", { name: "Take control" }).click();
const textOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .allInnerTexts()
    .then((texts) => texts.join("\n"));
async function screenShows(page: Page, text: string | RegExp, what: string) {
  await page
    .locator(".xterm-rows", { hasText: text })
    .waitFor()
    .catch(async (error) => {
      throw new Error(`${what}: ${error.message}\nscreen:\n${await screen(page)}`);
    });
}
async function selectScreen(page: Page) {
  const box = (await page.locator(".xterm-screen").boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 5 });
  await page.mouse.up();
}
async function type(page: Page, text: string) {
  await page.locator(".xterm-box").click();
  await page.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type(text);
}

// Every byte of every file under dir, as text, with the paths that contain needle.
function filesContaining(dir: string, needle: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile() && readFileSync(path).includes(needle));
}

// Collects every byte a second viewer receives on a stream until aborted.
function listen(url: string, token: string) {
  const seen = { text: "" };
  const abort = new AbortController();
  fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: abort.signal })
    .then(async (response) => {
      for await (const chunk of response.body!) seen.text += Buffer.from(chunk).toString();
    })
    .catch(() => {});
  return { seen, stop: () => abort.abort() };
}

test("a human shares a host PTY in the browser; what they do while they hold it no record, model or other viewer sees", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const publicCanary = canary("PUBLIC");
  const privateCanary = canary("PRIVATE");
  let id = "";
  const scripts: Record<string, Step[]> = {
    Mira: [
      pty(() => ({ id, input: `echo ${publicCanary}\n` })),
      pty(() => ({ id, input: `read -r -p 'token: ' line; echo "you typed: $line"\n` })),
      call("send", () => ({
        request: "human",
        message: `Enter the test token at the token prompt in terminal ${id}.`,
      })),
      say("waiting for the human"),
      pty(() => ({ id, input: "echo quoted-$((1 + 1))\n" })),
      say("thanks"),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const logs: string[] = [];
  // Save the original methods for restoration in finally; invocation below supplies their receivers.
  // oxlint-disable-next-line typescript/unbound-method
  const write = { out: process.stdout.write, err: process.stderr.write };
  process.stdout.write = ((chunk: string, ...rest: any[]) => (
    logs.push(String(chunk)),
    write.out.call(process.stdout, chunk, ...rest)
  )) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string, ...rest: any[]) => (
    logs.push(String(chunk)),
    write.err.call(process.stderr, chunk, ...rest)
  )) as typeof process.stderr.write;
  const token = await humanToken(server);
  const events = listen(`${server.url}api/events`, token);
  let viewer: ReturnType<typeof listen> | undefined;

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    page.on("dialog", (dialog) => dialog.accept());
    page.on("console", (message) => logs.push(message.text()));
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Open terminal or browser" }).click();
    await page.getByRole("menuitem", { name: "Open terminal", exact: true }).click();
    await control(page).getByText("You control this terminal").waitFor();
    await page.locator(".banner", { hasText: "Not recorded · not sent to agents · not shown in other tabs" }).waitFor();
    id = host.state().terminals[0]!.id;
    assert.equal(
      await page.locator("form.composer").count(),
      0,
      "a terminal view has no composer: what the human types goes to the terminal",
    );
    await page.locator(".terminal-view", { hasText: `host ${host.state().host.hostname}` }).waitFor();
    viewer = listen(`${server.url}api/terminals/${id}/stream?view=second-viewer`, token);

    // Control is granted before the interactive shell necessarily reaches its first prompt.
    await screenShows(page, /bash-\d+(?:\.\d+)*\$/, "the interactive shell to be ready");
    await type(page, `echo tick >> ${quoteShellArgument(join(work, "ticks.txt"))}\n`);
    await until(() => existsSync(join(work, "ticks.txt")), "the typed command to run").catch(async (error) => {
      throw new Error(`${error.message}\nscreen:\n${await screen(page)}`);
    });
    const cols = await until(
      () => host.state().terminals[0]!.cols !== 80 && host.state().terminals[0]!.cols,
      "the view to size the PTY",
    );
    await page.setViewportSize({ width: 1300, height: 800 });
    await until(() => host.state().terminals[0]!.cols > cols, "the resize to reach the PTY");

    await page.setViewportSize({ width: 320, height: 560 });
    const release = page.getByRole("button", { name: "Give control back", exact: true });
    const releaseBounds = (await release.boundingBox())!;
    assert.ok(releaseBounds.x >= 0 && releaseBounds.x + releaseBounds.width <= 320, "control stays in the pane");
    assert.ok(
      await page.locator(".terminal-view").evaluate((element) => element.scrollWidth <= element.clientWidth),
      "the terminal fits without a horizontal page scroll",
    );
    await page.setViewportSize({ width: 1300, height: 800 });

    await type(page, "sleep 100\n");
    await page.click("text=Send Ctrl-C");
    await type(page, "echo after-$((40 + 2))\n");
    await screenShows(page, "after-42", "the interrupted shell to run the next command");

    // A reload is a new view: it sees the human in control, not itself, until it takes control again.
    await page.reload();
    await control(page).getByText("You control it in another tab").waitFor();
    await page.locator(".banner", { hasText: "Private input in another tab" }).waitFor();
    await page.setViewportSize({ width: 320, height: 560 });
    const take = (await page.getByRole("button", { name: "Take control" }).boundingBox())!;
    const grid = (await page.locator(".xterm-box").boundingBox())!;
    assert.ok(take.y + take.height <= grid.y, "the hand-off control never covers the terminal grid");
    await page.setViewportSize({ width: 1300, height: 800 });
    await takeControl(page);
    await control(page).getByText("You control this terminal").waitFor();
    await screenShows(page, "after-42", "the view that takes control to show the screen");
    assert.equal(readFileSync(join(work, "ticks.txt"), "utf8"), "tick\n", "reattaching replayed no input");

    await page.click("text=Give control back");
    await control(page).getByText("Nobody controls").waitFor();
    assert.ok(!(await screen(page)).includes("after-42"), "giving control back cleared the screen");
    await send(host, "Mira", `Use terminal ${id}.`);
    await until(() => requests.Mira?.length === 4, "Mira to type and ask the human");
    await control(page).getByText("Mira controls").waitFor();
    await screenShows(page, "token:", "Mira's typing to show in the human view");
    assert.ok((await screen(page)).includes(publicCanary));
    await page.reload();
    await screenShows(page, publicCanary, "the reattached view to show public output");

    await control(page).getByText("Mira controls").waitFor();
    await takeControl(page);
    await control(page).getByText("You control this terminal").waitFor();
    assert.deepEqual(
      [host.state().terminals[0]!.controller, host.state().terminals[0]!.private],
      ["human", true],
      "Take control gave the human a private hold on the host",
    );
    await type(page, `${privateCanary}\n`);
    await screenShows(page, `you typed: ${privateCanary}`, "the program to echo the private input to the holding view");
    await selectScreen(page);
    assert.equal(
      await page.locator(".quote").count(),
      0,
      "no quote action is offered while the human holds the terminal, even with a selection",
    );
    for (const part of [".control-history", ".term-bar"])
      assert.ok(!(await textOf(page, part)).includes(privateCanary), `${part} shows no private bytes`);

    // A duplicated tab is another view and gets no private bytes.
    const [duplicate] = await Promise.all([
      page.waitForEvent("popup"),
      page.evaluate(() => void window.open(location.href)),
    ]);
    await duplicate.locator(".banner", { hasText: "Private input in another tab" }).waitFor();
    await type(page, `echo ${privateCanary}-again\n`);
    await screenShows(page, `${privateCanary}-again`, "the holding view to show its own output");
    assert.ok(!(await screen(duplicate)).includes(privateCanary), "the duplicated tab received no private bytes");
    assert.ok(
      !(await textOf(duplicate, ".terminal-view")).includes(privateCanary),
      "nothing in the other view shows private bytes",
    );

    await page.getByRole("button", { name: "Give control back to Mira" }).click();
    await control(page).getByText("Mira controls").waitFor();
    for (const view of [page, duplicate]) {
      assert.ok(!(await screen(view)).includes(privateCanary), "no view replays the hold");
      assert.ok(
        !(await textOf(view, ".terminal-view")).includes(privateCanary),
        "nothing in any view shows private bytes after the hold",
      );
    }
    await page.locator(".control-history .private", { hasText: "not recorded" }).first().waitFor();
    assert.match(
      await textOf(page, ".control-history"),
      /Mira \d\d:\d\d:\d\d–\d\d:\d\d:\d\d[\s\S]*you · not recorded \d\d:\d\d:\d\d–\d\d:\d\d:\d\d[\s\S]*Mira \d\d:\d\d:\d\d–now/,
      "the control history shows the hold",
    );

    // The human quotes public screen text into a message; it is marked as copied from the screen, not a host reference.
    await send(host, "Mira", "Done.");
    await until(() => requests.Mira?.length === 6, "Mira to type after the hold");
    assert.ok(
      !last(requests.Mira![5]!).includes("you typed"),
      "the agent's screen after hand-back starts from the hand-back",
    );
    await screenShows(page, "quoted-2", "the public command after the hold");
    await selectScreen(page);
    await page.getByRole("button", { name: "Quote to Mira" }).click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("form.composer textarea")?.value);
    const quoted = await page.locator("form.composer textarea").inputValue();
    assert.match(quoted, /^> .*quoted-2/m);
    assert.ok(quoted.includes(`(screen text from terminal ${id}; not a host record)`));
    assert.ok(!quoted.includes(privateCanary), "the quote holds no private bytes");
    await page.locator("form.composer textarea").fill("");
    await page.goBack();
    await control(page).getByText("Mira controls").waitFor();
    const reattached = await screen(page);
    await duplicate.close();
    const checkpointDir = tempDir("apple-pi-checkpoint-");
    await host.checkpoint(checkpointDir);

    const found = (needle: string) => ({
      "provider requests": JSON.stringify(requests).includes(needle),
      "state directory (SQLite and WAL, context.json, transcript.json, terminal output)":
        filesContaining(stateDir, needle).length > 0,
      checkpoint: filesContaining(checkpointDir, needle).length > 0,
      "second viewer's terminal stream": viewer!.seen.text.includes(needle),
      "shared event stream": events.seen.text.includes(needle),
      logs: logs.join("").includes(needle),
    });
    const publicFound = found(publicCanary);
    assert.deepEqual(
      publicFound,
      { ...Object.fromEntries(Object.keys(publicFound).map((key) => [key, true])), logs: false },
      "the search finds a public canary wherever public terminal output goes; nothing logs terminal output",
    );
    assert.deepEqual(
      found(privateCanary),
      Object.fromEntries(Object.keys(publicFound).map((key) => [key, false])),
      "the private canary is nowhere",
    );
    assert.ok(!reattached.includes(privateCanary), "the reattached view shows no private output");
  } finally {
    process.stdout.write = write.out;
    process.stderr.write = write.err;
    events.stop();
    viewer?.stop();
    await browser.close();
    await host.stop();
    await server.close();
  }
});
