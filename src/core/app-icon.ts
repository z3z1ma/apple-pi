// Only geometry, never markup, URLs or styles. The shell supplies the viewport
// and ink. Cap even well-formed paths: metadata also travels in host events.
export function iconPath(icon: string | undefined) {
  if (!icon?.startsWith("path:") || icon.length > 4101) return;
  const path = icon.slice(5);
  return /^[Mm][ ,.0-9+-][MmZzLlHhVvCcSsQqTtAa ,.0-9+-]*$/.test(path) ? path : undefined;
}
