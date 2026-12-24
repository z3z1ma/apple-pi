import { agentBudgets } from "../changes.ts";
import { session } from "./identity.ts";
import { budgetText } from "../budgets.ts";
// One card for any agent the chrome names: rest the pointer or focus on an element with data-agent="<name>" and the
// card shows what the host knows about that agent, with the two things one does next.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import * as api from "./api.ts";
import type { HostState } from "./api.ts";
import { activity, contextOf, dollars, focusOf, Live, origin, stops, tokens, useNow } from "./facts.ts";
import { writeTo } from "./composer.tsx";
import { Mark } from "./marks.tsx";
import { AgentMenuItems, retryAgent } from "./agent-menu.tsx";
import { archiveAgent, isArchived, notDone, openNeeds, pinsOf, useTiers, type Need, type Tiers } from "./attention.ts";
import { manualArchiveBlockReason } from "./archive-policy.ts";
import { clearMenuPoint, showMenu } from "./context-menu.ts";

function contextAgentSource(element: Element, card: HTMLElement | null) {
  return card?.contains(element) ? card : element.closest<HTMLElement>("[data-agent], .desk, .lane");
}

function agentContextTarget(event: MouseEvent, card: HTMLElement | null) {
  if (event.defaultPrevented || !(event.target instanceof Element)) return null;
  const element = event.target;
  if (element.closest(".row-menu, input, textarea, [contenteditable=true]")) return null;
  const source = contextAgentSource(element, card);
  if (!source) return null;
  const name = source.dataset.agent ?? source.dataset.name;
  return name ? { name, source } : null;
}

function AgentContextMenu({
  state,
  needs,
  tiers,
  card,
}: {
  state?: HostState | undefined;
  needs: Need[];
  tiers: Tiers | null;
  card: React.RefObject<HTMLDivElement | null>;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ name: string; parent: HTMLElement } | null>(null);
  const pins = pinsOf(state);
  const live = useContext(Live);
  useEffect(() => {
    function onContextMenu(event: MouseEvent) {
      const target = agentContextTarget(event, card.current);
      if (!target || !state?.trajectories.some((t) => t.name === target.name)) return;
      event.preventDefault();
      const { name, source } = target;
      const parent = source.closest<HTMLElement>("dialog, [popover]:popover-open") ?? document.body;
      flushSync(() => setTarget({ name, parent }));
      showMenu(menu.current!, source, { x: event.clientX, y: event.clientY });
    }
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [state, card]);
  const t = state?.trajectories.find((t) => t.name === target?.name);
  if (!target || !t || !state || !tiers) return null;
  const close = () => {
    menu.current?.hidePopover();
    if (target.parent === card.current && card.current?.matches(":popover-open")) card.current.hidePopover();
  };
  const ask = needs.find((need) => need.who === t.name);
  const failed = activity(state, t, 0).failed;
  return createPortal(
    <div
      ref={menu}
      popover="auto"
      className="row-menu agent-context-menu"
      role="menu"
      aria-label={`Actions for ${t.name}`}
      onToggle={(event) => {
        if (event.newState === "closed") clearMenuPoint(event.currentTarget);
      }}
    >
      <button role="menuitem" onClick={() => (close(), writeTo(t.name))}>
        <span>Write to {t.name}</span>
      </button>
      {ask && (
        <button role="menuitem" disabled={!live} onClick={() => (close(), openNeeds(ask.key))}>
          <span>Answer</span>
        </button>
      )}
      {failed && (
        <button role="menuitem" disabled={!live} onClick={() => (close(), retryAgent(t.name))}>
          <span>Retry</span>
        </button>
      )}
      {session()?.person.role === "owner" && (
        <button
          role="menuitem"
          disabled={!live}
          aria-description={stops(state, t.name)}
          onClick={() => (close(), api.stopTrajectory(t.name))}
        >
          <span>Stop</span>
        </button>
      )}
      <AgentMenuItems
        state={state}
        t={t}
        pinned={pins.has(t.name)}
        archived={isArchived(tiers, t)}
        snoozed={tiers.snoozed.get(t.name)}
        needs={needs}
        archiveReason={manualArchiveBlockReason(state, t, new Set())}
        close={close}
      />
    </div>,
    target.parent,
  );
}

const REST = 450;
const LEAVE = 200;

function doingTone(doing: ReturnType<typeof activity>, state: string) {
  if (doing.needs && state !== "running") return " attn-fact";
  return doing.failed ? " fail-fact" : "";
}

function CardActions({
  state,
  t,
  tiers,
  onDone,
}: {
  state: HostState;
  t: api.TrajectoryInfo;
  tiers: Tiers;
  onDone: () => void;
}) {
  const { name } = t;
  const onLeave = isArchived(tiers, t);
  const reason = onLeave ? undefined : manualArchiveBlockReason(state, t, new Set());
  return (
    <div className="row">
      <button
        className="btn small"
        disabled={Boolean(reason)}
        title={reason ?? (onLeave ? `Restore ${name}` : `Put ${name} and eligible descendants on leave`)}
        onClick={() => {
          onDone();
          if (onLeave) notDone(t.id);
          else void archiveAgent(state, name);
        }}
      >
        {onLeave ? "Restore" : "Leave"}
      </button>
      <button className="btn small primary" onClick={() => (onDone(), writeTo(name))}>
        Write to {name}
      </button>
    </div>
  );
}

function Body({ state, name, tiers, onDone }: { state: HostState; name: string; tiers: Tiers; onDone: () => void }) {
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
        {agentBudgets(state, t).map((b) => (
          <div key={b.trajectory_id} style={{ display: "contents" }}>
            <dt>budget</dt>
            <dd>{budgetText(b)} (advisory)</dd>
          </div>
        ))}
        <dt>focus</dt>
        <dd>{focus ? `task ${focus.id} · ${focus.title}` : "—"}</dd>
      </dl>
      <CardActions state={state} t={t} tiers={tiers} onDone={onDone} />
    </>
  );
}

export function AgentCard({ state, needs }: { state?: HostState | undefined; needs: Need[] }) {
  const card = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{ name: string; anchor: HTMLElement } | null>(null);
  const name = shown?.name;
  const tiers = useTiers(state, needs);
  useLayoutEffect(() => {
    let timer = 0;
    let anchor: HTMLElement | null = null;
    const shown = () => card.current?.matches(":popover-open");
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
    // Rows may shift below a stationary cursor on navigation. Wait for real
    // pointer movement before starting a hover; keep keyboard focus independent.
    let pending: HTMLElement | null = null;
    function overCard(target: HTMLElement) {
      return card.current?.contains(target) || document.querySelector(".agent-context-menu:popover-open");
    }
    function onOver(event: Event) {
      pending = null;
      const target = event.target as HTMLElement;
      if (overCard(target)) return clearTimeout(timer);
      const named = target.closest<HTMLElement>("[data-agent]");
      if (named && event.type === "pointerover") {
        pending = named;
        if (named === anchor) return clearTimeout(timer);
      } else if (named?.matches(":focus-visible")) return show(named);
      if (anchor || timer) hide();
    }
    function onMove(event: PointerEvent) {
      if (!pending || event.buttons || event.pointerType === "touch") return;
      show(pending);
      pending = null;
    }
    const onDown = (event: Event) => {
      pending = null;
      if (!card.current?.contains(event.target as Node)) hide(true);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointermove", onMove);
    document.addEventListener("focusin", onOver);
    document.addEventListener("pointerdown", onDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointermove", onMove);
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
  return (
    <>
      {createPortal(
        <div
          ref={card}
          data-name={name}
          popover="manual"
          className="agent-card"
          role="dialog"
          aria-label={name ? `${name}, agent` : "Agent"}
        >
          {state && tiers && name && (
            <Body state={state} tiers={tiers} name={name} onDone={() => card.current!.hidePopover()} />
          )}
        </div>,
        shown?.anchor.closest("dialog") ?? document.body,
      )}
      <AgentContextMenu state={state} tiers={tiers} needs={needs} card={card} />
    </>
  );
}
