import { budgetText } from "../budgets.ts";
// One card for any agent the chrome names: rest the pointer or focus on an element with data-agent="<name>" and the
// card shows what the host knows about that agent, with the two things one does next.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostState } from "./api.ts";
import { activity, contextOf, dollars, focusOf, origin, tokens, useNow } from "./facts.ts";
import { writeTo } from "./composer.tsx";
import { Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";

const REST = 450;
const LEAVE = 200;

function doingTone(doing: ReturnType<typeof activity>, state: string) {
  if (doing.needs && state !== "running") return " attn-fact";
  return doing.failed ? " fail-fact" : "";
}

function Body({ state, name, onDone }: { state: HostState; name: string; onDone: () => void }) {
  const now = useNow();
  const t = state.trajectories.find((x) => x.name === name);
  if (!t) return <p className="empty">No agent named {name}.</p>;
  const doing = activity(state, t, now);
  const focus = focusOf(state, name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  const tone = doingTone(doing, t.state);
  return (
    <>
      <header className="card-h">
        <Mark state={state} name={name} size="lg" ring={doing.ring} needs={doing.needs} />
        <span className="card-titles">
          <b>{name}</b>
          <span className="card-origin">{t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : origin(state, t)}</span>
        </span>
      </header>
      <p className={`card-doing${tone}`}>{doing.words}</p>
      <dl className="card-facts">
        <dt>model</dt>
        <dd>
          {(t.model ?? state.model).split("/").pop()} · effort {t.effort ?? "default"}
        </dd>
        <dt>context</dt>
        <dd>
          {context ? (
            <span className="ctx">
              <span className="bar">
                <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />
              </span>
              ≈ {tokens(context.used)} / {tokens(context.window)}
            </span>
          ) : (
            "—"
          )}
        </dd>
        <dt>spend</dt>
        <dd>{dollars(t.cost)}</dd>
        {t.budgets.map((b) => (
          <div key={b.trajectory_id} style={{ display: "contents" }}>
            <dt>budget</dt>
            <dd>{budgetText(b)} (advisory)</dd>
          </div>
        ))}
        <dt>focus</dt>
        <dd>{focus ? `task ${focus.id} · ${focus.title}` : "—"}</dd>
      </dl>
      <div className="row">
        <button className="btn small" onClick={() => (onDone(), go(paths.trajectory(name)))}>
          Record
        </button>
        <button className="btn small primary" onClick={() => (onDone(), writeTo(name))}>
          Write to {name}
        </button>
      </div>
    </>
  );
}

export function AgentCard({ state }: { state?: HostState | undefined }) {
  const card = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{ name: string; anchor: HTMLElement } | null>(null);
  const name = shown?.name;
  useEffect(() => {
    let timer = 0;
    let anchor: HTMLElement | null = null;
    const shown = () => card.current!.matches(":popover-open");
    function show(target: HTMLElement) {
      clearTimeout(timer);
      if (target === anchor && shown()) return;
      timer = window.setTimeout(
        () => {
          if (shown()) card.current!.hidePopover();
          anchor = target;
          setShown({ name: target.dataset.agent!, anchor: target });
        },
        shown() ? 0 : REST,
      );
    }
    function hide(now = false) {
      clearTimeout(timer);
      const done = () => {
        anchor = null;
        if (shown()) card.current!.hidePopover();
      };
      if (now) done();
      else timer = window.setTimeout(done, LEAVE);
    }
    function onOver(event: Event) {
      const target = event.target as HTMLElement;
      if (card.current!.contains(target)) return clearTimeout(timer);
      const named = target.closest<HTMLElement>("[data-agent]");
      if (named && (event.type === "pointerover" || named.matches(":focus-visible"))) show(named);
      else if (anchor || timer) hide();
    }
    const onDown = (event: Event) => !card.current!.contains(event.target as Node) && hide(true);
    document.addEventListener("pointerover", onOver);
    document.addEventListener("focusin", onOver);
    document.addEventListener("pointerdown", onDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("focusin", onOver);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);
  useLayoutEffect(() => {
    if (!shown) return;
    card.current!.dataset.side = shown.anchor.closest(".rail, .rail-strip, .mentions") ? "right" : "below";
    if (!card.current!.matches(":popover-open")) (card.current as any).showPopover({ source: shown.anchor });
  }, [shown]);
  // Inside a modal sheet the card lives in the sheet, or the sheet would make it inert.
  return createPortal(
    <div
      ref={card}
      popover="manual"
      className="agent-card"
      role="dialog"
      aria-label={name ? `${name}, agent` : "Agent"}
    >
      {state && name && <Body state={state} name={name} onDone={() => card.current!.hidePopover()} />}
    </div>,
    shown?.anchor.closest("dialog") ?? document.body,
  );
}
