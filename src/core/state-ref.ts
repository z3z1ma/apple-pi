// State keys are opaque, not paths. Keep slashes readable without normalizing
// segments; escape Markdown punctuation and trailing prose periods as data.
export const validStateKey = (key: string) =>
  key.length <= 200 && !!key.trim() && !key.includes("\0") && key.isWellFormed();

function encodeKey(key: string) {
  return (
    encodeURIComponent(key)
      .replaceAll("%2F", "/")
      .replace(/[!'()*~]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
      .replace(/(?<![a-zA-Z0-9_])_+/g, (run) => "%5F".repeat(run.length))
      // GFM would otherwise turn part of this key into a competing web link.
      .replace(/(?<=www)\./gi, "%2E")
      .replace(/\.+$/, (dots) => "%2E".repeat(dots.length))
  );
}

const positive = (id: number) => Number.isSafeInteger(id) && id > 0;

// Names can change. A trajectory namespace uses its immutable local ID, not a display name.
export const scopePattern = String.raw`(?:workspace|app:[a-f0-9]{64}|task:[1-9]\d*|agent:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})`;
const scopeRe = new RegExp(`^${scopePattern}$`);
export const validScope = (scope: string) =>
  scopeRe.test(scope) && (!scope.startsWith("task:") || positive(Number(scope.slice(5))));

export function stateRef(scope: string, key: string, revision?: number): string {
  if (!validScope(scope) || !validStateKey(key) || (revision !== undefined && !positive(revision)))
    throw new Error("Invalid state address.");
  return `state:${scope}/${encodeKey(key)}${revision === undefined ? "" : `@${revision}`}`;
}

const address = new RegExp(String.raw`^state:(${scopePattern})/([^@]+)(?:@([1-9]\d*))?$`);
export function parseStateRef(ref: string): { scope: string; key: string; revision?: number } | null {
  const match = address.exec(ref);
  if (!match) return null;
  try {
    const scope = match[1]!;
    const key = decodeURIComponent(match[2]!);
    const revision = match[3] ? Number(match[3]) : undefined;
    if (stateRef(scope, key, revision) !== ref) return null;
    return revision === undefined ? { scope, key } : { scope, key, revision };
  } catch {
    return null;
  }
}
