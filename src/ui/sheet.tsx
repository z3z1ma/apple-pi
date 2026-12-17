import { useRailSort } from "./rail-layout.tsx";
import { personAddress, recipientLabel } from "./identity.ts";
// The Needs You sheet: one waiting item at a time over the current view, oldest first, with its evidence and the
// host's own control for its kind. Answering records what the other paths record and moves to the next item.
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import * as api from "./api.ts";
import { type HostState, type HumanRequest, type TaskFile } from "./api.ts";
import { validateInstrument, viewBlocks } from "../instruments/validate.ts";
import { deferNeed, useDeferredNeeds, type Need } from "./attention.ts";
import { busy, Live } from "./facts.ts";
import { AgentView, agentHome, Linked, refPattern, RefChip, taskHome, Workspace } from "./instruments.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, Mark, viewTitle } from "./marks.tsx";
import { When } from "./shell.tsx";
import { DecisionCard } from "./decision-card.tsx";
import "./sheet.css";

function arrival(state: HostState, name: string) {
  return state.trajectories.find((t) => t.name === name)?.state === "running"
    ? `${name} reads it after this step`
    : `wakes ${name} now`;
}

// A written answer: refused in place when empty, sent with Enter as in the composer.
function Words({
  placeholder,
  verb,
  onSend,
  draft,
  save,
}: {
  placeholder: string;
  verb: string;
  onSend: (text: string) => Promise<boolean>;
  draft: string;
  save: (text: string) => void;
}) {
  const live = useContext(Live);
  const input = useRef<HTMLTextAreaElement>(null);
  const [refused, setRefused] = useState("");
  const locked = useRef(false);
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!live || locked.current) return;
    const field = input.current!;
    const text = field.value.trim();
    if (!text) return setRefused("Nothing to send");
    setRefused("");
    locked.current = true;
    try {
      if (await busy(field.form!, onSend(text))) save("");
    } catch (error) {
      setRefused(String(error));
    } finally {
      locked.current = false;
    }
  }
  return (
    <form className="words" onSubmit={submit}>
      <textarea
        ref={input}
        name="answer"
        rows={3}
        defaultValue={draft}
        aria-label={placeholder}
        placeholder={placeholder}
        disabled={!live}
        onInput={(event) => {
          save(event.currentTarget.value);
          setRefused("");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) submit();
          }
        }}
      />
      {refused && (
        <p className="refused" role="alert">
          {refused}
        </p>
      )}
      <div className="act">
        <button className="btn primary send" disabled={!live}>
          {verb} <Kbd of={KEYS.needs.answer} />
        </button>
      </div>
    </form>
  );
}

function saveDraft(drafts: Map<string, string>, key: string, text: string) {
  if (text) drafts.set(key, text);
  else drafts.delete(key);
}

function requestEvidence(request: HumanRequest) {
  return [
    ...new Set([
      ...(request.body.match(refPattern) ?? []),
      ...(request.refs ? (JSON.parse(request.refs) as string[]) : []),
    ]),
  ];
}

function answerDestination(request: HumanRequest) {
  const to = request.sender ?? (request.person_id ? personAddress(request.person_id) : null);
  return {
    to,
    label: `Answer ${to ? recipientLabel(to) : `task ${request.task_id}`}`,
    compose: Boolean(request.sender || !request.person_id),
  };
}
function Ask({
  state,
  need,
  request,
  onDone,
  onCompose,
  drafts,
  feed,
}: {
  feed: boolean;
  state: HostState;
  need: Need;
  request: HumanRequest;
  drafts: Map<string, string>;
  onDone: (receipt: string) => void;
  onCompose: (request: HumanRequest, here?: boolean) => void;
}) {
  const workspace = useContext(Workspace);
  const refs = requestEvidence(request);
  const question = request.body
    .replace(refPattern, "")
    .replace(/[ \t]+$/gm, "")
    .trim();
  const { to, label, compose } = answerDestination(request);
  async function send(text: string) {
    const body = to
      ? { message: text, to: [to], answers: request.id }
      : { message: text, task: request.task_id, broadcast: false, to: [], answers: request.id };
    const result = await api.operation("send", body);
    if (!result) return false;
    const id = /message (\d+)/.exec(result.text)?.[1];
    onDone(
      [
        id ? `message ${id}` : result.text,
        `answers request ${request.id}`,
        request.sender
          ? arrival(state, request.sender)
          : to
            ? `sent to ${recipientLabel(to)}`
            : `kept on task ${request.task_id}`,
      ].join(" · "),
    );
    return true;
  }
  return (
    <>
      {request.sender && (feed || viewBlocks(request.body).length) ? (
        // A draft from a view in the request answers it in the composer.
        <Workspace.Provider
          value={{ ...workspace, draft: (draft) => (workspace.draft(draft), onCompose(request, true)) }}
        >
          <Linked text={request.body} said={{ ref: `message:${request.id}`, agent: request.sender }} />
          {request.refs && <Evidence refs={JSON.parse(request.refs)} />}
        </Workspace.Provider>
      ) : (
        <>
          <Question text={question || need.what} />
          {refs.length > 0 && <Evidence refs={refs} />}
        </>
      )}
      <Words
        placeholder={label}
        verb={label}
        onSend={send}
        draft={drafts.get(need.key) ?? ""}
        save={(text) => saveDraft(drafts, need.key, text)}
      />
      {compose && !feed && (
        <p className="aside">
          <button className="link" onClick={() => onCompose(request)}>
            Answer in the composer
          </button>
        </p>
      )}
    </>
  );
}

type Decision = { question: string; options: { id: string; label: string }[]; note: boolean };

// The open single choices of a view, with whether the view's binding sends a note along; a queue is drawn by the view.
function decisions(file: TaskFile, open: string[]): Decision[] {
  const result = file.ok ? validateInstrument(file.text) : null;
  if (!result?.ok) return [];
  return Object.values(result.spec.elements).flatMap((el) => {
    const props = el.props as { question: string; options: Decision["options"]; items?: unknown };
    const select = [el.on?.select ?? []].flat()[0];
    if (
      el.type !== "Choice" ||
      props.items !== undefined ||
      select?.action !== "choose" ||
      !open.includes(props.question)
    )
      return [];
    return [
      {
        question: props.question,
        options: props.options,
        note: typeof (select.params?.note as { $state?: unknown } | undefined)?.$state === "string",
      },
    ];
  });
}

// A view's choice: the question once, its options on numbered keys, then the view itself as the evidence.
function Choose({
  state,
  need,
  onDone,
}: {
  state: HostState;
  need: Extract<Need, { choice: unknown }>;
  onDone: (receipt: string) => void;
}) {
  const live = useContext(Live);
  const task = state.tasks.find((t) => t.id === need.choice.task);
  const { text } = need.choice;
  const home =
    text !== null
      ? { task: null, agent: need.choice.agent, dir: "" }
      : need.choice.agent !== null
        ? agentHome(need.choice.agent, need.choice.path)
        : task && taskHome(task);
  const [file, setFile] = useState<TaskFile>();
  const note = useRef<HTMLInputElement>(null);
  useEffect(
    () =>
      void (text !== null ? setFile({ ok: true, text, revision: "" }) : api.taskFile(need.choice.path).then(setFile)),
    [need.choice.path],
  );
  if (!file) return null;
  const asked = decisions(file, need.choice.questions);
  const revision = file.revision;
  async function choose(option: string, button: HTMLElement) {
    const writtenNote = note.current?.value;
    const result = await busy(
      button,
      api.choose({
        ...(need.choice.task !== null ? { task: need.choice.task } : {}),
        path: need.choice.path,
        revision,
        option,
        ...(writtenNote ? { note: writtenNote } : {}),
      }),
    );
    if (result) onDone(result.text);
  }
  return (
    <>
      {asked.map((decision) => (
        <section key={decision.question} className="decide">
          <Question text={decision.question} />
          <div className="options" role="group" aria-label={decision.question}>
            {decision.options.map((o, i) => (
              <button key={o.id} className="btn option" disabled={!live} onClick={(e) => choose(o.id, e.currentTarget)}>
                <Kbd of={{ ...KEYS.needs.option, keys: [[String(i + 1)]] }} />
                {o.label}
              </button>
            ))}
          </div>
          {decision.note && <input ref={note} className="note" placeholder="Note" aria-label="Note" disabled={!live} />}
        </section>
      ))}
      {home && (
        <div className="view evidence-view" data-asked={asked.length > 0 || undefined}>
          <AgentView
            path={need.choice.path}
            file={file}
            home={home}
            onChosen={(result) => result && onDone(result.text)}
          />
        </div>
      )}
    </>
  );
}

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

// Whose view it is: its owner, or the agent that created its task.

const Question = ({ text }: { text: string }) => <h2 className="question">{text}</h2>;

function Evidence({ refs }: { refs: string[] }) {
  return (
    <section className="refs">
      <span className="label">Evidence</span>
      {refs.map((ref) => (
        <RefChip key={ref} value={ref} />
      ))}
    </section>
  );
}

function plainKey(event: KeyboardEvent) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event.target);
}

function StructuredNeed({ state, need, onDone }: { state: HostState; need: Need; onDone: (receipt: string) => void }) {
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
  if ("consultation" in need)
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
  return null;
}

// Host actions and answer semantics are identical in the queue and the Catch up feed.
export function NeedResponse({
  state,
  need,
  drafts,
  onDone,
  onCompose,
  feed = false,
}: {
  feed?: boolean;
  state: HostState;
  need: Need;
  drafts: Map<string, string>;
  onDone: (receipt: string) => void;
  onCompose: (request: HumanRequest, here?: boolean) => void;
}) {
  if (need.peerDeferred !== undefined) return null; // Only the owning host can answer a remote item.
  if ("request" in need)
    return (
      <Ask
        feed={feed}
        state={state}
        need={need}
        request={need.request}
        drafts={drafts}
        onDone={onDone}
        onCompose={onCompose}
      />
    );
  if ("choice" in need) return <Choose state={state} need={need} onDone={onDone} />;
  if ("services" in need) return <Services need={need} onDone={onDone} />;
  return <StructuredNeed state={state} need={need} onDone={onDone} />;
}

function taskLabel(state: HostState, task: number) {
  return state.tasks.find((t) => t.id === task)?.title ?? `Task ${task}`;
}

function NeedAuthor({ state, need }: { state: HostState; need: Need }) {
  const { open } = useContext(Workspace);
  const from = "choice" in need && need.choice.text === null ? viewTitle(need.choice.path) : need.who;
  if ("services" in need) return null;
  return (
    <p className="who">
      {need.who && <Mark state={state} name={need.who} size="sm" />}
      {from && <b data-agent={need.who ?? undefined}>{from}</b>}
      {"request" in need && <RefChip value={`message:${need.request.id}`} />}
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
  const answer = page.querySelector<HTMLTextAreaElement>(".item .words textarea:not(:disabled)");
  // A short request remains ready to type into, but focus must not scroll past its evidence.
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

export function NeedsSheet({
  state,
  needs,
  onCompose,
}: {
  state: HostState;
  needs: Need[];
  onCompose: (request: HumanRequest, here?: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useContext(Workspace);
  const drafts = useRef(new Map<string, string>());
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
    drafts.current.delete(need.key);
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
    } else if (/^[1-9]$/.test(event.key) && plainKey(event)) {
      const option = dialog.current!.querySelectorAll<HTMLElement>(".item .option")[Number(event.key) - 1];
      if (option) {
        event.preventDefault();
        option.focus();
      }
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
              <NeedResponse
                state={state}
                need={need}
                drafts={drafts.current}
                onDone={done}
                onCompose={(request, here) => (close(), onCompose(request, here))}
              />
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
