import { useEffect, useSyncExternalStore } from "react";
import type { BrowserInfo } from "../browser-contract.ts";
import { request, stream, subscribe } from "./api.ts";
import { desktopAdapter } from "./desktop-browser.tsx";
import { networkPeer } from "./network-scope.ts";

export type Bridge = { postMessage: (message: object) => Promise<unknown> };
const desktop = window as Window & {
  webkit?: { messageHandlers?: { applePiBrowserAgent?: Bridge; applePiBrowserControls?: Bridge } };
};
const handlers = window === window.top && !networkPeer ? desktop.webkit?.messageHandlers : undefined;
export const controls = handlers?.applePiBrowserControls;
export const bridge = !networkPeer ? (desktopAdapter ?? handlers?.applePiBrowserAgent) : undefined;
export const path = "/api/local-browser";
export async function send(route: string, body: object) {
  const response = await request(`${path}/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`The host refused browser access (${response.status}).`);
}

// Only this desktop document knows the native tab inventory. Don't publish
// visited pages to host snapshots, other viewers or connected network peers.
let rows: BrowserInfo[] = [];
const listeners = new Set<() => void>();
function watch(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDesktopTabs() {
  return useSyncExternalStore(watch, () => rows);
}

type Job = { key: string } & (
  | { open: { id: string; name: string; url: string } }
  | { command: { id: string; action: string } }
);
type DriverEvent = Job | { revoke: string };
function connection(browser: Bridge, signal: AbortSignal) {
  const tabs = new Map<string, BrowserInfo>();
  const closing = new Set<string>();
  const events = new AbortController();
  const publish = () => {
    rows = [...tabs.values()];
    listeners.forEach((listener) => listener());
  };
  function revoke(id: string, tellHost = false) {
    if (!tabs.delete(id)) return;
    publish();
    void browser.postMessage({ id, revoke: true }).catch(() => {});
    if (tellHost) void send(`${id}/revoke`, {}).catch(() => {});
  }
  const updates = new Map<string, number>();
  function metadata(event: Event) {
    const { id, title, url } = (event as CustomEvent<BrowserInfo>).detail;
    const tab = tabs.get(id);
    if (!tab) return;
    tab.title = title.slice(0, 512);
    tab.url = url.slice(0, 16384);
    if (updates.has(id)) return;
    updates.set(
      id,
      window.setTimeout(() => {
        updates.delete(id);
        if (!tabs.has(id)) return;
        publish();
        void send(`${id}/update`, { title: tab.title, url: tab.url }).catch(() => {});
      }, 200),
    );
  }
  async function execute(job: Job, id: string) {
    const opening = "open" in job;
    if (opening) {
      const { name, url } = job.open;
      tabs.set(id, { id, driver: name, opened_by: name, url, title: "" });
      publish();
    } else if (!tabs.has(id)) return;
    else if (job.command.action === "close") closing.add(id);
    const message = opening ? { open: job.open } : { id, command: job.command };
    const result = await browser.postMessage(message).catch((error) => ({ error: String(error).slice(0, 4096) }));
    if (!tabs.has(id)) {
      if (opening) await browser.postMessage({ id, revoke: true }).catch(() => {});
      return;
    }
    await send(`${id}/reply`, { key: job.key, result: result === true ? {} : result });
    if (!opening && job.command.action === "close") closing.delete(id);
  }
  function receive(event: DriverEvent) {
    if ("revoke" in event) return revoke(event.revoke);
    const id = "open" in event ? event.open.id : event.command.id;
    void execute(event, id).catch(() => revoke(id, true));
  }
  const options = { signal: events.signal };
  window.addEventListener(desktopAdapter ? "apple-pi-desktop-tab" : "apple-pi-browser-update", metadata, options);
  window.addEventListener(
    "apple-pi-browser-ended",
    (event) => {
      const id = (event as CustomEvent<string>).detail;
      // A native close can synchronously emit ended before its RPC completes.
      if (!closing.has(id)) revoke(id, true);
    },
    options,
  );
  return stream<DriverEvent>(`${path}/desktop`, receive, signal).finally(() => {
    events.abort();
    updates.forEach((timer) => clearTimeout(timer));
    for (const id of tabs.keys()) revoke(id);
  });
}

export function useDesktopDriver(ready: boolean) {
  useEffect(() => {
    const browser = bridge;
    if (!ready || !browser) return;
    const controller = new AbortController();
    const stop = () => controller.abort();
    window.addEventListener("pagehide", stop, { signal: controller.signal });
    void subscribe(controller.signal, () => connection(browser, controller.signal));
    return stop;
  }, [ready]);
}
