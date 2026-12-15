import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChromePage } from "../src/browser-chrome.ts";
import { input } from "../src/browser-navigation.ts";
import { inputQueue } from "../src/ui/browser-input.ts";

const mouse = (type: string, params = {}) => ({ method: "Input.dispatchMouseEvent", params: { type, ...params } });
const wheel = (deltaY: number, deltaX = 0, extra = {}) =>
  mouse("mouseWheel", { x: 20, y: 10, buttons: 0, modifiers: 0, deltaX, deltaY, ...extra });

test("a trackpad burst behind a slow request preserves distance without delaying a click by a batch of wheel events", async () => {
  const first = Promise.withResolvers<boolean>();
  const calls: unknown[][] = [];
  const emit = inputQueue(async (events) => {
    calls.push(events);
    return calls.length === 1 ? first.promise : true;
  }, new AbortController().signal);
  emit(wheel(1));
  await Promise.resolve();
  for (let i = 0; i < 240; i++) emit(wheel(6, 0.5));
  emit(mouse("mousePressed"));
  emit(mouse("mouseReleased"));
  emit(wheel(4));
  assert.deepEqual(calls, [[wheel(1)]]);
  first.resolve(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [[wheel(1)], [wheel(1440, 120), mouse("mousePressed"), mouse("mouseReleased"), wheel(4)]]);
});

test("wheel merging stops at reversals, target changes, modifiers, buttons and key edges", async () => {
  const calls: unknown[][] = [];
  const emit = inputQueue(async (events) => {
    calls.push(events);
    return true;
  }, new AbortController().signal);
  const events = [
    wheel(1, 1),
    wheel(-1, 1),
    wheel(-1, -1),
    wheel(-1, -1, { x: 21 }),
    wheel(-1, -1, { x: 21, y: 11 }),
    wheel(1, 1, { modifiers: 2 }),
    wheel(1, 1),
    wheel(1, 1, { buttons: 1 }),
    { method: "Input.dispatchKeyEvent", params: { type: "keyDown", key: "a" } },
    wheel(1, 1, { buttons: 1 }),
  ];
  events.forEach(emit);
  await Promise.resolve();
  assert.deepEqual(calls, [events]);
});

test("Chrome gets bounded motion windows separated by click, key and text barriers", async () => {
  const windows: string[][] = [];
  let pending: string[] | undefined;
  const page: ChromePage = {
    send: async (method, params) => {
      if (!pending) {
        pending = [];
        windows.push(pending);
      }
      pending.push(String(params?.type ?? method));
      await Promise.resolve();
      pending = undefined;
    },
    on: () => () => {},
    close: async () => {},
  };
  const motion = [mouse("mouseMoved"), wheel(1)];
  await input(page, [
    ...Array.from({ length: 5 }, () => motion).flat(),
    mouse("mousePressed"),
    ...motion,
    mouse("mouseReleased"),
    { method: "Input.dispatchKeyEvent", params: { type: "keyDown" } },
    { method: "Input.insertText", params: { text: "x" } },
    wheel(2),
  ]);
  const pair = ["mouseMoved", "mouseWheel"];
  assert.deepEqual(windows, [
    [...pair, ...pair, ...pair, ...pair],
    pair,
    ["mousePressed"],
    pair,
    ["mouseReleased"],
    ["keyDown"],
    ["Input.insertText"],
    ["mouseWheel"],
  ]);
  await assert.rejects(input(page, [wheel(1), { method: "invalid", params: {} }]), /Invalid browser input/);
  assert.equal(windows.length, 8, "a malformed batch dispatched nothing");
});
