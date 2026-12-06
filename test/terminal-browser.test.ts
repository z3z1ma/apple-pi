import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, type Page } from "playwright-core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { serve } from "../src/server.ts";
import { call, humanToken, rows, say, scriptedProvider, startHost, tempDir, textOf, until, type Step } from "./harness.ts";

const pty = (args: (messages: Message[]) => JsonObject) => call("bash", args);
const last = (messages: Message[]) => textOf(messages.filter((message) => message.role === "toolResult").at(-1));
const foregroundOf = (text: string) => Number(/Pass foreground: (\d+)/.exec(text)![1]);
const canary = (tag: string) => `${tag}-${randomBytes(12).toString("hex")}`;

const screen = (page: Page) => page.locator(".xterm-rows").innerText();
const control = (page: Page) => page.locator(".terminal-view .control");
async function screenShows(page: Page, text: string, what: string) {
  await page.locator(".xterm-rows", { hasText: text }).waitFor().catch(async (error) => {
    throw new Error(`${what}: ${error.message}\nscreen:\n${await screen(page)}`);
  });
}
async function type(page: Page, text: string) {
  await page.locator(".xterm-box").click();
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

test("a human shares a host PTY in the browser and does a private step that no record, model or other viewer sees", async () => {
  const stateDir = tempDir("apple-pi-state-");
  const work = tempDir("apple-pi-work-");
  const publicCanary = canary("PUBLIC");
  const privateCanary = canary("PRIVATE");
  let id = "";
  let foreground = 0;
  const scripts: Record<string, Step[]> = {
    Mira: [
      pty(() => ({ terminal: id, command: "" })),
      pty((m) => ((foreground = foregroundOf(last(m))), { terminal: id, foreground, command: "echo agent-typed\n" })),
      pty(() => ({ terminal: id, foreground, command: `read -r -p 'token: ' line; echo "you typed: $line"\n` })),
      pty(() => ({ terminal: id, command: "", private_step: "Enter the test token at the token prompt." })),
      say("waiting for the human"),
      pty(() => ({ terminal: id, command: "" })),
      say("thanks"),
    ],
  };
  const { faux, requests } = scriptedProvider(scripts);
  const host = await startHost(stateDir, work, faux);
  const server = await serve(host, 0, () => {});
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const logs: string[] = [];
  const write = { out: process.stdout.write, err: process.stderr.write };
  process.stdout.write = ((chunk: string, ...rest: any[]) => (logs.push(String(chunk)), write.out.call(process.stdout, chunk, ...rest))) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string, ...rest: any[]) => (logs.push(String(chunk)), write.err.call(process.stderr, chunk, ...rest))) as typeof process.stderr.write;
  const token = await humanToken(server);
  const events = listen(`${server.url}api/events`, token);
  let viewer: ReturnType<typeof listen> | undefined;

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    page.on("dialog", (dialog) => dialog.accept());
    page.on("console", (message) => logs.push(message.text()));
    await page.goto(server.launch());
    await page.getByRole("button", { name: "Open terminal" }).click();
    await control(page).getByText("control: human (this view)").waitFor();
    id = host.state().terminals[0].id;
    assert.equal(await page.locator("form.composer").count(), 0, "a terminal view has no composer: what the human types goes to the terminal");
    await page.locator(".terminal-view", { hasText: `host ${host.state().host.hostname}` }).waitFor();
    viewer = listen(`${server.url}api/terminals/${id}/stream?view=second-viewer`, token);

    await type(page, "echo tick >> ticks.txt\n");
    await until(() => existsSync(join(work, "ticks.txt")), "the typed command to run");
    const cols = await until(() => host.state().terminals[0].cols !== 80 && host.state().terminals[0].cols, "the view to size the PTY");
    await page.setViewportSize({ width: 1300, height: 800 });
    await until(() => host.state().terminals[0].cols > cols, "the resize to reach the PTY");

    await type(page, "sleep 100\n");
    await page.click("text=Send Ctrl-C");
    await type(page, "echo after-$((40 + 2))\n");
    await screenShows(page, "after-42", "the interrupted shell to run the next command");

    // A reload is a new view: it sees the human in control, not itself, until it takes control again.
    await page.reload();
    await control(page).getByText("Control: human", { exact: true }).waitFor();
    await page.click("text=Take control");
    await control(page).getByText("control: human (this view)").waitFor();
    await screenShows(page, "after-42", "the reattached view to show the screen");
    assert.equal(readFileSync(join(work, "ticks.txt"), "utf8"), "tick\n", "reattaching replayed no input");

    // Control: a canary typed in public reaches every place the private canary is later searched for.
    await type(page, `echo ${publicCanary}\n`);
    await page.click("text=Give control back");
    await control(page).getByText("control: free").waitFor();
    await host.send("Mira", `Use terminal ${id}.`);
    await until(() => requests.Mira?.length === 5, "Mira to type and ask for a private step");
    await control(page).getByText("control: Mira").waitFor();
    await screenShows(page, "token:", "Mira's typing to show in the human view");
    assert.ok((await screen(page)).includes("agent-typed"));
    await page.locator(".request", { hasText: "Mira asks for a private step: Enter the test token" }).waitFor();
    await page.reload();
    await screenShows(page, publicCanary, "the reattached view to show public output");

    await page.click("text=Take control");
    await control(page).getByText("control: human (this view)").waitFor();
    await page.click("text=Start private input");
    await page.click("dialog button[value=yes]");
    await control(page).getByText("PRIVATE INPUT ACTIVE").waitFor();
    await type(page, `${privateCanary}\n`);
    await screenShows(page, `you typed: ${privateCanary}`, "the program to echo the private input to the private view");
    await page.click("text=End private input");
    await control(page).getByText("control: human (this view)").waitFor();
    assert.ok(!(await screen(page)).includes(privateCanary), "ending the private step cleared the private view");

    await page.fill("input[name=evidence]", "login complete: ok");
    await page.click("text=Share");
    await until(() => requests.Mira?.length === 7, "the shared evidence to wake Mira, who looks at the terminal again");
    assert.match(JSON.stringify(requests.Mira[5]), /login complete: ok/);
    assert.match(last(requests.Mira[6]), /Foreground: process group/, "after the private step the agent sees the terminal again");
    await page.click("text=Give control back");
    await control(page).getByText("control: Mira").waitFor();
    await page.reload();
    await control(page).getByText("control: Mira").waitFor();
    const reattached = await screen(page);

    // A duplicated tab is another view and gets no private bytes; a private step ends when its view goes away.
    await page.click("text=Take control");
    await page.click("text=Start private input");
    await page.click("dialog button[value=yes]");
    await control(page).getByText("PRIVATE INPUT ACTIVE").waitFor();
    const [duplicate] = await Promise.all([page.waitForEvent("popup"), page.evaluate(() => void window.open(location.href))]);
    await duplicate.getByRole("button", { name: "Take control" }).waitFor();
    await type(page, `echo ${privateCanary}-again\n`);
    await screenShows(page, `${privateCanary}-again`, "the private view to show its own output");
    assert.ok(!(await screen(duplicate)).includes(privateCanary), "the duplicated tab received no private bytes");
    await page.reload();
    await until(() => !host.state().terminals[0].private, "the private step to end with its view");
    assert.deepEqual(rows(stateDir, "SELECT note FROM terminal_events WHERE event = 'private step ended' ORDER BY id DESC LIMIT 1"), [
      ["its view went away; public capture resumed on a cleared screen"],
    ]);
    await control(page).getByText("Control: human", { exact: true }).waitFor();
    for (const view of [page, duplicate]) assert.ok(!(await screen(view)).includes(privateCanary), "no view replays the private step");
    await duplicate.close();
    const checkpointDir = tempDir("apple-pi-checkpoint-");
    await host.checkpoint(checkpointDir);

    const found = (needle: string) => ({
      "provider requests": JSON.stringify(requests).includes(needle),
      "state directory (SQLite and WAL, context.json, transcript.json)": filesContaining(stateDir, needle).length > 0,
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
    assert.deepEqual(found(privateCanary), Object.fromEntries(Object.keys(publicFound).map((key) => [key, false])), "the private canary is nowhere");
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
