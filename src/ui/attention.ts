// How the page reaches the human: what each trajectory added since they last looked (kept in this browser only,
// never sent to the host), the tab title and icon, and a notification when the page is not visible.
import { useEffect, useRef, useState } from "react";
import type { TrajectoryInfo } from "./api.ts";
import type { Need } from "./rail.tsx";

const SEEN = "apple-pi-seen";
const read = (): Record<string, number> => JSON.parse(localStorage.getItem(SEEN) ?? "{}");
let seen = read();

// The last entry of a trajectory the human has seen in its record, by trajectory id.
export function markSeen(id: string, seq: number) {
  if ((seen[id] ?? -1) >= seq) return;
  seen = { ...read(), [id]: seq };
  localStorage.setItem(SEEN, JSON.stringify(seen));
  dispatchEvent(new Event("seen"));
}

export function useSeen() {
  const [value, setValue] = useState(seen);
  useEffect(() => {
    const update = () => setValue((seen = read()));
    addEventListener("seen", update);
    addEventListener("storage", update);
    return () => {
      removeEventListener("seen", update);
      removeEventListener("storage", update);
    };
  }, []);
  return value;
}

export const unread = (seen: Record<string, number>, t: TrajectoryInfo) => (t.last_seq === null ? 0 : t.last_seq - (seen[t.id] ?? -1));

function resolved(color: string) {
  const probe = document.createElement("i");
  probe.style.color = color;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

function icon(waiting: boolean) {
  const ink = resolved("var(--host)");
  const dot = waiting ? `<circle cx="25" cy="7" r="7" fill="${resolved("var(--attn-bright)")}"/>` : "";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13.5" fill="none" stroke="${ink}" stroke-width="2.5"/><path d="M10 11h12M13 11v11M19 11v11" stroke="${ink}" stroke-width="2.5" stroke-linecap="round"/>${dot}</svg>`,
  )}`;
}

// The tab title counts what needs the human; the icon carries a saffron dot while anything does.
export function useTabSignals(count: number) {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) Apple Pi` : "Apple Pi";
    let link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.append(link);
    }
    link.href = icon(count > 0);
  }, [count]);
}

// A new item reaches the human as a notification only while the page is not visible; choosing it opens the item.
export function useNotifications(needs: Need[], ready: boolean) {
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!ready) return;
    const fresh = known.current ? needs.filter((need) => !known.current!.has(need.key)) : [];
    known.current = new Set(needs.map((need) => need.key));
    if (document.visibilityState === "visible" || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const need of fresh) {
      const notice = new Notification(`${need.kind}${need.who ? ` · ${need.who}` : ""}`, { body: need.what, tag: need.key });
      notice.onclick = () => {
        focus();
        need.act();
        notice.close();
      };
    }
  }, [needs, ready]);
}

export function useNotifyPermission() {
  const supported = typeof Notification !== "undefined";
  const [permission, setPermission] = useState(supported ? Notification.permission : "denied");
  const ask = () => Notification.requestPermission().then(setPermission);
  return { supported, permission, ask };
}
