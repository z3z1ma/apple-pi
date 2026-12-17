import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { HostEvent } from "../src/browser-contract.ts";
import { createProviderStreams } from "../src/provider-streams.ts";
import { call, say, scriptedProvider, send, settled, startHost, tempDir, until } from "./harness.ts";

function update(delta: string) {
  const message = fauxAssistantMessage(delta, { stopReason: "pending" });
  return {
    type: "message_update",
    message,
    assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta, partial: message },
  } as const;
}

test("previews use fixed windows per trajectory and reconnects see the latest snapshot immediately", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events: HostEvent[] = [];
  const streams = createProviderStreams((event) => events.push(event));
  streams.update("A", update("a"), performance.now());
  t.mock.timers.tick(25);
  const latest = update("🌕");
  const tool = {
    type: "tool_execution_update",
    toolCallId: "id",
    toolName: "bash",
    args: {},
    partialResult: "ok",
  } as const;
  streams.update("A", latest, performance.now());
  streams.update("B", tool, performance.now());
  const a = { type: "partial", trajectory: "A", event: latest };
  const b = { type: "partial", trajectory: "B", event: tool };
  assert.deepEqual(events, []);
  assert.deepEqual(streams.partials(), [a, b]);
  assert.equal(streams.snapshot().pendingPreviews, 2);
  t.mock.timers.tick(15);
  assert.deepEqual(events, [a]);
  streams.update("A", update("old"), performance.now());
  streams.clear("A");
  assert.deepEqual(streams.partials(), [b]);
  t.mock.timers.tick(100);
  assert.deepEqual(events, [a, b]);
  const stats = streams.snapshot();
  assert.equal(stats.updates, 3);
  assert.equal(stats.deltaBytes, 8);
  assert.equal(stats.toolUpdates, 1);
  assert.equal(stats.previews, 2);
  assert.equal(stats.coalesced, 1);
  assert.equal(stats.superseded, 1);
  assert.equal(stats.pendingPreviews, 0);
});

test("preview exceptions are isolated and finishing a stream cancels pending work exactly once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const streams = createProviderStreams(() => {
    throw new Error("subscriber failed");
  });
  streams.update("A", update("first"), performance.now());
  t.mock.timers.tick(100);
  assert.equal(streams.snapshot().previewErrors, 1);
  streams.update("A", update("second"), performance.now());
  streams.finish("A");
  streams.finish("A");
  t.mock.timers.tick(100);
  assert.deepEqual(streams.partials(), []);
  const stats = streams.snapshot();
  assert.equal(stats.previewErrors, 1);
  assert.equal(stats.incomplete, 1);
  assert.equal(stats.active, 0);
  assert.equal(stats.pendingPreviews, 0);
});

test("only disconnect errors count as disconnects, independently of other terminal reasons", () => {
  const streams = createProviderStreams(() => {});
  for (const errorMessage of [
    "Stream disconnected before completion",
    "stream closed before response.completed",
    "invalid request",
  ]) {
    const message = fauxAssistantMessage("", { stopReason: "error", errorMessage });
    streams.boundary("A", { type: "message_start", message });
    streams.boundary("A", { type: "message_end", message });
  }
  streams.boundary("A", { type: "message_end", message: fauxAssistantMessage("", { stopReason: "length" }) });
  streams.finish("A");
  const stats = streams.snapshot();
  assert.equal(stats.error, 3);
  assert.equal(stats.disconnected, 2);
  assert.equal(stats.length, 1);
  assert.equal(stats.incomplete, 0);
});

test("a faux burst preserves every authoritative entry and terminal outcome across tool use", async () => {
  const reply = "all text retained. ".repeat(80);
  const { faux } = scriptedProvider({ Mira: [call("peers", {}), say(reply)] }, { tokenSize: { min: 1, max: 1 } });
  const host = await startHost(tempDir("streams-"), tempDir("streams-work-"), faux);
  const events: HostEvent[] = [];
  host.subscribe((event) => {
    if (event.type !== "state") events.push(event);
  });
  await send(host, "Mira", "go");
  await settled(host);
  const entries = host.entries("Mira");
  assert.deepEqual(
    events.flatMap((event) => (event.type === "entry" ? [event.entry.seq] : [])),
    entries.map(({ seq }) => seq),
  );
  const messages = entries.flatMap(({ entry }) => (entry.type === "message" ? [entry.message] : []));
  assert.deepEqual(
    messages.map((message) => message.role),
    ["system", "assistant", "toolResult", "assistant"],
  );
  const final = messages.at(-1);
  assert(final?.role === "assistant");
  assert.deepEqual(final.content, [{ type: "text", text: reply }]);
  assert.deepEqual(events.at(-1), { type: "partial", trajectory: "Mira", event: null });
  assert.deepEqual(host.partials(), []);
  const stats = host.streamMetrics();
  assert.equal(stats.started, 2);
  assert.equal(stats.toolUse, 1);
  assert.equal(stats.stop, 1);
  assert.equal(stats.incomplete, 0);
  assert.equal(stats.pendingPreviews, 0);
  assert.ok(stats.coalesced > 0);
});

test("Stop during paced faux streaming clears the live preview without a provider failure", async () => {
  const { faux } = scriptedProvider(
    { Mira: [say("long reply ".repeat(100))] },
    { tokensPerSecond: 40, tokenSize: { min: 1, max: 1 } },
  );
  const host = await startHost(tempDir("streams-stop-"), tempDir("streams-work-"), faux);
  await send(host, "Mira", "go");
  await until(() => host.streamMetrics().previews > 0, "first live preview");
  assert.equal(host.partials().length, 1);
  await host.stopTrajectory("Mira");
  await settled(host);
  assert.deepEqual(host.partials(), []);
  const stats = host.streamMetrics();
  assert.equal(stats.aborted, 1);
  assert.equal(stats.error, 0);
  assert.equal(stats.incomplete, 0);
  assert.equal(stats.active, 0);
  assert.equal(stats.pendingPreviews, 0);
});
