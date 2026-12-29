import { useEffect, useState } from "react";
import { desktopStorage } from "./preferences.ts";
import {
  previewMaxWidth,
  previewMaxHeight,
  previewDataLimit,
  previewPrefix,
  previewTtlMs,
  type AppPreview,
} from "../core/app-preview.ts";
import { desktopPreviews, type HostState } from "./api.ts";
import { personalKey, localOwner } from "./identity.ts";
import { workspaceKey } from "./navigation-model.ts";
import { appPixels } from "./views/app-pixels.ts";

type View = HostState["views"][number];
const scopeOf = (state: HostState) => personalKey(`apple-pi-previews:${workspaceKey(state)}`);
const matches = (a: AppPreview, v: View) =>
  a.path === v.path && a.trajectory === v.trajectory && a.revision === v.revision;
const fresh = (a: AppPreview) => a.at <= Date.now() && Date.now() - a.at < previewTtlMs;

// Browser previews never leave this profile. The desktop webview has a new
// origin on each launch, so use its local, session-gated store instead.
async function previews(scope: string, item?: AppPreview, path?: string): Promise<AppPreview[]> {
  if (desktopStorage()) {
    return desktopPreviews(
      item && { path: item.path, trajectory: item.trajectory, revision: item.revision, image: item.image },
      path,
    );
  }
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(scope, 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore("previews", { keyPath: "path" }).createIndex("time", "at");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("previews", item ? "readwrite" : "readonly");
      const store = tx.objectStore("previews");
      const read = store.getAll(item?.path ?? path);
      read.onsuccess = () => {
        if (!item) return;
        const old = read.result[0];
        if (old && old.revision === item.revision && old.trajectory === item.trajectory && fresh(old)) return;
        store.put(item);
        const keys = store.index("time").getAllKeys();
        keys.onsuccess = () => keys.result.slice(0, -32).forEach((key) => store.delete(key));
      };
      tx.oncomplete = () => resolve(read.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export function useSavedPreviews(state: HostState | undefined) {
  const scope = state && localOwner() && scopeOf(state);
  const [saved, setSaved] = useState<{ scope: string; rows: AppPreview[] }>();
  useEffect(() => {
    if (!scope) return;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void previews(scope).then(
        (rows) => {
          if (request === current) setSaved({ scope, rows });
        },
        () => {},
      );
    };
    refresh();
    const channel = typeof BroadcastChannel !== "undefined" && new BroadcastChannel(scope);
    if (channel) channel.onmessage = refresh;
    return () => {
      request++;
      if (channel) channel.close();
    };
  }, [scope]);
  return (view: View) =>
    saved && saved.scope === scope && saved.rows.find((a) => matches(a, view) && a.image.startsWith(previewPrefix));
}

// Ask the connected document once. The app cannot choose which gallery entry
// to update or send markup, URLs or encoded files to the shell for display.
function framePixels(port: MessagePort, signal: AbortSignal) {
  return new Promise<ImageData | undefined>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    function done(value?: ImageData) {
      clearTimeout(timer);
      port1.close();
      signal.removeEventListener("abort", cancel);
      resolve(value);
    }
    const cancel = () => done();
    const timer = setTimeout(cancel, 4000);
    signal.addEventListener("abort", cancel);
    port1.onmessage = (e) => done(e.data);
    port.postMessage({ type: "apple-pi:preview" }, [port2]);
  });
}

async function webp(pixels: ImageData) {
  const { width, height, data } = pixels;
  if (width > previewMaxWidth || height > previewMaxHeight || !data.some((v, i) => v !== data[i % 4])) return;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.putImageData(pixels, 0, 0);
  const result = canvas.toDataURL("image/webp", 0.84);
  if (result.startsWith(previewPrefix)) return result;
  // WebKit silently produces PNG even when WebP was requested.
  const { encodeWebP } = await import("@graysonlang/slim-webp-enc");
  const bytes = encodeWebP(pixels, { quality: 84, effort: "fast" });
  return previewPrefix + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
}

export function schedulePreview(
  state: HostState | undefined,
  path: string,
  revision: string,
  root: HTMLElement,
  signal: AbortSignal,
  port?: MessagePort,
) {
  if (!state || !localOwner()) return;
  const view = state.views.find((v) => v.path === path && v.revision === revision);
  if (!view) return;
  const scope = scopeOf(state);
  async function snapshot() {
    if (signal.aborted || document.hidden || !root.isConnected || !root.clientWidth) return;
    if (port) return framePixels(port, signal);
    const authored = root.querySelector<HTMLElement>(":scope > .authored:has(> div.canvas):not(:has(> .view-error))");
    return authored ? appPixels(authored, previewMaxWidth) : undefined;
  }
  async function capture(v: View) {
    const [old] = await previews(scope, undefined, path);
    if (old && matches(old, v) && fresh(old)) return;
    const pixels = await snapshot();
    if (signal.aborted || !(pixels instanceof ImageData)) return;
    const image = await webp(pixels);
    if (signal.aborted || !image || image.length > previewDataLimit) return;
    await previews(scope, { path, revision, trajectory: v.trajectory, image, at: Date.now() });
    const channel = new BroadcastChannel(scope);
    channel.postMessage(null);
    channel.close();
  }
  const timer = setTimeout(() => void capture(view).catch(() => {}), 1500);
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
}
