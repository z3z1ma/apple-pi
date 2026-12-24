import { readFile } from "node:fs/promises";
import module from "node:module";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

type BunLoader = {
  onResolve(options: { filter: RegExp }, resolve: () => { path: string }): void;
  onLoad(options: { filter: RegExp }, load: () => { contents: string; loader: "ts" }): void;
};
type BunRuntime = { plugin(plugin: { name: string; setup(builder: BunLoader): void }): void };

// Give even stdin a real module base for relative imports and import.meta.url.
// Only supply the entry; the runtime resolves and loads its dependencies normally.
function prepare(filename: string, source: string) {
  const bun = (globalThis as { Bun?: BunRuntime }).Bun;
  if (bun) {
    bun.plugin({
      name: "apple-pi-run",
      setup(builder) {
        const filter = new RegExp(`^${RegExp.escape(filename)}$`);
        builder.onResolve({ filter }, () => ({ path: filename }));
        builder.onLoad({ filter }, () => ({ contents: source, loader: "ts" }));
      },
    });
    return { entry: filename, hooks: undefined };
  }
  const entry = pathToFileURL(filename).href;
  const hooks = module.registerHooks({
    resolve(id, context, next) {
      return id === entry ? { url: entry, shortCircuit: true } : next(id, context);
    },
    load(url, context, next) {
      return url === entry ? { format: "module-typescript", source, shortCircuit: true } : next(url, context);
    },
  });
  return { entry, hooks };
}

export async function runProgram([file = "-", ...args]: string[], pi: unknown): Promise<void> {
  const stdin = file === "-";
  const filename = resolve(stdin ? "[stdin].mts" : file);
  const source = stdin ? await text(process.stdin) : await readFile(filename, "utf8");
  process.argv.splice(1, process.argv.length - 1, stdin ? "-" : filename, ...args);
  Object.assign(globalThis, { pi });
  const { entry, hooks } = prepare(filename, source);
  try {
    await import(entry);
  } finally {
    hooks?.deregister();
  }
}
