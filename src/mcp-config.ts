import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { mcpName, mcpUrl, mcpEnv, type McpChange, type McpRequest } from "./core/mcp.ts";
import { refuse } from "./server-http.ts";

const name = z.string().regex(mcpName);
const line = z
  .string()
  .max(4096)
  .regex(/^[^\p{Cc}]+$/u);
const env = z.string().regex(mcpEnv);
const common = {
  name,
  description: z
    .string()
    .max(240)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u),
  enabled: z.boolean(),
  project: line
    .refine(isAbsolute)
    .transform((s) => resolve(s))
    .nullable(),
};
export const managedConfig = z.discriminatedUnion("transport", [
  z.strictObject({
    ...common,
    transport: z.literal("stdio"),
    command: line.refine((s) => s.trim().length > 0),
    args: z
      .array(
        z
          .string()
          .max(4096)
          .refine((s) => !s.includes("\0")),
      )
      .max(128),
    env: z.array(env).max(64),
  }),
  z
    .strictObject({
      ...common,
      transport: z.literal("http"),
      url: line.max(2048).refine(mcpUrl),
      auth: z.enum(["none", "oauth", "bearer"]),
      tokenEnv: env.optional(),
    })
    .refine((c) => (c.auth === "bearer") === (c.tokenEnv !== undefined)),
]);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const changes = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), config: managedConfig, revision: revision.nullable() }),
  z.strictObject({
    action: z.enum(["remove", "connect", "disconnect", "authorize", "sign-out", "approve", "revoke"]),
    name,
    revision,
  }),
]);
const requests = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["info", "tools", "resources", "templates", "prompts"]) }),
  z.strictObject({ action: z.literal("call"), name: line, arguments: z.record(z.string(), z.unknown()) }),
  z.strictObject({ action: z.literal("get"), name: line, arguments: z.record(z.string(), z.string()) }),
  z.strictObject({ action: z.literal("read"), uri: z.string().min(1).max(32768) }),
]);

export function mcpRequest(input: unknown): McpRequest {
  const parsed = requests.safeParse(input);
  if (!parsed.success) return refuse(400, "Invalid MCP request. See apple-pi mcp --help.");
  return parsed.data;
}
export function mcpChange(input: unknown): McpChange {
  const parsed = changes.safeParse(input);
  if (!parsed.success)
    return refuse(400, "Invalid connection settings. Check the server name, target, project and environment names.");
  return parsed.data;
}
