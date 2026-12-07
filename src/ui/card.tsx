// One card for any agent the chrome names: rest the pointer or focus on an element with data-agent="<name>" and the
// card shows what the host knows about that agent, with the two things one does next.
import { useEffect, useRef, useState } from "react";
import type { HostState } from "./api.ts";
import { activity, contextOf, dollars, focusOf, origin, tokens, useNow } from "./facts.ts";
import { Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";

const REST = 450;
const LEAVE = 200;

function write(name: string) {
  go(paths.trajectory(name));
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("form.composer textarea")?.focus());
}

function Body({ state, name, onDone }: { state: HostState; name: string; onDone: () => void }) {
  const now = useNow();
  const t = state.trajectories.find((x) => x.name === name);
  if (!t) return <p className="empty">No agent named {name}.</p>;
  const doing = activity(state, t, now);
  const focus = focusOf(state, name);
  const context = t.inference ? contextOf(t.inference.readings) : null;
  return (
    <>
      <header className="card-h">
        <Mark state={state} name={name} size="lg" ring={doing.ring} needs={doing.needs} />
        <span className="card-titles">
          <b>{name}</b>
          <span className="card-origin">{t.parent ? `⑂ ${t.parent} #${t.parent_seq}` : origin(state, t)}</span>
        </span>
      </header>
      <p className={`card-doing${doing.needs && t.state !== "running" ? " attn-fact" : doing.failed ? " fail-fact" : ""}`}>{doing.words}</p>
      <dl className="card-facts">
        <dt>model</dt>
        <dd>
          {(t.model ?? state.model).split("/").pop()} · effort {t.effort ?? "default"}
        </dd>
        <dt>context</dt>
        <dd>
          {context ? (
            <span className="ctx" title="The host's estimate of the context its last inference sent">
              <span className="bar">
                <i style={{ width: `${Math.min(100, (context.used / context.window) * 100)}%` }} />
              </span>
              ≈ {tokens(context.used)} / {tokens(context.window)}
            </span>
          ) : (
            "no inference yet"
          )}
        </dd>
        <dt>spend</dt>
        <dd>{dollars(t.cost)}</dd>
        <dt>focus</dt>
        <dd>{focus ? `task ${focus.id} · ${focus.goal}` : "none"}</dd>
      </dl>
      <div className="row">
        <button className="btn small" onClick={() => (onDone(), go(paths.trajectory(name)))}>
          Open record
        </button>
        <button className="btn small primary" onClick={() => (onDone(), write(name))}>
          Write to {name}
        </button>
      </div>
    </>
  );
}

export function AgentCard({ state }: { state?: HostState }) {
  const card = useRef<HTMLDivElement>(null);
  const [name, setName] = useState<string | null>(null);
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
          card.current!.dataset.side = target.closest(".rail, .rail-strip") ? "right" : "below";
          setName(target.dataset.agent!);
          (card.current as any).showPopover({ source: target });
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
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && shown() && hide(true);
    const onDown = (event: Event) => !card.current!.contains(event.target as Node) && hide(true);
    document.addEventListener("pointerover", onOver);
    document.addEventListener("focusin", onOver);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("focusin", onOver);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);
  return (
    <div ref={card} popover="manual" className="agent-card" role="dialog" aria-label={name ? `${name}, agent` : "Agent"}>
      {state && name && <Body state={state} name={name} onDone={() => card.current!.hidePopover()} />}
    </div>
  );
}
