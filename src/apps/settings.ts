import { z } from "zod";
import type { AppField, AppSchedule, AppSettings, AppSettingsSpec, DayPlan } from "../core/page-api.d.ts";
import { refuse } from "../server-http.ts";

const unique = (items: string[]) => new Set(items).size === items.length;
const day = z.union([
  z.null(),
  z.strictObject({ every: z.int().min(1).max(1440) }),
  z.strictObject({
    times: z
      .array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/))
      .min(1)
      .max(24)
      .refine(unique, "Use distinct times.")
      .transform((times) => times.sort()),
  }),
]);
const schedule = z.strictObject({ weekdays: day, weekends: day });
const caption = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u);
const label = caption.max(80);
const base = {
  key: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
    .refine((key) => !["constructor", "prototype"].includes(key)),
  label,
  description: caption.max(240).optional(),
};
const field = z.discriminatedUnion("type", [
  z.strictObject({ ...base, type: z.literal("boolean"), default: z.boolean() }),
  z.strictObject({ ...base, type: z.literal("text"), default: z.string().max(512) }),
  z.strictObject({ ...base, type: z.literal("number"), default: z.int(), min: z.int(), max: z.int() }),
  z.strictObject({
    ...base,
    type: z.literal("choice"),
    default: z.string(),
    options: z
      .array(z.strictObject({ value: caption.max(64), label }))
      .min(1)
      .max(32)
      .refine((options) => unique(options.map((o) => o.value)), "Use distinct choice values."),
  }),
]);
function accepts(field: AppField, value: unknown): boolean {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean";
    case "text":
      return typeof value === "string" && value.length <= 512;
    case "number":
      return typeof value === "number" && Number.isSafeInteger(value) && value >= field.min && value <= field.max;
    case "choice":
      return field.options.some((option) => option.value === value);
  }
}
const declaration = z.strictObject({
  fields: z
    .array(field)
    .max(24)
    .refine((fields) => unique(fields.map((f) => f.key)), "Use distinct setting keys.")
    .default([]),
  schedule: schedule.optional(),
});
export function settingsSpec(text: string, worker: boolean): AppSettingsSpec {
  if (Buffer.byteLength(text) > 65536) throw new Error("App settings exceed 64 KiB.");
  const { fields, schedule } = declaration.parse(JSON.parse(text));
  if (!schedule && !fields.length) throw new Error("Declare fields or a schedule.");
  if (schedule && !worker) throw new Error("A schedule requires a worker script.");
  for (const f of fields) if (!accepts(f, f.default)) throw new Error(`Invalid default for ${f.key}.`);
  return { fields, ...(schedule && { schedule }) };
}

const saveSettings = z.strictObject({
  expected: z.int().nonnegative(),
  values: z.record(z.string(), z.union([z.string(), z.boolean(), z.int()])),
  schedule: schedule.optional(),
});
export type Preferences = Pick<AppSettings, "revision" | "values" | "schedule">;
export function preferences(spec: AppSettingsSpec, revision: number, input: unknown): Preferences {
  const save = saveSettings.parse(input);
  if (revision !== save.expected) return refuse(409, "App settings changed. Reopen them to see the latest values.");
  if (save.schedule && !spec.schedule && !spec.every) return refuse(400, "This app has no schedule.");
  if (Object.keys(save.values).length !== spec.fields.length) return refuse(400, "Expected the declared settings.");
  for (const f of spec.fields) if (!accepts(f, save.values[f.key])) return refuse(400, `Invalid value for ${f.label}.`);
  return { revision: revision + 1, values: save.values, ...(save.schedule && { schedule: save.schedule }) };
}
// An edit can change a field's options or type. Never carry incompatible
// values forward, or turn a removed clock back on from a saved preference.
export function effective(spec: AppSettingsSpec, saved?: Preferences): AppSettings {
  if (spec.error) return refuse(400, spec.error);
  const values = Object.fromEntries(
    spec.fields.map((f) => {
      const value = saved?.values[f.key];
      return [f.key, accepts(f, value) ? value! : f.default];
    }),
  );
  const schedule = (spec.schedule || spec.every) && (saved?.schedule ?? spec.schedule);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { spec, revision: saved?.revision ?? 0, values, timeZone, ...(schedule && { schedule }) };
}

function* minutes(plan: NonNullable<DayPlan>, start: number) {
  if ("every" in plan) {
    for (let m = Math.ceil(start / plan.every) * plan.every; m < 1440; m += plan.every) yield m;
  } else for (const t of plan.times) yield Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
}
// Construct local clock times, not multiples of 24 hours. Date chooses the
// earlier occurrence of repeated times; discard nonexistent spring hours.
export function nextSlot(plan: AppSchedule, after: number) {
  const now = new Date(after);
  for (let offset = 0; offset <= 8; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    const day = [0, 6].includes(date.getDay()) ? plan.weekends : plan.weekdays;
    if (!day) continue;
    const start = offset ? 0 : now.getHours() * 60 + now.getMinutes() + 1;
    for (const minute of minutes(day, start)) {
      const at = date.setHours(0, minute, 0, 0);
      if (at > after && date.getHours() * 60 + date.getMinutes() === minute) return at;
    }
  }
  return undefined;
}
