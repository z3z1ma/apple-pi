import { desktopAdapter, DesktopBrowser } from "./desktop-browser.tsx";
import { bridge as driver } from "./desktop-driver.ts";
import { networkPeer } from "./network-scope.ts";
import { LocalAccess, nativeControls } from "./local-browser-access.tsx";
import { useLayoutEffect, useRef, useState } from "react";

type Frame = [number, number, number, number] | "hide";
type Bridge = { postMessage: (frame: Frame) => Promise<unknown> };
const desktop = window as Window & { webkit?: { messageHandlers?: { applePiBrowser?: Bridge } } };
// The native handler accepts only the verified workspace main frame, not
// nested workspaces or network peers. The route contains no browsing data.
const bridge = window === window.top && !networkPeer ? desktop.webkit?.messageHandlers?.applePiBrowser : undefined;
export const localBrowser = Boolean(bridge || (desktopAdapter && !networkPeer));
export const localId = "local";
export const isLocalId = (id: string) => id === localId || id.startsWith("native-");

function frame(node: HTMLElement): Frame {
  const rect = node.getBoundingClientRect();
  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const width = Math.min(innerWidth, rect.right) - left;
  const height = Math.min(innerHeight, rect.bottom) - top;
  if (width <= 0 || height <= 0) return "hide";
  return [left / innerWidth, top / innerHeight, width / innerWidth, height / innerHeight];
}

function mount(browser: Bridge, node: HTMLElement, failed: () => void) {
  const events = new AbortController();
  const { signal } = events;
  const send = (value: Frame) =>
    browser.postMessage(value).catch(() => {
      if (!signal.aborted) failed();
    });
  const measure = () => send(frame(node));
  const hide = () => send("hide");
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  window.addEventListener("resize", measure, { signal });
  window.addEventListener("pagehide", hide, { signal });
  window.addEventListener("pageshow", measure, { signal });
  return () => {
    events.abort();
    observer.disconnect();
    hide();
  };
}

export function LocalBrowser({ id, onClose }: { id: string; onClose: () => void }) {
  useLayoutEffect(() => {
    if (id !== localId) void driver?.postMessage({ select: id }).catch(() => {});
  }, [id]);
  if (desktopAdapter && localBrowser)
    return (
      <>
        <LocalAccess hide={onClose} />
        <DesktopBrowser onClose={onClose} />
      </>
    );
  return <MacBrowser onClose={onClose} />;
}
function MacBrowser({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    if (bridge && !failed) return mount(bridge, ref.current!, () => setFailed(true));
    return undefined;
  }, [failed]);
  return (
    <section className="browser-view" aria-label="Local browser">
      {nativeControls && !failed ? (
        <LocalAccess hide={onClose} />
      ) : (
        <header className="browser-bar">
          <h1>Browser</h1>
          <button className="btn" onClick={onClose} title="Minimize without closing your tabs">
            Minimize
          </button>
        </header>
      )}
      {!nativeControls && bridge && !failed && (
        <div className="desktop-access">
          <LocalAccess hide={onClose} />
          <span className="desktop-profile">Agents need separate permission to use your accounts.</span>
        </div>
      )}
      {!bridge || failed ? (
        <p role="alert" className="browser-error">
          Local browsing requires Apple Pi Desktop on this computer.
        </p>
      ) : (
        <div className="local-browser-slot" ref={ref} />
      )}
    </section>
  );
}
