import assert from "node:assert/strict";
import { test } from "node:test";

sessionStorage.setItem("apple-pi-token", "test-token");
const api = await import("../src/ui/api.ts");

// Advance all promise/stream jobs without waiting for a wall-clock reconnect delay.
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
function connection() {
  let writer!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        writer = controller;
      },
      cancel() {
        cancelled = true;
      },
    }),
  );
  return {
    response,
    event(value: unknown) {
      writer.enqueue(new TextEncoder().encode(`${JSON.stringify(value)}\n`));
    },
    end() {
      writer.close();
    },
    fail() {
      writer.error(new Error("connection lost"));
    },
    get cancelled() {
      return cancelled;
    },
  };
}

test("path subscriptions retry after a failed open and EOF, refresh on open, and cancel obsolete retries", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: { path: string; signal: AbortSignal; stream: ReturnType<typeof connection> }[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    const stream = connection();
    requests.push({ path, signal: init.signal!, stream });
    if (requests.length === 1) throw new Error("offline");
    return stream.response;
  });
  let calls = 0;
  const listener = () => {
    calls++;
  };
  const flat = api.watchPath("/notes", false, listener);
  const deep = api.watchPath("/notes", true, listener);
  try {
    await settled();
    assert.equal(requests.length, 1);
    assert.equal(calls, 0);
    t.mock.timers.tick(1000);
    await settled();
    assert.equal(requests.length, 2);
    assert.match(requests[1]!.path, /flat=.*&deep=/);
    assert.equal(calls, 1, "refresh once after opening the watch");
    requests[1]!.stream.event({ path: "/notes" });
    await settled();
    assert.equal(calls, 2, "one notification per listener per event");
    requests[1]!.stream.end();
    await settled();
    t.mock.timers.tick(1000);
    await settled();
    assert.equal(calls, 3, "refresh after EOF catches changes missed offline");
    requests[2]!.stream.fail();
    await settled();
    flat();
    deep();
    await settled();
    t.mock.timers.tick(1000);
    await settled();
    assert.equal(requests.length, 3, "last unsubscribe cancels a pending retry");
  } finally {
    flat();
    deep();
    await settled();
  }
});

test("view subscriptions hand over live sources, discard superseded streams, and retry with current snapshots", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: { views: string[]; signal: AbortSignal; stream: ReturnType<typeof connection>; open: () => void }[] =
    [];
  t.mock.method(globalThis, "fetch", (_path: string, init: RequestInit) => {
    const stream = connection();
    return new Promise<Response>((resolve) =>
      requests.push({
        views: JSON.parse(init.body as string).views,
        signal: init.signal!,
        stream,
        open: () => resolve(stream.response),
      }),
    );
  });
  const values: unknown[] = [];
  const event = (value: number) => ({ view: "A", name: "n", value });
  const off = api.showView("A", (e) => values.push(e));
  const extra = api.showView("B", () => {});
  let third = () => {};
  let late = () => {};
  try {
    await settled();
    assert.deepEqual(requests[0]!.views, ["A", "B"]);
    requests[0]!.open();
    requests[0]!.stream.event(event(1));
    await settled();
    assert.deepEqual(values, [event(1)]);
    const cached: unknown[] = [];
    late = api.showView("A", (e) => cached.push(e));
    assert.deepEqual(cached, [event(1)], "new listeners see the latest snapshot");
    extra();
    await settled();
    assert.equal(requests[0]!.signal.aborted, false, "keep shared sources live while opening replacement");
    third = api.showView("C", () => {});
    await settled();
    assert.equal(requests[1]!.signal.aborted, true);
    requests[1]!.open();
    requests[1]!.stream.event(event(99));
    await settled();
    assert.deepEqual(values, [event(1)], "superseded attempt cannot deliver stale events");
    requests[2]!.open();
    requests[2]!.stream.event(event(1));
    requests[2]!.stream.event(event(2));
    await settled();
    assert.equal(requests[0]!.signal.aborted, true);
    assert.equal(requests[0]!.stream.cancelled, true);
    assert.deepEqual(values, [event(1), event(2)], "replayed outcomes are not duplicate notifications");
    requests[2]!.stream.fail();
    await settled();
    t.mock.timers.tick(1000);
    await settled();
    assert.deepEqual(requests[3]!.views, ["A", "C"]);
    requests[3]!.open();
    requests[3]!.stream.event(event(3));
    await settled();
    assert.deepEqual(values, [event(1), event(2), event(3)]);
  } finally {
    off();
    extra();
    third();
    late();
    await settled();
  }
  assert.equal(requests.at(-1)!.signal.aborted, true);
  t.mock.timers.tick(1000);
  await settled();
  assert.equal(requests.length, 4);
});

test("a failed or pending view replacement retains live updates only for still-held registrations", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: { signal: AbortSignal; stream: ReturnType<typeof connection>; open: () => void; fail: () => void }[] =
    [];
  t.mock.method(globalThis, "fetch", (_path: string, init: RequestInit) => {
    const stream = connection();
    return new Promise<Response>((resolve, reject) =>
      requests.push({
        signal: init.signal!,
        stream,
        open: () => resolve(stream.response),
        fail: () => reject(new Error("offline")),
      }),
    );
  });
  const a: unknown[] = [];
  const b: unknown[] = [];
  const event = (view: string, value: number) => ({ view, name: "n", value });
  const offA = api.showView("A", (e) => a.push(e));
  const offB = api.showView("B", () => {});
  let newB = () => {};
  try {
    await settled();
    requests[0]!.open();
    requests[0]!.stream.event(event("A", 1));
    await settled();
    offB();
    newB = api.showView("B", (e) => b.push(e));
    await settled();
    requests[0]!.stream.event(event("A", 2));
    requests[0]!.stream.event(event("B", 99));
    await settled();
    assert.deepEqual(a, [event("A", 1), event("A", 2)]);
    assert.deepEqual(b, [], "old registration cannot deliver to new incarnation of B");
    requests[1]!.fail();
    await settled();
    assert.equal(requests[0]!.signal.aborted, false, "failed replacement retains established stream");
    requests[0]!.stream.event(event("A", 3));
    await settled();
    assert.deepEqual(
      a,
      [1, 2, 3].map((n) => event("A", n)),
    );
    t.mock.timers.tick(1000);
    await settled();
    requests[2]!.open();
    requests[2]!.stream.event(event("A", 3));
    requests[2]!.stream.event(event("B", 4));
    await settled();
    assert.equal(requests[0]!.signal.aborted, true);
    assert.deepEqual(
      a,
      [1, 2, 3].map((n) => event("A", n)),
    );
    assert.deepEqual(b, [event("B", 4)]);
  } finally {
    offA();
    offB();
    newB();
    await settled();
  }
});

test("host subscriptions reset their state baseline, stop on abort or identity refusal; operations remain one shot", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests: string[] = [];
  const bearers: (string | null)[] = [];
  let signedOut = 0;
  api.onSignedOut(() => signedOut++);
  const first = connection();
  const second = connection();
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    requests.push(path);
    bearers.push(new Headers(init.headers).get("authorization"));
    if (path.startsWith("/api/ops/")) throw new Error("offline");
    return requests.length === 1
      ? first.response
      : requests.length === 2
        ? second.response
        : new Response(null, { status: 401 });
  });
  const state = (model: string) => ({ type: "state", state: { model, tasks: [] } });
  const events: unknown[] = [];
  const live: boolean[] = [];
  const controller = new AbortController();
  const watch = api.watchHost(
    (event) => events.push(event),
    (value) => live.push(value),
    controller.signal,
  );
  const mirror: unknown[] = [];
  const off = api.onHostEvent((event) => mirror.push(event));
  try {
    first.event(state("a"));
    first.event({ type: "state", changes: { fields: { model: "b" }, lists: {} } });
    await settled();
    first.end();
    await settled();
    t.mock.timers.tick(1000);
    await settled();
    second.event(state("c"));
    await settled();
    assert.deepEqual(events, [state("a"), state("b"), state("c")]);
    assert.deepEqual(mirror, events);
    assert.deepEqual(live, [true, true, false, true]);
    assert.equal(signedOut, 0, "connection loss alone does not sign out");
    assert.equal(sessionStorage.getItem("apple-pi-token"), "test-token");
    second.end();
    await settled();
    t.mock.timers.tick(1000);
    await watch;
    assert.deepEqual(live, [true, true, false, true, false, false]);
    assert.equal(requests.length, 3);
    assert.equal(signedOut, 1, "a protected 401 invokes the signed-out handler");
    assert.equal(sessionStorage.getItem("apple-pi-token"), null, "401 clears session storage");
    assert.deepEqual(bearers, Array(3).fill("Bearer test-token"));
    await assert.rejects(api.operation("test", {}), /offline/);
    assert.equal(bearers.at(-1), "Bearer null", "subsequent requests no longer carry the old in-memory token");
    t.mock.timers.tick(1000);
    await settled();
    assert.deepEqual(requests, ["/api/events", "/api/events", "/api/events", "/api/ops/test"]);
  } finally {
    controller.abort();
    off();
    api.onSignedOut(() => {});
  }
});
