// Install plain files, never a second host. Refuse to replace another installation.
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Inbox } from "./inbox.ts";
import { readConfig, assertLocalBinding, type SourceName } from "./config.ts";

const recipe = dirname(fileURLToPath(import.meta.url));
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

export function install(configPath: string, home: string, taskId: string) {
  if (!isAbsolute(configPath) || !isAbsolute(home) || !/^[1-9]\d*$/.test(taskId))
    throw Error("usage: install.ts /path/to/activity.json /actual/triage/home TASK_ID");
  configPath = realpathSync(configPath);
  home = realpathSync(home);
  const config = readConfig(configPath);
  const names = Object.keys(config.sources) as SourceName[];
  const node = process.execPath;
  const args = (script: string, ...rest: string[]) =>
    [node, join(recipe, script), configPath, ...rest].map(quote).join(" ");
  const tokens: Record<string, string> = {
    "@NODE@": node,
    "@RECIPE@": recipe,
    "@CONFIG@": configPath,
    "@TASK_ID@": taskId,
  };
  const view = JSON.parse(readFileSync(join(recipe, "activity.json"), "utf8"), (_k, v) =>
    typeof v === "string" ? v.replace(/@(NODE|RECIPE|CONFIG|TASK_ID)@/g, (s) => tokens[s] ?? s) : v,
  );
  const files: [string, string, number][] = [
    ["instruments/activity.json", JSON.stringify(view, null, 2) + "\n", 0o600],
    [
      "services/inbox-retention",
      `#!/bin/sh\nset -eu\nwhile :; do\n  ${args("retention.mjs")}\n  sleep 3600\ndone\n`,
      0o700,
    ],
    ...names.map((n): [string, string, number] => [
      `services/activity-${n}`,
      `#!/bin/sh\nexec ${args("collect.ts", n)}\n`,
      0o700,
    ]),
  ];
  if (files.some(([f]) => existsSync(join(home, f))))
    throw Error("activity files already installed; stop and remove old wrappers before upgrading");
  // Initialize even when zero feeds are enabled: the very first view read and startup scan must work.
  const inbox = new Inbox(config.inbox);
  try {
    for (const name of names)
      assertLocalBinding(inbox.getSource(config.sources[name].sourceKey), name, config.sources[name]);
  } finally {
    inbox.close();
  }
  const stage = mkdtempSync(join(home, ".install-activity-"));
  try {
    for (const [f, body, mode] of files) writeFileSync(join(stage, basename(f)), body, { mode });
    for (const [f] of files) {
      const dest = join(home, f);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      linkSync(join(stage, basename(f)), dest); // publish a finished file atomically; never overwrite
      console.log(dest);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [configPath, home, taskId, ...extra] = process.argv.slice(2);
  if (configPath === undefined || home === undefined || taskId === undefined || extra.length)
    throw Error("usage: install.ts /path/to/activity.json /actual/triage/home TASK_ID");
  install(configPath, home, taskId);
}
