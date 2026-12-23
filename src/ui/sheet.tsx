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
import { ask } from "./controls.tsx";
import { Live } from "./facts.ts";
import { Workspace } from "./instruments.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { When } from "./shell.tsx";
import { useDecisionWrite } from "./decision-write.tsx";
import { DecisionCard } from "./decision-card.tsx";
import { go, paths } from "./route.ts";
import { decisionFeedback, useDecisionDraft } from "./decision-drafts.ts";
import { sameAnswer } from "./decision-field-model.ts";
import "./sheet.css";

// Services that did not start after an interrupted shutdown: start them all, or leave them until their files change.
function Services({ need, onDone }: { need: Extract<Need, { services: unknown }>; onDone: (receipt: string) => void }) {
  const live = useContext(Live);
  const [pending, setPending] = useState(false);
  const answer = async (start: boolean) => {
    setPending(true);
    try {
      const result = await api.answerServices(start);
      if (result) onDone(result.text);
    } catch (error) {
      api.showRefusal(String(error));
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <Question text={`Start ${need.what}?`} />
      <p className="facts">{need.detail}</p>
      <div className="primary-row" aria-busy={pending}>
        <button className="btn primary send" disabled={!live || pending} onClick={() => answer(true)}>
          {need.services.length > 1 ? "Start all" : "Start"}
        </button>
        <button className="btn" disabled={!live || pending} onClick={() => answer(false)}>
          Leave stopped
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

type DismissProps = { need: Need; done: (receipt: string) => void };
function Dismiss({ need, done }: DismissProps) {
  if ("services" in need || need.kind === "Weigh in" || need.peerDeferred !== undefined) return null; // Leave is already the explicit no-start action.
  return <DismissButton need={need} done={done} />;
}
function DismissButton({ need, done }: { need: Exclude<Need, { services: unknown }>; done: DismissProps["done"] }) {
  const live = useContext(Live);
  const record = "elicitation" in need ? need.elicitation : need.consultation;
  const status = useDecisionWrite(record, done);
  const dismiss = async (button: HTMLButtonElement) => {
    const confirmed = await ask(
      "Dismiss without answering?",
      [
        `${need.who ? `${need.who} · ` : ""}${need.what}`,
        "This permanently closes the request without sending an answer or waking the requester.",
      ],
      "Dismiss permanently",
    );
    // A revised question gets a fresh trigger; an old confirmation cannot apply to its replacement.
    if (!confirmed || !button.isConnected || button.disabled) return;
    await status.commit("dismiss");
  };
  return (
    <button
      className="btn small"
      title="Close permanently without answering or waking an agent"
      disabled={!live || status.locked}
      aria-haspopup="dialog"
      onClick={(event) => dismiss(event.currentTarget)}
    >
      Dismiss
    </button>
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

function QueueDraft({ need }: { need: Exclude<Need, { services: unknown }> }) {
  const record = "elicitation" in need ? need.elicitation : undefined;
  const { draft, initialAnswer, progress } = useDecisionDraft(
    record ? `${need.key}:${record.revision ?? 1}` : need.key,
    record?.spec,
  );
  if (progress) return <small>{progress}</small>;
  const changed = record
    ? record.spec.fields.some((field) => !sameAnswer(field, initialAnswer[field.id], draft.answer[field.id]))
    : !!draft.answer.decision;
  return changed || draft.imported || decisionFeedback(draft) ? <small>Draft answer</small> : null;
}

type QueueControls = { queue: ReturnType<typeof useQueue>; visit: (key: string) => void };

// On a narrow screen the position doubles as a native jump menu. Keep the same groups and order as the rail.
function QueuePosition({ queue, visit }: QueueControls) {
  const { index, list, active, later } = queue;
  if (list.length < 2) return null;
  const position = `${index + 1} of ${list.length}`;
  function group(label: string, items: Need[]) {
    if (!items.length) return null;
    return (
      <optgroup label={`${label} (${items.length})`}>
        {items.map((item) => (
          <option key={item.key} value={item.key}>
            {item.who && `${item.who} · `}
            {item.what.slice(0, 100)}
          </option>
        ))}
      </optgroup>
    );
  }
  return (
    <>
      <span className="count" role="status">
        {position}
      </span>
      <select
        className="queue-picker"
        style={{ width: `calc(${position.length}ch + 42px)` }}
        aria-label={`Jump to request, ${position}`}
        value=""
        onChange={(e) => visit(e.target.value)}
      >
        <option value="" disabled>
          {position}
        </option>
        {group("Pending", active)}
        {group("Deferred", later)}
      </select>
    </>
  );
}

function moveQueueFocus(event: KeyboardEvent<HTMLElement>) {
  if (!plainKey(event) || event.shiftKey) return;
  const rows = [...event.currentTarget.querySelectorAll("button")];
  const index = rows.findIndex((row) => row === event.target);
  if (index < 0) return;
  const destinations = new Map([
    ["Home", 0],
    ["End", rows.length - 1],
    ["ArrowUp", index - 1],
    ["ArrowDown", index + 1],
  ]);
  const to = destinations.get(event.key);
  if (to === undefined) return;
  event.preventDefault();
  rows[to]?.focus();
}

function QueueIndex({
  queue,
  state,
  visit,
  close,
}: QueueControls & {
  state: HostState;
  close: () => void;
}) {
  const nav = useRef<HTMLElement>(null);
  const { active, later, need } = queue;
  useLayoutEffect(() => {
    const list = nav.current;
    const current = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !current) return;
    function reveal() {
      if (!list || !current || !list.clientHeight) return;
      const top = current.offsetTop;
      if (top < list.scrollTop || top + current.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = top - list.clientHeight / 2;
    }
    // The parent opens the dialog after this child mounts; also reveal on a switch from the compact picker.
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    reveal();
    return () => observer.disconnect();
  }, [need?.key, queue.index, active.length]);
  function group(title: string, items: Need[]) {
    if (!items.length) return null;
    return (
      <>
        <h3>
          {title} <span className="count">{items.length}</span>
        </h3>
        {items.map((item) => (
          <button
            key={item.key}
            aria-current={item === need || undefined}
            title={item.what}
            onClick={() => visit(item.key)}
          >
            <span>
              {item.who && <Mark state={state} name={item.who} size="xs" />}
              <bdi>{item.who ?? "Workspace"}</bdi>
              {!("services" in item) && item.kind !== "Weigh in" && <QueueDraft need={item} />}
            </span>
            <strong>{item.what}</strong>
            <span>
              {item.kind}
              {item.task !== null && ` · #${item.task}`} · <When at={item.at} />
            </span>
          </button>
        ))}
      </>
    );
  }
  return (
    <aside className="sheet-queue">
      <nav aria-label="Pending requests" ref={nav} onKeyDown={moveQueueFocus}>
        {group("Pending", active)}
        {group("Deferred", later)}
      </nav>
      <footer>
        <button
          className="link"
          onClick={() => {
            close();
            go(paths.decisions);
          }}
        >
          Decision history ↗
        </button>
        <button
          className="link"
          onClick={() => {
            close();
            go(paths.catchUp);
          }}
        >
          Catch up ↗
        </button>
      </footer>
    </aside>
  );
}

function Deferral({ queue, visit }: QueueControls) {
  const { need, active, index } = queue;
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
    <button
      type="button"
      className="btn small"
      title={deferred ? "Return to the active queue" : "Keep pending for later, just for you"}
      onClick={() => change(need)}
    >
      {deferred ? "Restore" : "Defer"}
    </button>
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
  const [receipt, setReceipt] = useState<{ line: string; path: string | undefined }>();
  const queue = useQueue(needs, answered, at);
  const { list, index, need } = queue;
  const key = need?.key;
  useSheetReadingStart(dialog, open, key);

  useEffect(() => {
    const open = (event: Event) => {
      setAt((event as CustomEvent<string | undefined>).detail ?? null);
      setAnswered([]);
      setReceipt(undefined);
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
    const path =
      "services" in need
        ? undefined
        : "elicitation" in need
          ? paths.decision("elicitation", need.elicitation.id)
          : paths.decision("consultation", need.consultation.id);
    setReceipt({ line, path });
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
            <QueuePosition queue={queue} visit={setAt} />
            <Deferral queue={queue} visit={setAt} />
            {list.length > 1 && (
              <div className="queue-step">
                <button className="btn small" onClick={() => setAt(list.at(index - 1)!.key)}>
                  Previous
                </button>
                <button className="btn small later" onClick={later}>
                  Next{" "}
                  <span className="queue-hint">
                    <Kbd of={KEYS.needs.later} />
                  </span>
                </button>
              </div>
            )}
            <button className="btn small sheet-close" onClick={() => dialog.current!.close("return")}>
              Close <Kbd of={KEYS.needs.close} />
            </button>
          </header>
          {list.length > 1 && <QueueIndex queue={queue} state={state} visit={setAt} close={close} />}
          <div className="sheet-reader">
            {receipt && (
              <p className="receipt" role="status">
                {receipt.line}
                {receipt.path && (
                  <button
                    className="link"
                    onClick={() => {
                      close();
                      go(receipt.path!);
                    }}
                  >
                    View record ↗
                  </button>
                )}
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
                  <Dismiss
                    key={"elicitation" in need ? need.elicitation.revision : undefined}
                    need={need}
                    done={done}
                  />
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
          </div>
        </Workspace.Provider>
      )}
    </dialog>
  );
}
