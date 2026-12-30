// Picker results cross a sandbox boundary. Validate before display and when saving.
export function validOption(value: unknown, empty = false): value is string {
  if (empty && value === "") return true;
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    value.trim() === value &&
    !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value)
  );
}
