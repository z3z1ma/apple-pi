import { validOption } from "../core/app-options.ts";
import { localOwner } from "./identity.ts";
import { useContext, useSyncExternalStore } from "react";
import type { WorkerTarget } from "../core/page-api.d.ts";
import { AppSettingsHost } from "./views/host.tsx";

type Source = Pick<WorkerTarget, "path" | "revision" | "task">;
type Option = { value: string; label: string };
type Provider = { source: Source; host: object; channel: MessagePort; signal: AbortSignal };
const pages = new Set<Provider>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Unopened apps (including the source review) never get to run discovery. A page
// dialog uses only its own frame; the global editor can use a matching open copy.
export function connectOptions(
  source: Source | undefined,
  host: object | null,
  channel: MessagePort,
  signal: AbortSignal,
) {
  if (!source || !host || !localOwner()) return;
  const page = { source, host, channel, signal };
  pages.add(page);
  signal.addEventListener(
    "abort",
    () => {
      pages.delete(page);
      listeners.forEach((fn) => fn());
    },
    { once: true },
  );
  listeners.forEach((fn) => fn());
}
export function useOptions(target: Source) {
  const host = useContext(AppSettingsHost);
  return useSyncExternalStore(subscribe, () =>
    Array.from(pages).find(
      (page) =>
        (!host || host === page.host) &&
        page.source.path === target.path &&
        page.source.revision === target.revision &&
        page.source.task === target.task,
    ),
  );
}
function choices(rows: Option[]) {
  if (!Array.isArray(rows) || rows.length > 1000) throw Error("Expected up to 1,000 options.");
  const seen = new Set<string>();
  return rows.map((row) => {
    if (!validOption(row?.value) || !validOption(row?.label) || seen.has(row.value))
      throw Error("Invalid or duplicate option.");
    seen.add(row.value);
    return { value: row.value, label: row.label };
  });
}
export async function loadOptions(
  page: Provider,
  key: string,
  values: Record<string, string>,
  cancel: AbortSignal,
): Promise<Option[]> {
  const signal = AbortSignal.any([page.signal, cancel, AbortSignal.timeout(90000)]);
  signal.throwIfAborted();
  const { port1, port2 } = new MessageChannel();
  try {
    const data = await new Promise<{ error?: string; options: Option[] }>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(Error("Lookup interrupted. Try again.")), { once: true });
      port1.onmessage = (e) => resolve(e.data);
      page.channel.postMessage({ type: "apple-pi:options", key, values }, [port2]);
    });
    if (typeof data?.error === "string") throw Error(data.error.slice(0, 512) || "Lookup failed.");
    return choices(data?.options);
  } finally {
    port1.close();
  }
}
