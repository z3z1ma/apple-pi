import { openBrief } from "./briefing.tsx";
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { isMenuKey, menuPoint } from "./evidence-menu.tsx";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import * as local from "./attention.ts";
import { remoteAttention } from "./remote-attention.ts";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { liftAgent } from "./rail-drag.ts";
import { Live } from "./facts.ts";
import { Kbd, KEYS } from "./keys.tsx";
import { go, openSplit, paths } from "./route.ts";
import { openSnoozeAt } from "./snooze-dialog.tsx";

function openRowMenu(event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>, point?: MenuPoint) {
  if ((event.target as Element).closest(".row-menu")) return;
  const menu = event.currentTarget.querySelector<HTMLElement>(".row-menu");
  const button = event.currentTarget.querySelector<HTMLElement>(".row-more");
  if (!menu || !button) return;
  event.preventDefault();
  event.stopPropagation();
  showMenu(menu, button, point ?? menuPoint(button));
  focusFirst(menu);
}

export function agentContextMenu(event: MouseEvent<HTMLDivElement>) {
  openRowMenu(event, { x: event.clientX, y: event.clientY });
}

export function agentMenuKey(event: KeyboardEvent<HTMLDivElement>) {
  if (isMenuKey(event)) openRowMenu(event);
}

function focusFirst(menu: HTMLElement) {
  menu
    .querySelector<HTMLButtonElement>('button:not(:disabled):not([aria-disabled="true"])')
    ?.focus({ preventScroll: true });
}

function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
  event.stopPropagation();
  if (event.key === "Tab") return event.currentTarget.hidePopover();
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "p" || event.key === "d") {
    event.preventDefault();
    event.currentTarget.querySelector<HTMLButtonElement>(`[aria-keyshortcuts="${event.key}"]`)?.click();
  } else onMenuKeys(event);
}

// An owner snapshot or urgent request can change the size and enabled items
// after opening. Keep the pointer menu in view and the keyboard on this row.
function watchMenu(layer: HTMLDivElement) {
  const observer = new ResizeObserver(() => {
    if (!layer.matches(":popover-open")) return;
    if (document.activeElement === document.body) focusFirst(layer);
    if (!layer.dataset.contextMenu) return;
    const box = layer.getBoundingClientRect();
    if (box.right > innerWidth || box.bottom > innerHeight) showMenu(layer, layer, { x: box.left, y: box.top }, true);
  });
  observer.observe(layer);
  observer.observe(document.documentElement);
  return () => observer.disconnect();
}

// Only evaluate the open row's action policies. beforetoggle runs before the
// browser measures the popover, including when opened by its native trigger.
export function AgentMenuTrigger({
  id,
  name,
  children,
}: {
  id: string;
  name: string;
  children: (close: () => void) => ReactNode;
}) {
  const menu = `more-${id}`;
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => (open && ref.current ? watchMenu(ref.current) : undefined), [open]);
  return (
    <>
      <button
        type="button"
        className="row-more"
        popoverTarget={menu}
        aria-haspopup="menu"
        aria-label={`More for ${name}`}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
        </svg>
      </button>
      <div
        popover="auto"
        ref={ref}
        id={menu}
        className="row-menu"
        role="menu"
        aria-label={`Actions for ${name}`}
        onKeyDown={menuKeys}
        onBeforeToggle={(event) => {
          if (event.newState === "open") flushSync(() => setOpen(true));
        }}
        onToggle={({ currentTarget: layer }) => {
          if (!layer.matches(":popover-open")) {
            clearMenuPoint(layer);
            setOpen(false);
          } else if (!layer.contains(document.activeElement)) focusFirst(layer);
        }}
      >
        {open && children(() => ref.current?.hidePopover())}
      </div>
    </>
  );
}

function LiftAction({ t, close, peer }: { t: TrajectoryInfo; close: () => void; peer: string | undefined }) {
  const live = useContext(Live);
  if (t.lifted || (t.parent_seq === null && !t.started_by)) return null;
  return (
    <button role="menuitem" disabled={!live} onClick={() => (close(), void liftAgent(t, peer))}>
      <span>
        Lift to top level
        <small>Permanent{t.started_by && ` · Keep when retiring ${t.started_by}`}</small>
      </span>
    </button>
  );
}

function menuScope(t: TrajectoryInfo, peer?: string) {
  return peer === undefined
    ? { actions: local, record: paths.trajectory(t.name) }
    : { actions: remoteAttention(peer), record: paths.remote(`${peer}/${t.id}`) };
}

export function AgentMenuItems({
  state,
  t,
  pinned,
  archived,
  snoozed,
  needs,
  archiveReason,
  peer,
  close,
}: {
  state: HostState;
  t: TrajectoryInfo;
  pinned: boolean;
  archived: boolean;
  snoozed: number | undefined;
  needs: local.Need[];
  peer?: string;
  archiveReason: string | undefined;
  close: () => void;
}) {
  const live = useContext(Live);
  const blocked = local.snoozeBlocked(state, t, needs);
  const { actions, record } = menuScope(t, peer);
  const snooze = (until: number | null) => (actions.snoozeAgent(t.id, t.name, until), close());
  const retirementReason = !live ? "The host is disconnected." : retireBlockReason(state, t);
  return (
    <>
      <button role="menuitem" onClick={() => (close(), openSplit(record))}>
        <span>Open in split</span>
      </button>
      {peer === undefined && <LocalAgentViews t={t} close={close} />}
      <button role="menuitem" aria-keyshortcuts="p" onClick={() => (void actions.togglePin(t), close())}>
        <span>{pinned ? "Unpin" : "Pin"}</span> <Kbd of={KEYS.floor.pin} />
      </button>
      <LiftAction peer={peer} t={t} close={close} />
      {!archived &&
        (snoozed !== undefined ? (
          <button role="menuitem" onClick={() => snooze(null)}>
            <span>
              Resume attention <small>Deferred until {new Date(snoozed).toLocaleString()}</small>
            </span>
          </button>
        ) : (
          <>
            <button role="menuitem" disabled={blocked} onClick={() => snooze(Date.now() + 3600_000)}>
              <span>Snooze for an hour {blocked && <small>Needs attention now</small>}</span>
            </button>
            <button
              role="menuitem"
              disabled={blocked}
              onClick={() => {
                const tomorrow = new Date();
                tomorrow.setDate(tomorrow.getDate() + 1);
                tomorrow.setHours(9, 0, 0, 0);
                snooze(tomorrow.getTime());
              }}
            >
              <span>Snooze until tomorrow, 9 am</span>
            </button>
            <button role="menuitem" disabled={blocked} onClick={() => (close(), openSnoozeAt(t, peer))}>
              <span>Snooze until a time…</span>
            </button>
          </>
        ))}
      {archived ? (
        <button role="menuitem" aria-keyshortcuts="d" onClick={() => (actions.notDone(t.id), close())}>
          <span>Restore</span>
        </button>
      ) : (
        <button
          role="menuitem"
          aria-keyshortcuts="d"
          aria-disabled={Boolean(archiveReason)}
          onClick={() => (close(), actions.archiveAgent(state, t.name, needs))}
        >
          <span>Leave {archiveReason && <small>{archiveReason}</small>}</span> <Kbd of={KEYS.floor.done} />
        </button>
      )}
      <button
        role="menuitem"
        aria-disabled={Boolean(retirementReason)}
        onClick={() => (
          close(),
          retirementReason ? api.showRefusal(retirementReason) : void retireAgent(state, t, peer)
        )}
      >
        <span>Retire {retirementReason && <small>{retirementReason}</small>}</span>
      </button>
    </>
  );
}

// Both the floor's visible Retry button and the agent context menu send the same request.
export const retryAgent = (name: string) => api.operation("send", { message: "Please try again.", to: [name] });

function LocalAgentViews({ t, close }: { t: TrajectoryInfo; close: () => void }) {
  return (
    <>
      <button role="menuitem" onClick={() => (close(), go(paths.nucleus(t.id)))}>
        <span>Open in Nucleus</span>
      </button>
      {t.briefing && (
        <button role="menuitem" aria-haspopup="dialog" onClick={() => (close(), openBrief(t))}>
          <span>Read brief</span>
        </button>
      )}
    </>
  );
}
