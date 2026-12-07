import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { installContext } from "./context.ts";
import { installForeground, installPeerTools, setInstaller, type PeerOptions } from "./peers.ts";
import { installReadings } from "./readings.ts";
import { profileProblem } from "./profile.ts";

// Every agent, foreground or peer, gets the same stack: editable context, then readings
// (request-only, applied after context), then the peer tools and identity.
setInstaller((pi, current) => {
  installContext(pi);
  installReadings(pi);
  installPeerTools(pi, current);
});

export function createApplePi(options: PeerOptions = {}): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    pi.on("session_start", (_event, ctx) => {
      const problem = profileProblem(pi, ctx);
      if (problem && ctx.hasUI) ctx.ui.notify(problem, "warning");
    });
    pi.registerCommand("apple-pi", {
      description: "Show the native Apple Pi profile status",
      handler: async (_args, ctx) => {
        ctx.ui.notify(profileProblem(pi, ctx) ?? "Apple Pi native profile active.", "info");
      },
    });
    const current = installForeground(pi, options);
    installContext(pi);
    installReadings(pi);
    installPeerTools(pi, current);
  };
}

export default createApplePi();
