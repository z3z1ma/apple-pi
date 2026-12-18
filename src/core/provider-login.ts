import type { AuthEvent, AuthPrompt, AuthType } from "@earendil-works/pi-ai";
import { z } from "zod";

export interface ProviderOption {
  id: string;
  name: string;
  stored?: AuthType;
  configured: boolean;
  methods: { type: AuthType; label: string }[];
}

export interface LoginState {
  id: string;
  events: AuthEvent[];
  prompt?: AuthPrompt;
  step: number;
  status: "pending" | "complete" | "failed" | "sync_error";
}

export const loginAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start"), provider: z.string(), method: z.enum(["oauth", "api_key"]) }),
  z.strictObject({ action: z.enum(["poll", "cancel"]), id: z.uuid() }),
  z.strictObject({ action: z.literal("answer"), id: z.uuid(), step: z.int(), value: z.string() }),
]);
export type LoginAction = z.infer<typeof loginAction>;
