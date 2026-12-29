import { z } from "zod";
import { MAX_ATTACHMENT_BYTES } from "./attachments.ts";

// Inert metadata only. A peer's IDs are never local attachment handles.
export const sharedAttachment = z.strictObject({
  id: z.uuid(),
  name: z
    .string()
    .max(255)
    .regex(/^[^/\\\p{Cc}]+$/u)
    .refine((name) => !!name.trim()),
  mimeType: z
    .string()
    .max(127)
    .regex(/^[\w.+-]+\/[\w.+-]+$/),
  size: z.int().min(0).max(MAX_ATTACHMENT_BYTES),
});
