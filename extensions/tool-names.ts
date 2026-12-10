import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { operationAliases } from "../src/core/operation-names.ts";

/** Register compatibility aliases as active calls without advertising them in provider requests. */
export function registerNamedTool<P extends TSchema, D>(pi: ExtensionAPI, tool: ToolDefinition<P, D>): void {
  pi.registerTool(tool);
  for (const [legacy, canonical] of Object.entries(operationAliases)) {
    if (canonical === tool.name)
      pi.registerTool({ ...tool, name: legacy, prepareLoadout: () => ({ hiddenDeclarations: [legacy] }) });
  }
}
