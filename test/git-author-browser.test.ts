import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { WorkspaceAttribution } from "../src/core/workspace-attribution.ts";
import { captureWorkspacePatch } from "../src/workspace-changes.ts";
import { call, launchBrowser, say, scriptedProvider, send, serve, settled, startHost, tempDir } from "./harness.ts";

function repo() {
  const cwd = realpathSync(tempDir("git-author-work-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("config", "user.name", "Human Git User");
  git("config", "user.email", "human@example.test");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(cwd, "reader.txt"), "original first\noriginal second\nunchanged context\n");
  writeFileSync(join(cwd, "other.txt"), "original other\n");
  writeFileSync(join(cwd, "background.txt"), "INDEPENDENT-WORKSPACE-CONTEXT\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Before");
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, "reader.txt"), "revised first\nrevised second\nunchanged context\n");
  writeFileSync(join(cwd, "other.txt"), "revised other\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "After");
  return { cwd, revisions: { base, target: git("rev-parse", "HEAD") } };
}

test("Git Ask automatically selects context, forks a normal agent with exact patch evidence, and retains answers", async () => {
  const { cwd, revisions } = repo();
  const answer = "Both revised lines describe a deliberate paired change.";
  const fallback = "I can offer context, but cannot establish who authored this file.";
  let patchRef = "";
  const script = scriptedProvider({
    Mira: [call("link", () => ({ from: "trajectory:Mira", relation: "read", to: patchRef })), say("Ready.")],
    Sol: [
      call("link", { from: "trajectory:Sol", relation: "read", to: `file:${join(cwd, "reader.txt")}` }),
      say("Other context."),
    ],
    "Side-*": [
      call("bash", { command: "cat background.txt" }),
      (messages) => {
        const results = messages.filter((message) => message.role === "toolResult" && message.toolName === "bash");
        assert.match(JSON.stringify(results), /INDEPENDENT-WORKSPACE-CONTEXT/);
        return say(answer)(messages);
      },
      say(fallback),
    ],
  });
  const host = await startHost(tempDir("git-author-state-"), cwd, script.faux);
  const patch = await captureWorkspacePatch(cwd, host.sharedRoot, "revisions", "reader.txt", revisions);
  patchRef = `file:${patch.path}@${patch.revision}`;
  const otherPatch = await captureWorkspacePatch(cwd, host.sharedRoot, "revisions", "other.txt", revisions);
  const otherRef = `file:${otherPatch.path}@${otherPatch.revision}`;
  await send(host, "Mira", "Read the workspace history.");
  await settled(host);
  const source = host.state().trajectories.find((t) => t.name === "Mira")!;
  await host.call(null, "spawn", { name: "Sol", message: "Review the reader path without a captured revision." });
  await settled(host);
  const recent = host.state().trajectories.find((t) => t.name === "Sol")!;
  const server = await serve(host, 0, () => {});
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
  await page.goto(server.launch());
  await page.getByRole("button", { name: "Git changes", exact: true }).click();
  const workspace = page.getByRole("region", { name: "Workspace Git changes" });
  await workspace.getByRole("listbox", { name: "Commit history" }).getByRole("option", { name: /After/ }).click();
  const paths = workspace.getByRole("tree", { name: "Changed file tree" });
  const openReader = () => paths.getByRole("treeitem", { name: /reader.txt/ }).click();
  const openOther = () => paths.getByRole("treeitem", { name: /other.txt/ }).click();
  await openReader();
  const diff = workspace.getByRole("figure", { name: "Changes in reader.txt" });
  await diff.getByRole("button", { name: "new line 1", exact: true }).click();
  await diff.getByRole("button", { name: "new line 2", exact: true }).click({ modifiers: ["Shift"] });
  const attributionResponse = page.waitForResponse((r) => r.url().includes("/api/workspace/changes/attribution?"));
  // Right-click inside the two-line gutter selection: the menu must retain the full range.
  await diff.getByRole("button", { name: "new line 2", exact: true }).click({ button: "right" });
  const menu = page.locator(".evidence-menu:popover-open");
  await menu.getByRole("menuitem", { name: /^Ask/ }).click();
  const panel = workspace.getByRole("region", { name: "Ask", exact: true });
  await panel.getByText("reader.txt · new lines 1–2").waitFor();
  const attribution = (await (await attributionResponse).json()) as WorkspaceAttribution;
  assert.equal(attribution.revision, patch.revision);
  assert.equal(attribution.scope, "lines");
  assert.deepEqual(
    attribution.candidates.map((candidate) => candidate.agentName),
    ["Mira", "Sol"],
  );
  const evidence = attribution.candidates[0]!.evidence[0]!;
  assert.equal(evidence.kind, "revision-link");
  assert.ok(host.entries(source.id).some((row) => evidence.ref === `entry:${source.id}/${row.entry.id}`));
  assert.equal(attribution.recommended?.agentId, source.id);
  assert.equal(attribution.recommended.kind, "evidence");
  assert.equal(attribution.recommended.ambiguous, false);
  await panel.getByText("Asking Mira · Best match", { exact: true }).waitFor();
  assert.equal(
    await panel.getByRole("button", { name: "Choose an agent" }).count(),
    0,
    "no recipient selection required",
  );
  const evidenceSummary = panel.getByText("2 possible agents · evidence and limitations", { exact: true });
  assert.equal(await evidenceSummary.locator("..").getAttribute("open"), null, "evidence starts collapsed");
  await panel.getByRole("textbox", { name: "Question", exact: true }).waitFor();
  await evidenceSummary.click();
  await panel
    .getByText(/references exact captured content; its author may have read, not written/)
    .first()
    .waitFor();
  await panel.getByText(/Git line authors \(commit metadata, not agent identity\)/).waitFor();
  await panel.getByText(/Human Git User/).waitFor();
  await panel.getByRole("button", { name: "Evidence", exact: true }).waitFor();
  await panel.getByText("Selected code", { exact: true }).click();
  const quote = "+revised first\n+revised second";
  assert.equal(await panel.locator("pre").textContent(), quote);
  const submit = panel.getByRole("button", { name: "Ask", exact: true });
  assert.ok(await submit.isDisabled(), "no question submitted implicitly");
  await page.setViewportSize({ width: 390, height: 760 });
  await workspace.locator(".split-panes[data-stacked]").waitFor();
  const frame = await panel.boundingBox();
  const action = await submit.boundingBox();
  assert.ok(
    frame && action && action.y >= frame.y && action.y + action.height <= frame.y + frame.height,
    "Ask stays visible above the diff with evidence expanded on a phone",
  );
  await page.setViewportSize({ width: 1800, height: 1000 });
  await panel
    .getByRole("textbox", { name: "Question", exact: true })
    .fill("Why were these two lines revised together?");
  const posted = page.waitForResponse((r) => r.url().endsWith("/api/tools/fork"));
  await submit.click();
  const post = await posted;
  assert.equal(post.status(), 200, await post.text());
  const branch = (await post.json()) as { id: string; name: string; entry: string };
  const params = post.request().postDataJSON() as {
    from: string;
    entry: string;
    message: string;
    refs: string[];
    sideThread: boolean;
  };
  assert.equal(params.from, source.id);
  assert.equal(params.entry, attribution.recommended.entry);
  assert.equal(branch.entry, attribution.recommended.entry);
  assert.equal(params.sideThread, true);
  await panel.getByText(answer, { exact: true }).waitFor();
  await settled(host);
  const agent = host.state().trajectories.find((t) => t.id === branch.id)!;
  assert.equal(agent.sideThread, true);
  assert.equal(agent.parent, source.name);
  assert.equal(agent.state, "idle");
  assert.equal(agent.parent_seq, host.entries(source.id).find((row) => row.entry.id === branch.entry)!.seq);
  assert.match(JSON.stringify(host.entries(branch.id)), /INDEPENDENT-WORKSPACE-CONTEXT/);
  assert.match(JSON.stringify(host.entries(branch.id)), /background.txt/);
  const lines = readFileSync(patch.path, "utf8").split("\n");
  const first = lines.indexOf("+revised first") + 1;
  assert.ok(first > 0);
  const selectionRef = `${patchRef}#L${first}-L${first + 1}`;
  assert.deepEqual(params.refs, [patchRef, selectionRef]);
  assert.ok(params.message.includes(`Scope: new lines 1–2\nCaptured evidence: ${selectionRef}`));
  assert.ok(params.message.includes(`Captured lines:\n${quote}`));
  assert.ok(params.message.includes("Why were these two lines revised together?"));

  await panel.getByRole("button", { name: "Close Ask panel" }).click();
  await workspace.getByRole("button", { name: "Questions on this patch · 1" }).waitFor();
  await openOther();
  const otherDiff = workspace.getByRole("figure", { name: "Changes in other.txt" });
  await otherDiff.waitFor();
  assert.equal(await workspace.getByRole("button", { name: /Questions on this patch/ }).count(), 0);
  const fallbackResponse = page.waitForResponse((r) => r.url().includes("/api/workspace/changes/attribution?"));
  await otherDiff.getByRole("button", { name: "Ask", exact: true }).click();
  const fallbackAttribution = (await (await fallbackResponse).json()) as WorkspaceAttribution;
  assert.equal(fallbackAttribution.revision, otherPatch.revision);
  assert.equal(fallbackAttribution.status, "no-match");
  assert.deepEqual(fallbackAttribution.candidates, []);
  assert.equal(fallbackAttribution.recommended?.agentId, recent.id);
  assert.equal(fallbackAttribution.recommended.kind, "fallback");
  assert.equal(fallbackAttribution.recommended.ambiguous, true);
  await panel.getByText("Asking Sol · Contextual fallback", { exact: true }).waitFor();
  const fallbackEvidence = panel.getByText("No agent authorship match · evidence and limitations", { exact: true });
  assert.equal(await fallbackEvidence.locator("..").getAttribute("open"), null);
  await fallbackEvidence.click();
  await panel.getByText(fallbackAttribution.recommended.reason, { exact: false }).waitFor();
  assert.equal(
    await panel.getByRole("button", { name: "Choose an agent" }).count(),
    0,
    "contextual fallback is automatic",
  );
  await panel.getByRole("textbox", { name: "Question", exact: true }).fill("Do you know anything about this change?");
  assert.ok(await submit.isEnabled(), "no-match still permits a side question without a choice");
  const fallbackPosted = page.waitForResponse((r) => r.url().endsWith("/api/tools/fork"));
  await submit.click();
  const fallbackPost = await fallbackPosted;
  assert.equal(fallbackPost.status(), 200, await fallbackPost.text());
  const fallbackBranch = (await fallbackPost.json()) as { id: string; name: string; entry: string };
  const fallbackParams = fallbackPost.request().postDataJSON() as typeof params;
  await panel.getByText(fallback, { exact: true }).waitFor();
  assert.equal(await panel.getByText(answer, { exact: true }).count(), 0);
  await settled(host);
  const fallbackAgent = host.state().trajectories.find((t) => t.id === fallbackBranch.id)!;
  assert.equal(fallbackAgent.sideThread, true);
  assert.equal(fallbackAgent.parent, recent.name);
  assert.equal(fallbackParams.from, recent.id);
  assert.equal(fallbackParams.entry, fallbackAttribution.recommended.entry);
  assert.equal(fallbackBranch.entry, fallbackAttribution.recommended.entry);
  assert.deepEqual(fallbackParams.refs, [otherRef]);
  assert.ok(fallbackParams.message.includes(`Scope: file patch\nCaptured evidence: ${otherRef}`));
  assert.ok(fallbackParams.message.includes(`Captured patch:\n${otherPatch.text}`));
  await openReader();
  await workspace.getByRole("button", { name: "Questions on this patch · 1" }).click();
  await panel.getByText(answer, { exact: true }).waitFor();
  assert.equal(await panel.getByText(fallback, { exact: true }).count(), 0);
  await panel.getByRole("button", { name: "Ask another question…" }).waitFor();
  assert.equal(await panel.getByRole("textbox", { name: "Question", exact: true }).count(), 0);
  await panel.getByRole("button", { name: "Open answer beside" }).waitFor();
  const answerEntry = host
    .entries(branch.id)
    .find(
      (row) =>
        row.seq > agent.parent_seq! &&
        row.entry.type === "message" &&
        row.entry.message.role === "assistant" &&
        JSON.stringify(row.entry.message).includes(answer),
    );
  assert.ok(answerEntry);
  const answerRef = `entry:${branch.id}/${answerEntry.entry.id}`;
  await panel.getByRole("button", { name: "Attach answer", exact: true }).click();
  const composer = page.locator(".composer");
  await composer.locator(`[data-ref="${answerRef}"]`).waitFor();
  await panel.getByRole("button", { name: "Draft answer to agent", exact: true }).click();
  assert.ok((await composer.locator("textarea").inputValue()).includes(answer));
  await composer.locator(`[data-ref="${answerRef}"]`).waitFor();
  await composer.locator(`[data-ref="${patchRef}"]`).waitFor();
  await composer.locator(`[data-ref="${selectionRef}"]`).waitFor();
  assert.deepEqual(
    host
      .state()
      .trajectories.map((t) => t.name)
      .sort(),
    ["Mira", "Sol", branch.name, fallbackBranch.name].sort(),
  );
  assert.equal(host.state().trajectories.find((t) => t.id === source.id)!.last_seq, source.last_seq);
  assert.equal(host.state().trajectories.find((t) => t.id === recent.id)!.last_seq, recent.last_seq);
  assert.equal(script.requests[branch.name]?.length, 2, "reopening retained answers never asks again");
  assert.equal(script.requests[fallbackBranch.name]?.length, 1);
});
