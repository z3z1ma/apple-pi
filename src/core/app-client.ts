import type { workspaceClient } from "./api.ts";
import type { AppBadge, AppMutation, WorkerResult } from "./page-api.d.ts";

// Serialized into pages and workers alongside the workspace client. The host
// supplies identity; no operation here can nominate a different app.
export function appClient(
  fetch: typeof globalThis.fetch,
  json: ReturnType<typeof workspaceClient>["json"],
  changed?: Array<() => void>,
) {
  async function call(action: string, args: object = {}) {
    return json(
      await fetch("/api/apps/self", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...args, action }),
      }),
    );
  }
  const read = (key: string, after?: number | null) => call("read", { key, after });
  const transaction = (transaction: AppMutation[]): Promise<(number | null)[]> => call("transaction", { transaction });
  function watch(
    key: string,
    listener: (value: unknown, revision: number | null) => unknown,
    onError?: (error: unknown) => void,
  ) {
    if (!changed) throw new Error("Use a state trigger instead of watching from a worker.");
    let active = true,
      busy = false,
      again = false,
      revision: number | null | undefined;
    async function update() {
      if (!active) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        do {
          again = false;
          const next = await read(key, revision);
          if (active && !next.unchanged) {
            revision = next.revision;
            await listener(next.value, next.revision);
          }
        } while (active && again);
      } catch (error) {
        if (active) {
          if (!onError) throw error;
          onError(error);
        }
      } finally {
        busy = false;
      }
    }
    changed.push(update);
    void update();
    return () => {
      if (active) {
        active = false;
        changed.splice(changed.indexOf(update), 1);
      }
    };
  }
  const state = {
    get: async (key: string) => (await read(key)).value,
    read: (key: string) => read(key),
    set: async (key: string, value: unknown, expected?: number | null) => {
      if (value === undefined) throw new TypeError("Use remove(key) to delete a value.");
      return (await transaction([{ key, value, expected }]))[0]!;
    },
    remove: async (key: string, expected?: number | null) => {
      await transaction([{ key, remove: true, expected }]);
    },
    transaction,
    watch,
  };
  return {
    app: {
      state,
      setBadge: async (badge: AppBadge | null) => {
        await call("badge", { badge });
      },
      identity: () => call("identity"),
      settings: () => call("settings"),
    },
    worker: {
      run: (data?: unknown): Promise<{ id: number }> => call("run", { data }),
      status: (): Promise<WorkerResult> => call("status"),
    },
  };
}
