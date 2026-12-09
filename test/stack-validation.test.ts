import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { validateNativeContext } from "../extensions/context.ts";
import { stackError } from "../src/stack.ts";
import { estimateStackTokens } from "../src/stack-validation.ts";

const system = { role: "system", content: "system", timestamp: 1 } as const;
const user = { role: "user", content: "user", timestamp: 1 } as const;
const call = fauxToolCall("tool", { value: 1 });
const assistant = fauxAssistantMessage(call);
const result = {
  role: "toolResult" as const,
  content: [{ type: "text" as const, text: "result" }],
  toolCallId: call.id,
  toolName: call.name,
  isError: false,
  timestamp: 1,
};
const budget = 100_000;

test("host and native validators agree on common message shapes", () => {
  const valid = [system, user, assistant, result];
  assert.equal(stackError(valid, budget), undefined);
  validateNativeContext(valid);
  const invalid: [unknown, RegExp, RegExp][] = [
    [null, /JSON array/, /leading system/],
    [[], /first message/, /leading system/],
    [[system, { ...user, content: [{ type: "text", text: 3 }] }], /string text/, /Invalid text/],
    [[system, { ...user, content: [{ type: "image", mimeType: "image/png" }] }], /string data/, /Invalid image/],
    [[system, { ...assistant, content: [{ type: "thinking" }] }], /string thinking/, /Invalid thinking/],
    [[system, { ...assistant, content: [{ ...call, arguments: [] }] }], /arguments object/, /Invalid tool call/],
    [[system, result], /answer a toolCall earlier/, /Orphan/],
  ];
  for (const [messages, hostError, nativeError] of invalid) {
    assert.match(stackError(messages, budget) ?? "", hostError);
    assert.throws(() => validateNativeContext(messages), nativeError);
  }
});

test("native validation retains stricter history and content policies than host edits", () => {
  const cases: [unknown[], RegExp][] = [
    [[system, system], /Only the native leading system/],
    [[system, { role: "user", content: "missing timestamp" }], /Invalid message/],
    [[system, assistant], /missing one or more results/],
    [[system, assistant, result, result], /Orphan, duplicate/],
    [[system, assistant, { ...result, toolName: "other" }], /mismatched/],
    [[system, assistant, result, assistant, result], /Duplicate tool call ID/],
    [[system, { ...user, content: [{ type: "image", mimeType: "image/png", data: "not base64" }] }], /Invalid base64/],
  ];
  for (const [messages, nativeError] of cases) {
    assert.equal(stackError(messages, budget), undefined);
    assert.throws(() => validateNativeContext(messages), nativeError);
  }
  assert.throws(() => validateNativeContext([system, assistant, result], undefined, [system]), /cannot be fabricated/);
  assert.throws(() => validateNativeContext([{ ...system, content: "changed" }], undefined, [system]), /read-only/);
});

test("same token estimate, different window allowances", () => {
  const messages: Message[] = [system, user];
  // Each message is rounded independently: ceil(6/4) + ceil(4/4).
  const tokens = estimateStackTokens(messages);
  assert.equal(tokens, 3);
  assert.equal(stackError(messages, tokens), undefined);
  assert.match(stackError(messages, tokens - 1) ?? "", /over the model's context window/);
  const ctx = (contextWindow: number) => ({ model: { contextWindow } }) as ExtensionContext;
  validateNativeContext(messages, ctx(tokens + 512));
  assert.throws(() => validateNativeContext(messages, ctx(tokens + 511)), /plus readings allowance/);
});
