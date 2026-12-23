import { AnchorMenuAction } from "./composer-anchor.tsx";
import { useContext, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { clearMenuPoint, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { isMenuKey, menuPoint } from "./evidence-menu.tsx";
import * as api from "./api.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import * as local from "./attention.ts";
import { agentSettingsId, wakeInterval } from "./attentiveness.tsx";
import { session } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import "./agent-menu.css";
import { remoteAttention } from "./remote-attention.ts";
import { retireAgent, retireBlockReason } from "./agent-retire.tsx";
import { detachAgent } from "./rail-drag.ts";
import { indexOf, Live } from "./facts.ts";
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
  menu.scrollTop = 0;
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
    event.currentTarget
      .querySelector<HTMLButtonElement>(`[aria-keyshortcuts="${event.key}"]:not([aria-disabled="true"])`)
      ?.click();
  } else {
    onMenuKeys(event);
    revealMenuFocus(event);
  }
}

function revealMenuFocus(event: KeyboardEvent<HTMLDivElement>) {
  const focused = document.activeElement;
  if (event.defaultPrevented && focused instanceof HTMLElement && event.currentTarget.contains(focused))
    focused.scrollIntoView({ block: "nearest" });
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
        {open && (
          <>
            <div className="agent-action-target" aria-hidden="true" title={name}>
              {name}
            </div>
            {children(() => ref.current?.hidePopover())}
          </>
        )}
      </div>
    </>
  );
}

function DetachAction({ t, close, peer }: { t: TrajectoryInfo; close: () => void; peer: string | undefined }) {
  const live = useContext(Live);
  if (t.detached || (t.parent_seq === null && !t.started_by)) return null;
  return (
    <button
      role="menuitem"
      disabled={!live}
      title="Separate from the parent’s Stop, Leave and Retire actions"
      onClick={() => (close(), void detachAgent(t, peer))}
    >
      Detach
    </button>
  );
}

function menuScope(t: TrajectoryInfo, peer?: string) {
  return peer === undefined
    ? { actions: local, record: paths.trajectory(t.name) }
    : { actions: remoteAttention(peer), record: paths.remote(`${peer}/${t.id}`) };
}

// Keep cross-directory origins reachable even when the roster places them in a separate tree.
export function OriginAction({
  origin,
  fork,
  peer,
  close,
}: {
  origin: { name: string; id: string; cwd?: string };
  fork: boolean;
  peer?: string;
  close: () => void;
}) {
  const path = peer ? paths.remote(`${peer}/${origin.id}`) : paths.trajectory(origin.id);
  return (
    <button
      role="menuitem"
      title={origin.cwd}
      onClick={(event) => {
        close();
        (event.shiftKey ? openSplit : go)(path);
      }}
    >
      <span>
        {fork ? "Forked from" : "Started by"} <bdi>{origin.name}</bdi>
      </span>
    </button>
  );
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
      <button
        role="menuitem"
        onClick={() => (close(), go(peer ? paths.remote(peer, paths.nucleus(t.id)) : paths.nucleus(t.id)))}
      >
        <span>Open in Nucleus</span>
      </button>
      {peer === undefined && <LocalAgentViews state={state} t={t} close={close} />}
      <button
        role="menuitem"
        className="agent-action-break"
        aria-keyshortcuts="p"
        onClick={() => (void actions.togglePin(t), close())}
      >
        <span>{pinned ? "Unpin" : "Pin"}</span> <Kbd of={KEYS.agentMenu.pin} />
      </button>
      <DetachAction peer={peer} t={t} close={close} />
      {!archived && (
        <>
          <div className="agent-snooze-note">Snoozing won’t pause work</div>
          {snoozed !== undefined ? (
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
          )}
        </>
      )}
      {archived ? (
        <button
          role="menuitem"
          className="agent-action-break"
          aria-keyshortcuts="d"
          onClick={() => (actions.notDone(t.id), close())}
        >
          <span>Restore</span> <Kbd of={KEYS.agentMenu.done} />
        </button>
      ) : (
        <button
          role="menuitem"
          className="agent-action-break"
          aria-keyshortcuts="d"
          aria-disabled={Boolean(archiveReason)}
          onClick={() => (close(), actions.archiveAgent(state, t.name))}
        >
          <span>
            Leave <small>{archiveReason ?? "Includes eligible descendants · reversible"}</small>
          </span>{" "}
          <Kbd of={KEYS.agentMenu.done} />
        </button>
      )}
      <button
        role="menuitem"
        className="agent-retire-item"
        aria-disabled={Boolean(retirementReason)}
        onClick={() => (
          close(),
          retirementReason ? api.showRefusal(retirementReason) : void retireAgent(state, t, peer)
        )}
      >
        <span>
          Retire <small>{retirementReason ?? "Permanent · review before retiring"}</small>
        </span>
      </button>
    </>
  );
}

// Reuse the open record when possible (including its selected entry). Otherwise
// the palette opener waits for this exact UUID, never a new holder of the name.
function openAgentSettings(t: TrajectoryInfo) {
  const id = agentSettingsId(t);
  const trigger = document.querySelector<HTMLButtonElement>(`.record-head .head-more[popovertarget="${id}"]`);
  if (!trigger) return go(`${paths.trajectory(t.id)}?open=${id}`);
  trigger.focus({ preventScroll: true });
  if (!document.getElementById(id)?.matches(":popover-open")) trigger.click();
}

export const retryAgent = (name: string) => api.operation("send", { message: "Please try again.", to: [name] });

function LocalAgentViews({ state, t, close }: { state: HostState; t: TrajectoryInfo; close: () => void }) {
  const live = useContext(Live);
  const parent = indexOf(state).byName.get(t.parent ?? t.started_by ?? "");
  return (
    <>
      {parent && !parent.sideThread && parent.cwd !== t.cwd && (
        <OriginAction origin={parent} fork={!!t.parent} close={close} />
      )}
      <AnchorMenuAction agent={t} close={close} />
      {!networkPeer && session()?.person.role === "owner" && (
        <button role="menuitem" disabled={!live} onClick={() => (close(), openAgentSettings(t))}>
          <span>
            Agent settings…
            <small>
              {(t.model ?? state.model).split("/").pop()} · Idle wake {wakeInterval(t.idle_wake_ms)}
            </small>
          </span>
        </button>
      )}
    </>
  );
}
