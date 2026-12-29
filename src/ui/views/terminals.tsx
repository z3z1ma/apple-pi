import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useBoundProp } from "@json-render/react";
import type { terminals as schemas } from "../../apps/components/terminals.ts";
import type { TerminalInfo } from "../api.ts";
import { Live } from "../facts.ts";
import { session } from "../identity.ts";
import { terminalFacts, usePublicScreen } from "../terminal.tsx";
import { AppPanel } from "./app-panel.tsx";
import { useCarried } from "./common.tsx";
import { useView } from "./host.tsx";
import { framed, requestPanel } from "./panel.ts";
import type { Renderers } from "./registry.tsx";

// Never mount a stream in an app iframe. A JSON view can show the public grid, not its controller's screen.
function Screen({ id }: { id: string }) {
  const screen = usePublicScreen(id);
  const pre = useRef<HTMLPreElement>(null);
  const [size, setSize] = useState<number>();
  useLayoutEffect(() => {
    const element = pre.current!;
    const frame = element.parentElement!;
    const fit = () => {
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      if (!frame.clientWidth || !element.offsetWidth) return;
      const ch = (element.offsetWidth - padding) / screen.cols / parseFloat(style.fontSize);
      setSize(Math.min(parseFloat(getComputedStyle(frame).fontSize), (frame.clientWidth - padding) / screen.cols / ch));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [screen.cols]);
  const lines = [...screen.lines];
  while (lines.length > 1 && !lines.at(-1)!.trim()) lines.pop();
  return (
    <div className="live-screen-frame">
      <pre
        className="live-screen"
        ref={pre}
        style={{ "--cols": screen.cols, fontSize: size ? `max(var(--mono-s), ${size}px)` : undefined } as CSSProperties}
      >
        {lines.join("\n")}
      </pre>
    </div>
  );
}

type Request = typeof schemas.Terminal.props._zod.output;

function Preview({ info }: { info: TerminalInfo }) {
  if (framed) return null;
  return info.private ? (
    <div className="live-screen-frame">
      <p className="live-private">Private screen</p>
    </div>
  ) : (
    <Screen key={info.id} id={info.id} />
  );
}

function useSessions() {
  return useView().live.state?.terminals ?? [];
}

function useAvailability() {
  const state = useView().live.state;
  const connected = useContext(Live);
  if (!state) return "Waiting for host";
  if (!connected) return "Disconnected";
  if (!framed && session()?.person.role !== "owner") return "Owner required";
  return null;
}

function SessionName({ info, id }: { info: TerminalInfo | undefined; id: Request["id"] }) {
  return info ? (
    <>
      <b title={info.id}>{info.id.slice(0, 8)}</b>
      <span>
        {info.cols}×{info.rows}
      </span>
    </>
  ) : (
    <b>{id || "Terminal"}</b>
  );
}

function summarize(info: TerminalInfo | undefined, id: Request["id"], matches: number, count: number) {
  if (info) return terminalFacts(info);
  if (!id) return `${count} live`;
  return matches > 1 ? "Ambiguous ID" : "Not live";
}

function Session({ id, open, busy }: { id: Request["id"]; open: (id?: string) => void; busy: boolean }) {
  const unavailable = useAvailability();
  const sessions = useSessions();
  const matches = id ? sessions.filter((t) => t.id.startsWith(id)) : [];
  const info = matches.length === 1 ? matches[0] : undefined;
  const summary = summarize(info, id, matches.length, sessions.length);
  return (
    <figure className="live-terminal">
      <figcaption>
        <SessionName info={info} id={id} />
        <span className="facts">{unavailable ?? summary}</span>
        <button
          type="button"
          className="btn small"
          aria-haspopup="dialog"
          disabled={!!unavailable}
          aria-busy={busy}
          onClick={() => {
            if (!busy) open(info?.id);
          }}
        >
          {info ? "Open terminal" : "Choose or start…"}
        </button>
      </figcaption>
      {info && !unavailable && <Preview info={info} />}
    </figure>
  );
}

export const terminals: Renderers<typeof schemas> = {
  Terminal: (view) => {
    const { props, bindings } = view;
    const [, setBound] = useBoundProp(props.id, bindings?.id);
    const [selected, setSelected] = useState<{ source: Request["id"]; id: string }>();
    const [pending, setPending] = useState<Request>();
    const [error, setError] = useState(false);
    const carry = useCarried(view, "select");
    const id = selected && !bindings?.id && selected.source === props.id ? selected.id : props.id;
    function close(result?: string) {
      setPending(undefined);
      if (!result) return;
      if (bindings?.id) setBound(result);
      else setSelected({ source: props.id, id: result });
      carry?.({ id: result });
    }
    function open(target?: string) {
      // An expired or ambiguous target never transfers its proposed keystrokes to a different session.
      const request = id && !target ? {} : { ...props, id: target ?? null };
      setError(false);
      setPending(request);
      if (framed)
        requestPanel("terminal", request).then(close, () => {
          setPending(undefined);
          setError(true);
        });
    }
    return (
      <>
        <Session id={id} open={open} busy={!!pending} />
        {error && <p role="alert">Could not open the host terminal.</p>}
        {pending && !framed && (
          <AppPanel kind="terminal" request={pending} close={(id) => close(typeof id === "string" ? id : undefined)} />
        )}
      </>
    );
  },
};
