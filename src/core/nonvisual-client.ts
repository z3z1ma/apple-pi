import type { workspaceClient, endpoints } from "./api.ts";
import type { appClient } from "./app-client.ts";

// Serialized into pages and workers. No captures, imports or line comments inside the function.
export function nonvisualClient(
  fetch: typeof globalThis.fetch,
  tools: readonly string[],
  controls: readonly string[],
  client: typeof workspaceClient,
  catalog: typeof endpoints,
  app: typeof appClient,
  changed?: Array<() => void>,
  watch?: (source: object) => void,
) {
  const { api, json } = client(fetch, catalog);
  async function result(path: string, init: RequestInit) {
    return json(await fetch(path, init), init.signal);
  }

  type Options = Pick<RequestInit, "signal">;
  function operation(path: string) {
    return async (params: unknown = {}, { signal }: Options = {}) =>
      result(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal ?? null,
      });
  }
  function group(path: string, names: readonly string[]) {
    return {
      ...Object.fromEntries(names.map((name) => [name, operation(`/api/${path}/${name}`)])),
      async list({ signal }: Options = {}) {
        const discovery = await result(`/api/${path}`, { signal: signal ?? null });
        return discovery[path];
      },
    };
  }
  const introspect = operation("/api/tools/introspect");
  const readSource = operation("/api/views/read");
  let reads = Promise.resolve();
  async function sql(query: string, params: unknown[] = []) {
    /* One query at a time per document, including when the previous query failed. */
    const args = { query, params: [...params] };
    const pending = reads.then(() => introspect(args));
    reads = pending.then(
      () => {},
      () => {},
    );
    const { rows, columns, error } = await pending;
    if (!Array.isArray(rows) || !Array.isArray(columns))
      throw new Error(error || "The host did not return columns and rows.");
    return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
  }
  async function sourceValue(source: object) {
    if ("file" in source || "files" in source) watch?.(source);
    const result = await readSource({ source });
    if ("error" in result) throw new Error(result.error);
    return result.value;
  }
  return {
    ...app(fetch, json, changed),
    fetch,
    api,
    tools: group("tools", tools),
    controls: group("controls", controls),
    sql,
    file: (file: string, as?: string) => sourceValue({ file, as }),
    files: (files: string, as?: string) => sourceValue({ files, as }),
    run: (run: string, args: unknown[] = [], input?: unknown) => sourceValue({ run, args, input }),
    terminal: (terminal = {}) => sourceValue({ terminal }),
  };
}
