// GitHub Reviews is the only bundled page that needs a host script and service.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { githubLogin } from "../core/app-library.ts";
import { refuse } from "../server-http.ts";
import { directory, pending, publish, read, stat, unregister, verified } from "./app-files.ts";
import { revisionOf } from "./history.ts";

const login = z.string().regex(githubLogin);
const mode = z.enum(["demo", "snapshot", "live"]);
export const deskSetup = { mode: mode.optional(), login: login.optional() };
export const deskReceipt = z.strictObject({ instance: z.uuid(), mode, login: login.nullable(), script: z.string() });
type Receipt = z.infer<typeof deskReceipt>;
const service = (r: Receipt, key: string) =>
  Buffer.from(`#!/bin/sh\n# ${key}\nexec node github-reviews/desk.mjs watch ${r.instance}\n`);
const deskLimit = 64 * 1024 * 1024;
function validateDesk(bytes: Buffer, r: Receipt) {
  try {
    const data = JSON.parse(bytes.toString("utf8"));
    if (
      data.instance === r.instance &&
      data.mode === r.mode &&
      data.login === (r.login ?? "pilot") &&
      Array.isArray(data.prs)
    )
      return;
  } catch {
    /* Do not quote private contents in parser diagnostics. */
  }
  refuse(409, "The review data no longer matches this installation. Check github-reviews/desk.json.");
}
const dataFiles = ["writer.sqlite", "writer.sqlite-journal", "desk.json.next", "desk.json"];
function checkDataFiles(dir: string) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = stat(path);
    if (!dataFiles.includes(name) || !info?.isFile() || info.nlink !== 1)
      refuse(409, `Move this unexpected file aside first: ${path}`);
  }
}

// Run the exact reviewed bytes, not a path under workspace control. The
// private result goes through a pipe, never into shell history or host logs.
function node(home: string, args: string[], signal: AbortSignal, script?: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      "node",
      args,
      {
        cwd: home,
        signal,
        timeout: 120000,
        killSignal: "SIGKILL",
        maxBuffer: deskLimit,
        encoding: "buffer",
        windowsHide: true,
      },
      (error, stdout) => {
        if (!error) resolve(stdout);
        else if (!script) reject(Error("GitHub Reviews needs Node.js 26 or newer on the host PATH."));
        else if (error.code === 2) reject(Error("The gh account doesn’t match that login. Check gh on the host."));
        else
          reject(
            Error("Couldn’t read GitHub. Check gh on the host, authentication, organization access and rate limits."),
          );
      },
    );
    child.stdin?.on("error", () => {}).end(script);
  });
}
export function reviewDesk(home: string, script: Buffer) {
  const dir = join(home, "github-reviews");
  const command = join(home, "services", "github-reviews");
  const runtime = join(dir, "desk.mjs");
  const data = join(dir, "desk.json");
  const version = revisionOf(script);
  function inspect(r: Receipt, key: string, polling: boolean) {
    directory(dir);
    const code = verified(runtime, key, r.script);
    const bytes = read(data, key, deskLimit);
    if (bytes) validateDesk(bytes, r);
    const complete = !!bytes && code && (r.mode !== "live" || polling);
    let saved = null;
    if (bytes && !code && !polling && !stat(pending(runtime, key))) {
      checkDataFiles(dir);
      saved = revisionOf(bytes);
    }
    return { complete, saved };
  }
  function configure(setup: z.infer<z.ZodObject<typeof deskSetup>>): Receipt {
    const { mode, login } = setup;
    if (!mode || (mode === "demo") !== !login)
      return refuse(400, "Choose demo, or enter the login used by gh for snapshot or live mode.");
    return { instance: randomUUID(), mode, login: login ?? null, script: version };
  }
  async function prepare(
    setup: Parameters<typeof configure>[0],
    saved: Receipt | null | undefined,
    signal: AbortSignal,
  ) {
    const receipt = saved ? { ...saved, script: version } : configure(setup);
    await node(home, ["-e", "process.exit(parseInt(process.versions.node)<26?1:0)"], signal);
    const bytes = saved
      ? null
      : await node(
          home,
          ["--input-type=module", "-", "prepare", receipt.mode, receipt.login ?? "pilot", receipt.instance],
          signal,
          script,
        );
    if (bytes) validateDesk(bytes, receipt);
    return {
      receipt,
      install(key: string) {
        if (bytes) {
          if (directory(dir)) refuse(409, "Another desk was installed. Refresh the library.");
          publish(data, key, bytes);
        }
        publish(runtime, key, script);
      },
      start(key: string) {
        if (receipt.mode === "live") publish(command, key, service(receipt, key), 0o700);
      },
    };
  }
  return {
    version,
    command,
    inspect,
    prepare,
    destinations() {
      directory(join(home, "services"));
      return [dir, command];
    },
    polling(r: Receipt, key: string) {
      directory(join(home, "services"));
      return verified(command, key, r.mode === "live" ? revisionOf(service(r, key)) : null);
    },
    stop(r: Receipt, key: string) {
      if (r.mode === "live") unregister(command, key, revisionOf(service(r, key)));
    },
    remove(r: Receipt, key: string) {
      unregister(runtime, key, r.script);
      if (stat(data)) return true;
      if (directory(dir)) rmdirSync(dir);
      return false;
    },
    erase() {
      checkDataFiles(dir);
      for (const name of dataFiles) {
        const path = join(dir, name);
        if (stat(path)) unlinkSync(path);
      }
      rmdirSync(dir);
    },
  };
}
