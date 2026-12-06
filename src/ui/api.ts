let refuse = (message: string) => alert(message);

// The workspace shows host refusals in one place; it installs its handler here.
export function onRefusal(handler: (message: string) => void) {
  refuse = handler;
}

export async function post(path: string, body: unknown = {}) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (response.ok) return result;
  refuse(result.error ?? `The host answered ${response.status}.`);
  return null;
}

export async function get<T>(path: string): Promise<T> {
  return (await fetch(path)).json();
}

export const enc = encodeURIComponent;

export function bytes(size: number) {
  return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
