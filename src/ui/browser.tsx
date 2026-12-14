import { useEffect, useRef, useState } from "react";
import type { BrowserEvent } from "../browser-contract.ts";
import { post, showRefusal, stream } from "./api.ts";
import { bindBrowserInput } from "./browser-input.ts";
import { ask } from "./controls.tsx";
import "./browser.css";

const path = (id: string) => `/api/browsers/${encodeURIComponent(id)}`;
type Status = Extract<BrowserEvent, { type: "status" }>;
type Props = { id: string; onClose: () => void };

async function write<T>(url: string, body: object = {}) {
  try {
    return await post<T>(url, body);
  } catch (error) {
    showRefusal((error as Error).message);
    return null;
  }
}

export async function openBrowser() {
  return (await write<{ id: string }>("/api/browsers"))?.id;
}

export async function closeBrowser(id: string) {
  if (!(await ask("Close shared tab?", "This closes the tab for everyone. Unsaved changes will be lost.", "Close tab")))
    return false;
  return Boolean(await write(`${path(id)}/close`));
}

// Hidden splits must not keep a control lease, screencast or HTTP connection.
function useViewport() {
  const box = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = box.current!;
    const measure = () => setVisible(!document.hidden && node.clientWidth > 0 && node.clientHeight > 0);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    document.addEventListener("visibilitychange", measure);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", measure);
    };
  }, []);
  return { box, visible };
}

function useBrowser(id: string) {
  const { box, visible } = useViewport();
  const image = useRef<HTMLImageElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("Connecting…");
  const control = useRef<(action: string, params?: object) => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    const { signal } = abort;
    const screen = image.current!;
    const input = field.current!;
    let closed = false;
    let disconnect: (() => void) | undefined;
    let retry: number;

    async function connect() {
      const view = crypto.randomUUID();
      let current: Status | undefined;
      let claiming: Promise<boolean> | undefined;
      const act = async (action: string, params?: object) =>
        Boolean(await write(`${path(id)}/${action}`, { view, ...params }));
      // A click or navigation can start driving an idle tab, but never steal it.
      // The host tests availability atomically (two viewers can click together).
      const connected = () => current && !signal.aborted;
      const drive = async (action: string, params?: object) => {
        if (!current || signal.aborted) return false;
        if (["take", "release"].includes(action)) return act(action);
        if (!current.control) {
          if (action === "resize") return false;
          if (!canDrive(current)) return false;
          claiming ??= act("claim").finally(() => {
            claiming = undefined;
          });
          if (!(await claiming) || !connected()) return false;
        }
        return act(action, params);
      };
      control.current = drive;
      function updateStatus(event: Status) {
        if (!event.control && (current?.control || !canDrive(event))) {
          disconnect?.();
          disconnect = undefined;
        }
        current = event;
        setStatus(event);
        setConnection("");
        if (canDrive(event))
          disconnect ??= bindBrowserInput(
            screen,
            input,
            (events) => drive("input", { events }),
            () => Boolean(current?.control),
          );
      }
      function receive(event: BrowserEvent) {
        switch (event.type) {
          case "frame":
            // Keep JPEG traffic out of React and the application state tree.
            // WebKit can report naturalWidth=0 while the next JPEG decodes, even mid-click.
            screen.dataset.viewportWidth = String(event.width);
            screen.dataset.viewportHeight = String(event.height);
            screen.src = `data:image/jpeg;base64,${event.data}`;
            break;
          case "status":
            updateStatus(event);
            break;
          case "error":
            setError(event.error);
            break;
          case "closed":
            closed = true;
            setConnection("Tab closed");
            break;
        }
      }
      try {
        await stream<BrowserEvent>(`${path(id)}/stream?view=${view}`, receive, signal);
      } catch (error) {
        if (/\b4\d\d\b/.test((error as Error).message)) {
          closed = true;
          setConnection("Tab unavailable");
        }
      }
      current = undefined;
      if (signal.aborted) return;
      disconnect?.();
      disconnect = undefined;
      setStatus(undefined);
      screen.removeAttribute("src");
      if (closed) return;
      setConnection("Reconnecting…");
      retry = window.setTimeout(connect, 1000);
    }
    connect();
    return () => {
      abort.abort();
      clearTimeout(retry);
      disconnect?.();
      screen.removeAttribute("src");
      setStatus(undefined);
      setConnection("Connecting…");
    };
  }, [id, visible]);

  useEffect(() => {
    if (!status?.control) return;
    const node = box.current!;
    let timer: number;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!node.clientWidth || !node.clientHeight) return;
        const width = Math.max(320, Math.min(2560, node.clientWidth));
        const height = Math.max(200, Math.min(1600, node.clientHeight));
        if (width !== status.width || height !== status.height) control.current("resize", { width, height });
      }, 120);
    });
    observer.observe(node);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [box, status?.control, status?.width, status?.height]);
  return { box, image, field, status, connection, error, setError, control };
}
type Browser = ReturnType<typeof useBrowser>;

function canDrive(status: Status | undefined) {
  return status && (status.control || status.driver === null);
}

function Navigation({ browser }: { browser: Browser }) {
  const { status, control, field } = browser;
  const [draft, setDraft] = useState<string>();
  const allowed = canDrive(status);
  const url = status?.url === "about:blank" ? "" : (status?.url ?? "");
  const address = draft ?? url;
  const input = useRef<HTMLInputElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!status || !first.current) return;
    first.current = false;
    if (allowed && !url && document.activeElement === document.body) input.current?.focus({ preventScroll: true });
  }, [status, allowed, url]);
  useEffect(() => setDraft(undefined), [url, allowed]);
  const navigate = async (action: string) => {
    if (await control.current(action, action === "navigate" ? { url: address.trim() } : {})) {
      setDraft(undefined);
      field.current?.focus({ preventScroll: true });
    }
  };
  const button = (label: string, d: string) => (
    <button
      type="button"
      className="btn"
      aria-label={label}
      title={label}
      disabled={!allowed}
      onClick={() => navigate(label.toLowerCase())}
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d={d} />
      </svg>
    </button>
  );
  return (
    <form
      className="browser-nav"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDraft(undefined);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (allowed && address.trim()) navigate("navigate");
      }}
    >
      {button("Back", "M7 2.5 1.5 8 7 13.5 M2 8h12")}
      {button("Forward", "M9 2.5 14.5 8 9 13.5 M14 8H2")}
      {status?.loading ? button("Stop", "M3 3l10 10 M3 13 13 3") : button("Reload", "M14 7a6 6 0 1 0-.6 4 M14 2v5H9")}
      <input
        ref={input}
        aria-label="Address"
        type="text"
        inputMode="url"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Enter a web address"
        value={address}
        readOnly={!allowed}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setDraft(undefined);
            e.currentTarget.blur();
          }
          e.stopPropagation();
        }}
      />
      <button
        type="submit"
        className="btn"
        onMouseDown={(e) => e.preventDefault()}
        disabled={!allowed || !address.trim()}
      >
        Go
      </button>
    </form>
  );
}

function Handoff({ browser }: { browser: Browser }) {
  const { status, control, connection } = browser;
  if (!status) return <span role="status">{connection}</span>;
  const driver = status.driver ? `${status.driver} controls` : "No driver";
  return (
    <>
      <span role="status" title={status.control ? "You control" : driver}>
        {status.control ? "You control" : driver}
      </span>
      <button
        className={status.control ? "btn" : "btn primary"}
        onClick={() => control.current(status.control ? "release" : "take")}
      >
        {status.control ? "Release control" : "Take control"}
      </button>
    </>
  );
}

function pageTitle(status: Status | undefined) {
  if (!status) return "Browser";
  return status.url === "about:blank" ? "New tab" : status.title || status.url;
}

export function BrowserView({ id, onClose }: Props) {
  const browser = useBrowser(id);
  const { status, box, field, image, error, setError } = browser;
  const blank = status?.url === "about:blank";
  const title = pageTitle(status);
  return (
    <section className="browser-view" aria-label="Shared browser">
      <header className="browser-bar">
        <h1 title={`${title} · ${id}`}>{title}</h1>
        <div className="browser-control">
          <Handoff browser={browser} />
        </div>
        <button className="btn" onClick={onClose} title="Hide without closing the tab">
          Hide
        </button>
        <button
          className="btn stop"
          disabled={!status}
          onClick={async () => {
            if (await closeBrowser(id)) onClose();
          }}
        >
          Close tab
        </button>
      </header>
      <Navigation browser={browser} />
      {error && (
        <p className="browser-error" role="alert">
          {error}
          <button className="link" onClick={() => setError("")}>
            Dismiss
          </button>
        </p>
      )}
      <div className="browser-viewport" ref={box}>
        {blank && (
          <div className="browser-start">
            <svg
              width="36"
              height="36"
              viewBox="0 0 36 36"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <circle cx="18" cy="18" r="15" />
              <ellipse cx="18" cy="18" rx="7" ry="15" />
              <path d="M4 13h28M4 23h28" />
            </svg>
            <h2>Shared browser</h2>
            <p>
              {canDrive(status) ? "Enter a web address above to get started." : "Take control to navigate this tab."}
            </p>
            <p>People and agents share this browser profile and its signed-in sessions.</p>
          </div>
        )}
        <img ref={image} alt="" draggable={false} />
        <textarea
          ref={field}
          tabIndex={status?.control ? 0 : -1}
          aria-label="Page input"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
        />
      </div>
      <footer className="browser-footer">
        <span className="browser-notice">Shared with people and agents</span>
        <span className="browser-unfocus">Shift + Esc to leave page input</span>
        {status && (
          <span>
            {status.width} × {status.height}
          </span>
        )}
      </footer>
    </section>
  );
}
