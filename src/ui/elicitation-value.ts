import type { ElicitationField } from "../core/elicitation.ts";

export function displayElicitationValue(field: ElicitationField, value: string | string[] | number | boolean) {
  const label = (v: string) =>
    "options" in field ? (field.options.find((option) => option.value === v)?.label ?? v) : v;
  if (Array.isArray(value))
    return value.length ? value.map(label).join(field.kind === "ranked_choice" ? " → " : ", ") : "None";
  return typeof value === "string" ? label(value) : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}
