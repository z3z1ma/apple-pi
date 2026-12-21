import { useRailSort } from "./rail-layout.tsx";
// The Needs You sheet: one waiting item at a time over the current view, oldest first, with its evidence and the
// host's own control for its kind. Answering records what the other paths record and moves to the next item.
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import * as api from "./api.ts";
import { type HostState } from "./api.ts";
import { deferNeed, useDeferredNeeds, type Need } from "./attention.ts";
import { busy, Live } from "./facts.ts";
import { Workspace } from "./instruments.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { DecisionCard } from "./decision-card.tsx";
import "./sheet.css";

// Services that did not start after an interrupted shutdown: start them all, or leave them until their files change.
function Services({ need, onDone }: { need: Extract<Need, { services: unknown }>; onDone: (receipt: string) => void }) {
  const live = useContext(Live);
  const answer = async (start: boolean, button: HTMLElement) => {
    const result = await busy(button, api.answerServices(start));
    if (result) onDone(result.text);
  };
  return (
    <>
      <Question text={`Start ${need.what}?`} />
      <p className="facts">{need.detail}</p>
      <div className="primary-row">
        <button className="btn primary send" disabled={!live} onClick={(e) => answer(true, e.currentTarget)}>
          Start
        </button>
        <button className="btn" disabled={!live} onClick={(e) => answer(false, e.currentTarget)}>
          Leave
        </button>
      </div>
    </>
  );
}

const Question = ({ text }: { text: string }) => <h2 className="question">{text}</h2>;

function plainKey(event: KeyboardEvent) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event.target);
}

// Host actions and answer semantics are identical in the queue and the Catch up feed.
export function NeedResponse({
  state,
  need,
  onDone,
}: {
  state: HostState;
  need: Need;
  onDone: (receipt: string) => void;
}) {
  if (need.peerDeferred !== undefined) return null; // Only the owning host can answer a remote item.
  if ("services" in need) return <Services need={need} onDone={onDone} />;
  if ("elicitation" in need) {
    const consultation = state.consultations?.find((c) => c.elicitationId === need.elicitation.id);
    return (
      <DecisionCard
        type={consultation ? "consultation" : "elicitation"}
        id={consultation?.id ?? need.elicitation.id}
        state={state}
        surface="sheet"
        initiallyOpen
        onDone={onDone}
      />
    );
  }
  return (
    <DecisionCard
      type="consultation"
      id={need.consultation.id}
      state={state}
      surface="sheet"
      initiallyOpen
      onDone={onDone}
    />
  );
}

function taskLabel(state: HostState, task: number) {
  return state.tasks.find((t) => t.id === task)?.title ?? `Task ${task}`;
}

function NeedAuthor({ state, need }: { state: HostState; need: Need }) {
  const { open } = useContext(Workspace);
  if ("services" in need) return null;
  return (
    <p className="who">
      {need.who && <Mark state={state} name={need.who} size="sm" />}
      {need.who && <b data-agent={need.who}>{need.who}</b>}
      {need.task !== null && (
        <button className="link" onClick={() => open(`task:${need.task}`)}>
          {taskLabel(state, need.task)}
        </button>
      )}
      <When at={need.at} />
    </p>
  );
}

function sheetEntryFocus(page: HTMLDialogElement) {
  const answer = page.querySelector<HTMLTextAreaElement>(".item .elicit-reply textarea:not(:disabled)");
  // A short question remains ready to type into, but focus must not scroll past its evidence.
  if (answer && answer.getBoundingClientRect().bottom <= page.getBoundingClientRect().bottom) return answer;
  return page.querySelector<HTMLElement>(".sheet-start");
}

// Return to the evidence when the form needs more room than the sheet.
// Preserve focus on the queue chrome if it is still mounted (e.g. repeated Next presses).
function useSheetReadingStart(dialog: RefObject<HTMLDialogElement | null>, open: boolean, key: string | undefined) {
  useLayoutEffect(() => {
    const page = dialog.current;
    if (!open || !page) return;
    const opening = !page.open;
    const onHeader = page.querySelector(".sheet-h")?.contains(document.activeElement);
    if (opening) {
      page.returnValue = "";
      page.showModal();
    }
    page.scrollTop = 0;
    if (opening || !onHeader) sheetEntryFocus(page)?.focus({ preventScroll: true });
  }, [dialog, open, key]);
}

function Dismiss({ need, done }: { need: Need | undefined; done: (receipt: string) => void }) {
  const live = useContext(Live);
  const [pending, setPending] = useState(false);
  if (!need || "services" in need || need.kind === "Weigh in") return null; // Leave is already the explicit no-start action.
  const dismiss = async () => {
    setPending(true);
    try {
      const result = await api.dismissNeed(need);
      if (result) done(result.text);
    } catch (error) {
      api.showRefusal(String(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <button
      className="btn small"
      title="Close permanently without answering or waking an agent"
      disabled={!live || pending}
      onClick={dismiss}
    >
      Dismiss
    </button>
  );
}

function QueuePosition({ index, total }: { index: number; total: number }) {
  return (
    <span className="count" role="status">
      {total > 1 && `${index + 1} of ${total}`}
    </span>
  );
}

function useQueue(needs: Need[], answered: string[], at: string | null) {
  const deferred = useDeferredNeeds(needs);
  const sortActive = useRailSort("needs"),
    sortLater = useRailSort("deferred");
  return useMemo(() => {
    const excluded = new Set(answered);
    const remaining = needs.filter((item) => !excluded.has(item.key));
    const active = sortActive(
      remaining.filter((item) => !deferred.has(item.key)),
      (item) => item.key,
    );
    const later = sortLater(
      remaining.filter((item) => deferred.has(item.key)),
      (item) => item.key,
    );
    const list = [...active, ...later];
    const index = Math.max(
      0,
      list.findIndex((item) => item.key === at),
    );
    return { list, index, active, later, need: list[index] };
  }, [needs, answered, at, deferred, sortActive, sortLater]);
}

function Deferral({ queue, visit }: { queue: ReturnType<typeof useQueue>; visit: (key: string) => void }) {
  const { need, later, active, index } = queue;
  if (!need) return null;
  const deferred = index >= active.length;
  function change(item: Need) {
    deferNeed(item, !deferred);
    // Restoring keeps the reader on this item. Deferring advances only to
    // another active item, never to a different already-deferred question.
    const next = deferred ? item : (active[index + 1] ?? active.find((n) => n.key !== item.key) ?? item);
    visit(next.key);
  }
  return (
    <>
      {later.length > 0 && (
        <select
          className="deferred-picker"
          aria-label="Revisit deferred"
          value=""
          onChange={(e) => visit(e.target.value)}
        >
          <option value="" disabled>
            Deferred ({later.length})
          </option>
          {later.map((item) => (
            <option key={item.key} value={item.key}>
              {item.who && `${item.who} · `}
              {item.what.slice(0, 100)}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="btn small"
        title={deferred ? "Return to the active queue" : "Keep pending for later, just for you"}
        onClick={() => change(need)}
      >
        {deferred ? "Restore" : "Defer"}
      </button>
    </>
  );
}

function DeferredStatus({ queue }: { queue: ReturnType<typeof useQueue> }) {
  if (queue.index < queue.active.length) return null;
  return (
    <p className="facts" role="status">
      Deferred for you · still pending. Restore to put it back in the active queue.
    </p>
  );
}

function nextShortcut(event: KeyboardEvent) {
  if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.shiftKey) return false;
  return event.altKey ? event.code === "KeyN" : event.key === "n" && plainKey(event);
}

export function NeedsSheet({ state, needs }: { state: HostState; needs: Need[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useContext(Workspace);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [answered, setAnswered] = useState<string[]>([]);
  const [receipt, setReceipt] = useState("");
  const queue = useQueue(needs, answered, at);
  const { list, index, need } = queue;
  const key = need?.key;
  useSheetReadingStart(dialog, open, key);

  useEffect(() => {
    const open = (event: Event) => {
      setAt((event as CustomEvent<string | undefined>).detail ?? null);
      setAnswered([]);
      setReceipt("");
      setOpen(true);
    };
    addEventListener("needs", open);
    return () => removeEventListener("needs", open);
  }, []);

  const close = () => dialog.current!.close("");
  // Do not switch out a form being edited when another window reorders the queue.
  useLayoutEffect(() => {
    if (open && key && at !== key) setAt(key);
  }, [open, key, at]);
  const later = () => list.length > 1 && setAt(list[(index + 1) % list.length]?.key ?? null);
  function done(line: string) {
    if (!need) return;
    setReceipt(line);
    setAnswered((keys) => [...keys, need.key]);
    setAt((current) =>
      current === at || current === need.key
        ? (list[index + 1]?.key ?? list.find((item) => item.key !== need.key)?.key ?? null)
        : current,
    );
  }
  function onKeyDown(event: KeyboardEvent) {
    if (nextShortcut(event)) {
      event.preventDefault();
      later();
    }
    event.stopPropagation();
  }

  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-label="Needs you"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.currentTarget.close("return");
      }}
      onClose={() => setOpen(false)}
    >
      {open && (
        <Workspace.Provider value={{ ...workspace, open: (ref, from) => (close(), workspace.open(ref, from)) }}>
          <header className="sheet-h">
            <span className="label">
              <i className="attn-sq" />
              Needs you
            </span>
            <QueuePosition index={index} total={list.length} />
            <Deferral queue={queue} visit={setAt} />
            {list.length > 1 && (
              <button className="btn small later" onClick={later}>
                Next <Kbd of={KEYS.needs.later} />
              </button>
            )}
            <button className="btn small" onClick={() => dialog.current!.close("return")}>
              Close <Kbd of={KEYS.needs.close} />
            </button>
          </header>
          {receipt && (
            <p className="receipt" role="status">
              <span className="seal">recorded</span>
              {receipt}
            </p>
          )}
          {need ? (
            <article
              key={need.key}
              className="item sheet-start"
              tabIndex={-1}
              aria-label={need.kind}
              data-kind={need.kind}
              style={need.who ? agentStyle(state, need.who) : undefined}
            >
              <div className="sheet-origin">
                <NeedAuthor state={state} need={need} />
                <Dismiss key={key} need={need} done={done} />
              </div>
              <DeferredStatus queue={queue} />
              <NeedResponse state={state} need={need} onDone={done} />
              <div className="refusals" />
            </article>
          ) : (
            <p className="clear sheet-start" tabIndex={-1}>
              Nothing waits
            </p>
          )}
        </Workspace.Provider>
      )}
    </dialog>
  );
}
