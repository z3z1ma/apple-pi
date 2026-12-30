import type { AppSidebar } from "../../core/page-api.d.ts";
export type FrameRequest = {
  type: "apple-pi:fetch";
  path: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
};
export type FrameCommand = { type: "pull" | "cancel" };
export type FrameReply =
  | { type: "response"; status: number; statusText: string; headers: [string, string][]; body: boolean }
  | { type: "chunk"; bytes: Uint8Array }
  | { type: "end" }
  | { type: "error"; error: string };

// Serialized into the one-line document head by kit.ts. Keep this function self-contained
// (no captures, imports or line comments) and pass manifest data in, never host credentials.
export function frameFetchClient(channel: MessagePort) {
  function exchange(request: FrameRequest, signal: AbortSignal) {
    return new Promise<Response>((resolve, reject) => {
      const { port1: port, port2 } = new MessageChannel();
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
      let pulled: (() => void) | undefined;
      const command = (type: FrameCommand["type"]) => port.postMessage({ type });
      function finish() {
        signal.removeEventListener("abort", abort);
        port.close();
        pulled?.();
      }
      function cancel() {
        command("cancel");
        finish();
      }
      function fail(reason: unknown) {
        cancel();
        stream?.error(reason);
        reject(reason);
      }
      function abort() {
        fail(signal.reason);
      }
      function body() {
        return new ReadableStream<Uint8Array>(
          {
            start(controller) {
              stream = controller;
            },
            pull() {
              return new Promise<void>((resolve) => {
                pulled = resolve;
                command("pull");
              });
            },
            cancel,
          },
          { highWaterMark: 0 },
        );
      }
      signal.addEventListener("abort", abort);
      port.onmessageerror = () => fail(new TypeError("Unreadable host response"));
      port.onmessage = ({ data }: MessageEvent<FrameReply>) => {
        switch (data.type) {
          case "response":
            try {
              resolve(new Response(data.body ? body() : null, data));
              if (!data.body) finish();
            } catch (error) {
              fail(error);
            }
            break;
          case "chunk":
            stream!.enqueue(data.bytes);
            pulled!();
            break;
          case "end":
            stream!.close();
            finish();
            break;
          case "error":
            fail(new TypeError(data.error));
            break;
        }
      };
      channel.postMessage(request, request.body ? [port2, request.body] : [port2]);
    });
  }

  /* Browsers can report a synthetic Response read failure as a generic TypeError, even on abort. */
  async function read<T>(value: Promise<T>, signal?: AbortSignal | null) {
    try {
      return await value;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  }

  const fetch: typeof window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { signal, headers, method, url: path } = request;
    signal.throwIfAborted();
    headers.delete("authorization");
    headers.delete("proxy-authorization");
    headers.delete("cookie");
    if (!headers.has("accept") && /^\/api\/(tools|controls)(\/|$)/.test(new URL(path).pathname))
      headers.set("accept", "application/json");
    const body = request.body
      ? await read(new Response(request.body.pipeThrough(new TransformStream(), { signal })).arrayBuffer(), signal)
      : null;
    signal.throwIfAborted();
    return exchange({ type: "apple-pi:fetch", method, path, headers: [...headers], body }, signal);
  };

  return fetch;
}

// Validate on both sides of the private port. Neither markup nor callbacks cross it.
export function readSidebar(spec: AppSidebar): AppSidebar | null {
  const text = (x: unknown) => typeof x === "string" && x.length <= 256 && !!x.trim();
  if (!Array.isArray(spec?.sections) || spec.sections.length > 32) return null;
  const ids = new Set<string>();
  const sections: AppSidebar["sections"] = [];
  type Section = AppSidebar["sections"][number];
  function readItem(item: Section["items"][number]) {
    if (!text(item?.id) || ids.has(item.id) || !text(item.label)) return null;
    const { id, label, count } = item;
    if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) return null;
    ids.add(id);
    return count === undefined ? { id, label } : { id, label, count };
  }
  function readSection(section: Section): Section | null {
    if (!Array.isArray(section?.items) || section.items.length + ids.size > 500) return null;
    if (section.title !== undefined && !text(section.title)) return null;
    const items: Section["items"] = [];
    for (const input of section.items) {
      const item = readItem(input);
      if (!item) return null;
      items.push(item);
    }
    return section.title === undefined ? { items } : { title: section.title, items };
  }
  for (const input of spec.sections) {
    const section = readSection(input);
    if (!section) return null;
    if (section.items.length) sections.push(section);
  }
  if (spec.selected === undefined) return { sections };
  return ids.has(spec.selected) ? { sections, selected: spec.selected } : null;
}

export function sidebarClient(channel: MessagePort, read: typeof readSidebar) {
  let generation = 0;
  let visible = false;
  let notify: ((visible: boolean) => void) | undefined;
  let select: ((id: string) => unknown) | undefined;
  channel.addEventListener("message", ({ data }) => {
    if (data?.type === "apple-pi:sidebar-visible" && data.visible !== visible) {
      visible = data.visible;
      notify?.(visible);
    }
    if (data?.type === "apple-pi:select" && data.generation === generation) select?.(data.id);
  });
  return (spec: AppSidebar, callback: (id: string) => unknown, visibility?: (visible: boolean) => void) => {
    const list = read(spec);
    if (!list || typeof callback !== "function" || (visibility !== undefined && typeof visibility !== "function"))
      throw new TypeError("Invalid applePi.app.sidebar list or callback");
    const next = generation + 1;
    channel.postMessage({ type: "apple-pi:sidebar", generation: next, spec: list });
    generation = next;
    select = callback;
    notify = visibility;
    queueMicrotask(() => {
      if (next === generation) notify?.(visible);
    });
    return () => {
      if (next !== generation) return;
      generation++;
      select = undefined;
      notify = undefined;
      channel.postMessage({ type: "apple-pi:sidebar", spec: null });
      if (visible) visibility?.(false);
    };
  };
}

/* Discovery runs in the already-open page. Its private reply port lives for a single click. */
export function settingsClient(
  channel: MessagePort,
  read: () => Promise<import("../../core/page-api.d.ts").AppSettings>,
) {
  type Settings = Awaited<ReturnType<typeof read>>;
  type Load = Parameters<import("../../core/page-api.d.ts").PageKit["app"]["options"]>[1];
  const providers = new Map<string, Load>();
  const listeners = new Set<(settings: Settings) => unknown>();
  let revision = -1;
  let initial: Promise<Settings> | undefined;
  function settings() {
    if (revision >= 0) return read();
    return (initial ??= read()
      .then((result) => {
        revision = result.revision;
        return result;
      })
      .finally(() => {
        initial = undefined;
      }));
  }
  async function update() {
    if (!listeners.size) return;
    if (initial) await initial.catch(() => {});
    const result = await read();
    if (result.revision <= revision) return;
    revision = result.revision;
    listeners.forEach((listener) => listener(result));
  }
  channel.addEventListener("message", async ({ data, ports }) => {
    if (data?.type === "apple-pi:settings") return update();
    const reply = ports[0];
    if (data?.type !== "apple-pi:options" || !reply) return;
    try {
      const provider = providers.get(data.key);
      if (!provider) throw Error("This option isn’t available in the open app.");
      reply.postMessage({ options: await provider(data.values) });
    } catch (error) {
      reply.postMessage({ error: String(error instanceof Error ? error.message : error).slice(0, 512) });
    } finally {
      reply.close();
    }
  });
  return {
    settings,
    options(key: string, load: Load) {
      providers.set(key, load);
      return () => {
        if (providers.get(key) === load) providers.delete(key);
      };
    },
    onSettings(listener: (settings: Settings) => unknown) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
