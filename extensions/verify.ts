import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { useInstalledEngines, verify } from "../src/verify.ts";
import type { Group } from "./peers.ts";

let enginesInitialized = false;

/** Install the pure formal-engine runner as a native Pi tool for every group member. */
export function installVerify(pi: ExtensionAPI, current: () => { group: Group; name: string } | undefined): void {
  // A peer loads this extension again. Do not prepend the bundled engine paths once per peer.
  if (!enginesInitialized) {
    useInstalledEngines();
    enginesInitialized = true;
  }
  pi.registerTool({
    name: verify.name,
    label: "Verify formal specification",
    description: verify.description,
    parameters: verify.parameters,
    async execute(_toolCallId, params, signal, _onUpdate, _ctx) {
      const me = current();
      if (!me || me.group.closed) throw Error("No live Apple Pi peer group in this session.");
      // In particular, do not spawn an engine when Pi already cancelled this call.
      signal?.throwIfAborted();
      const { text, ...details } = await verify.run(me.group.cwd, params, { ...process.env }, signal);
      return { content: [{ type: "text", text }], details };
    },
  });
}
