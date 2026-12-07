import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { installContext } from "./context.ts";
import { installReadings } from "./readings.ts";
import { profileProblem } from "./profile.ts";

export default function applePi(pi: ExtensionAPI) {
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
  // Readings must be applied after editable context and remain request-only.
  installContext(pi);
  installReadings(pi);
}
