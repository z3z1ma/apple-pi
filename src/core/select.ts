// Earlier tool calls in context can still use the script spelling. Translate only
// the root before Pi validates it, preserving unknown fields for strict rejection.
export function prepareModelSelect(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input) || "events" in input || "mode" in input) return input;
  const { any, all, ...rest } = input as Record<string, unknown>;
  if (any != null && all != null) throw new Error("Use one select group with optional mode.");
  if (all != null) return { ...rest, events: all, mode: "all" };
  return any == null ? rest : { ...rest, events: any };
}
