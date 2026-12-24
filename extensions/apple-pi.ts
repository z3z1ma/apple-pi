import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { installContext } from "./context.ts";
import { installForeground, installPeerTools, setInstaller, type PeerOptions } from "./peers.ts";
import { installReadings } from "./readings.ts";
import { profileProblem } from "./profile.ts";
import { installTaskExecution } from "./task-execution.ts";
import { installTasks } from "./tasks.ts";
import { installRecords } from "./records.ts";
import { installHuman } from "./human.ts";

// Every agent, foreground or peer, gets the same stack: editable context, then readings
// (request-only, applied after context), then the peer tools and identity.
const install: Parameters<typeof setInstaller>[0] = (pi, current) => {
  installContext(pi);
  const refreshDiagnostics = installReadings(pi, current);
  installPeerTools(pi, current);
  installTasks(pi, current);
  installTaskExecution(pi, current);
  installRecords(pi, current, refreshDiagnostics);
  installHuman(pi, current);
};
setInstaller(install);

export function createApplePi(options: PeerOptions = {}): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    pi.on("session_start", (_event, ctx) => {
      const problem = profileProblem(pi, ctx);
      if (problem) {
        if (ctx.hasUI) ctx.ui.notify(problem, "warning");
        return;
      }
      // Pi's Bash tool inherits the process PATH, also for local peers. Only
      // expose the checker, not every executable installed with the extension.
      const entry = createRequire(import.meta.url).resolve("everystate");
      const bin = join(dirname(entry), "..", "native", `${process.platform}-${process.arch}`);
      const paths = process.env.PATH?.split(delimiter) ?? [];
      if (!paths.includes(bin)) process.env.PATH = [bin, ...paths].join(delimiter);
    });
    pi.registerCommand("apple-pi", {
      description: "Show the native Apple Pi profile status",
      handler: async (_args, ctx) => {
        ctx.ui.notify(profileProblem(pi, ctx) ?? "Apple Pi native profile active.", "info");
      },
    });
    const current = installForeground(pi, options);
    install(pi, current);
  };
}

export default createApplePi();
