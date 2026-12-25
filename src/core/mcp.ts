// Server settings and indexes exclude environment values, auth headers and full instructions.
import type { McpServer } from "./tool-results.d.ts";
export type { McpServer };
export const mcpName = /^[a-zA-Z0-9_-]{1,64}$/;
export const mcpEnv = /^(?!APPLE_PI_)[a-z_][a-z0-9_]{0,255}$/i;
export function mcpUrl(input: string) {
  if (input.length > 2048 || !/^https?:\/\//i.test(input) || /[\s\p{Cc}]/u.test(input)) return false;
  const url = URL.parse(input);
  if (!url || url.username || url.password || /[?#\\]/.test(input)) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}
export type McpRequest = { action: "info" } | McpRpc;
export type McpRpc =
  | { action: "tools" | "resources" | "templates" | "prompts" }
  | { action: "call"; name: string; arguments: Record<string, unknown> }
  | { action: "read"; uri: string }
  | { action: "get"; name: string; arguments: Record<string, string> };
export type McpTarget =
  | { transport: "stdio"; command: string; args: string[]; env: string[] }
  | { transport: "http"; url: string; auth: "none" | "oauth" | "bearer"; tokenEnv?: string | undefined };
export type McpConfig = McpServer & McpTarget & { enabled: boolean; project: string | null };
export type McpConnection = McpConfig & {
  revision: string;
  status: "disabled" | "ready" | "connecting" | "connected" | "error" | "sign-in";
  error?: string;
  signedIn?: boolean;
  serverDescription?: string;
  source?: string;
  requiresApproval?: boolean;
  approved?: boolean;
};
export type McpChange =
  | { action: "save"; config: McpConfig; revision: string | null }
  | {
      action: "remove" | "connect" | "disconnect" | "authorize" | "sign-out" | "approve" | "revoke";
      name: string;
      revision: string;
    };
export interface McpSettings {
  connections: McpConnection[];
  problems?: string[];
  authorizationUrl?: string;
}
