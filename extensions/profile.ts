import { VERSION, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

/** Explicit opt-in profile; never modify the user's settings. */
export function profileProblem(pi: ExtensionAPI, ctx: ExtensionContext): string | undefined {
  if (VERSION !== "1.9.1") return `Apple Pi supports Pi 1.9.1 (found ${VERSION}).`;
  if (ctx.mode !== "tui" && ctx.mode !== "rpc") return "Apple Pi requires interactive TUI or RPC mode.";
  if (!ctx.sessionManager.getSessionFile()) return "Apple Pi requires a persistent Pi session.";
  const settings = pi.getSettings();
  if (settings.compaction?.enabled !== false || settings.cacheWarming !== "off") {
    return 'Apple Pi requires compaction.enabled=false and cacheWarming="off" in Pi settings.';
  }
  return undefined;
}
