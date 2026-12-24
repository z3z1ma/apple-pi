import { z } from "zod";

export const supervisorSettings = z
  .strictObject({
    enabled: z.boolean(),
    intervalMinutes: z.int().min(0).max(1440),
    outputTokens: z.int().min(0).max(100_000_000),
    warningMinutes: z.int().min(1).max(29),
    limitMinutes: z.int().min(2).max(30),
    settled: z.boolean(),
    model: z.string(),
    effort: z.string(),
  })
  .refine((s) => s.warningMinutes < s.limitMinutes, {
    path: ["warningMinutes"],
    message: "The report warning must come before the review time limit.",
  });
