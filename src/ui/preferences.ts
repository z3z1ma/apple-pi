// Browser presentation preferences only. Bad or stale JSON falls back without
// repairing storage on read; a later explicit preference write may replace it.
// Never use this decoder for credentials, unsent drafts or host records.
import { z } from "zod";

export function decodePreference<T>(raw: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (raw === null) return fallback;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export const numberMap = z.record(z.string(), z.number());
export const booleanMap = z.record(z.string(), z.boolean());
export const stringList = z.array(z.string());
export const nullableNumberMap = z.record(z.string(), z.number().nullable());
export const layoutPreference = z.object({
  rail: z.number().optional(),
  panel: z.number().optional(),
  folded: z.boolean().optional(),
  even: z.boolean().optional(),
});
export const readingPlace = z.object({ seq: z.number(), offset: z.number(), follow: z.boolean() });
