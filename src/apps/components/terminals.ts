import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

// Proposed bytes are a single printable line, never terminal control sequences or an implicit Enter.
export const terminalRequest = z.strictObject({
  id: z
    .string()
    .regex(/^[a-f0-9-]{1,36}$/, "a terminal ID or prefix")
    .nullish(),
  cwd: z
    .string()
    .regex(/^(?:\/|[a-z]:[\\/])/i, "expected an absolute path")
    .max(4096)
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
    .optional(),
  input: z
    .string()
    .regex(/^[ -~]{1,512}$/, "1–512 printable ASCII characters, without Enter")
    .optional(),
});

export const terminals = {
  Terminal: {
    props: terminalRequest,
    description:
      "Interactive host PTY. Omit id to choose a live session or start Bash (cwd: absolute directory, default launch project); supply a full ID or unique prefix to follow it. JSON also previews the public screen. HTML shows live facts; the screen, typing, resizing and handoff stay in a host dialog over the app. input offers up to 512 printable ASCII characters for the human to review and insert, never Enter. Nothing starts, types or takes control on render. On return select carries {id} and updates a bound id. The widget returns no screen or keystrokes. For app-driven sessions use applePi.terminal() and render its id.",
    events: ["select"],
    example: { type: "Terminal", props: { input: "git status --short" } },
  },
} satisfies Record<string, ComponentDef>;
