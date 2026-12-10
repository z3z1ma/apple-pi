// The Needs You sheet: one waiting item at a time over the current view, oldest first, with its evidence and the
// host's own control for its kind. Answering records what the other paths record and moves to the next item.
import { useContext, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { type HostState, type HumanRequest, type TaskFile } from "./api.ts";
import { validateInstrument, viewBlocks } from "../instruments/validate.ts";
import type { Need } from "./attention.ts";
import { busy, Live } from "./facts.ts";
import { AgentView, agentHome, Linked, refPattern, RefChip, taskHome, Workspace } from "./instruments.tsx";
import { Kbd, KEYS, typing } from "./keys.tsx";
import { agentStyle, Mark, viewTitle } from "./marks.tsx";
import { When } from "./shell.tsx";
import { ElicitationForm } from "./elicitation.tsx";
import { ConsultationDecision, ConsultationEvidence } from "./consultation.tsx";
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
}: {
  placeholder: string;
  verb: string;
  onSend: (text: string) => Promise<boolean>;
}) {
  const live = useContext(Live);
  const input = useRef<HTMLTextAreaElement>(null);
  const [refused, setRefused] = useState("");
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const field = input.current!;
    const text = field.value.trim();
    if (!text) return setRefused("Nothing to send");
    setRefused("");
    if (await busy(field.form!, onSend(text))) field.value = "";
  }
  return (
    <form className="words" onSubmit={submit}>
      <textarea
        ref={input}
        name="answer"
        rows={3}
        autoFocus
        placeholder={placeholder}
        disabled={!live}
        onInput={() => setRefused("")}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {refused && <p className="refused">{refused}</p>}
      <div className="act">
        <button className="btn primary send" disabled={!live}>
          {verb} <Kbd of={KEYS.needs.answer} />
        </button>
      </div>
    </form>
  );
}

function Ask({
  state,
  need,
  request,
  onDone,
  onCompose,
}: {
  state: HostState;
  need: Need;
  request: HumanRequest;
  onDone: (receipt: string) => void;
  onCompose: (request: HumanRequest, here?: boolean) => void;
}) {
  const workspace = useContext(Workspace);
  const refs = [
    ...new Set([
      ...(request.body.match(refPattern) ?? []),
      ...(request.refs ? (JSON.parse(request.refs) as string[]) : []),
    ]),
  ];
  const question = request.body
    .replace(refPattern, "")
    .replace(/[ \t]+$/gm, "")
    .trim();
  const to = request.sender;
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
        to ? arrival(state, to) : `kept on task ${request.task_id}`,
      ].join(" · "),
    );
    return true;
  }
  return (
    <>
      {request.sender && viewBlocks(request.body).length ? (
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
        placeholder={`Answer ${to ?? `task ${request.task_id}`}`}
        verb={`Answer ${to ?? `task ${request.task_id}`}`}
        onSend={send}
      />
      <p className="aside">
        <button className="link" onClick={() => onCompose(request)}>
          Answer in the composer
        </button>
      </p>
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
      {asked.map((decision, d) => (
        <section key={decision.question} className="decide">
          <Question text={decision.question} />
          <div className="options" role="group" aria-label={decision.question}>
            {decision.options.map((o, i) => (
              <button
                key={o.id}
                className="btn option"
                autoFocus={d === 0 && i === 0}
                disabled={!live}
                onClick={(e) => choose(o.id, e.currentTarget)}
              >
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

// Services that did not start after a crash or a restore: start them all, or leave them until their files change.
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
        <button className="btn primary send" autoFocus disabled={!live} onClick={(e) => answer(true, e.currentTarget)}>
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
    <section className="evidence">
      <span className="label">Evidence</span>
      {refs.map((ref) => (
        <RefChip key={ref} value={ref} />
      ))}
    </section>
  );
}

function Elicit({
  state,
  need,
  onDone,
}: {
  state: HostState;
  need: Extract<Need, { elicitation: unknown }>;
  onDone: (receipt: string) => void;
}) {
  const consultation = state.consultations?.find((c) => c.elicitationId === need.elicitation.id);
  return (
    <ElicitationForm
      elicitation={need.elicitation}
      onDone={onDone}
      evidence={consultation && <ConsultationEvidence consultation={consultation} compact />}
    />
  );
}

function plainKey(event: KeyboardEvent) {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event.target);
}

function needDetail(need: Need) {
  return "elicitation" in need || "consultation" in need ? need.detail : need.detail.split(" · ").slice(1).join(" · ");
}

function StructuredNeed({ state, need, onDone }: { state: HostState; need: Need; onDone: (receipt: string) => void }) {
  if ("elicitation" in need) return <Elicit state={state} need={need} onDone={onDone} />;
  if ("consultation" in need) return <ConsultationDecision consultation={need.consultation} onDone={onDone} />;
  return null;
}

function NeedAuthor({ state, need }: { state: HostState; need: Need }) {
  return (
    <p className="who">
      {need.who && <Mark state={state} name={need.who} size="sm" />}
      {"choice" in need ? (
        <>
          <b title={need.choice.path}>{need.choice.text === null ? viewTitle(need.choice.path) : need.choice.agent}</b>
          <When at={need.at} />
          {need.choice.text === null && (
            <span>{need.choice.task !== null ? `task ${need.choice.task}` : need.choice.agent}</span>
          )}
        </>
      ) : (
        <>
          <b data-agent={need.who ?? undefined} tabIndex={need.who ? 0 : undefined}>
            {need.who ?? `task ${need.task}`}
          </b>
          <When at={need.at} />
          <span>{needDetail(need)}</span>
        </>
      )}
    </p>
  );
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
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [answered, setAnswered] = useState<string[]>([]);
  const [receipt, setReceipt] = useState("");
  const list = useMemo(() => {
    const excluded = new Set(answered);
    return needs.filter((need) => !excluded.has(need.key));
  }, [needs, answered]);
  const index = Math.max(
    0,
    list.findIndex((need) => need.key === at),
  );
  const need = list[index];

  useEffect(() => {
    const open = (event: Event) => {
      setAt((event as CustomEvent<string | undefined>).detail ?? null);
      setAnswered([]);
      setReceipt("");
      setOpen(true);
      if (!dialog.current!.open) dialog.current!.showModal();
      requestAnimationFrame(() => {
        const page = dialog.current!;
        const target =
          page.querySelector<HTMLElement>(
            ".item .elicit-field :is(input, textarea, select, button):not(:disabled), .item textarea, .item .send, .item fieldset button",
          ) ?? page.querySelector<HTMLElement>(".sheet-h .btn:last-child");
        target?.focus();
      });
    };
    addEventListener("needs", open);
    return () => removeEventListener("needs", open);
  }, []);

  const close = () => dialog.current!.close();
  const later = () => setAt(list[(index + 1) % list.length]?.key ?? null);
  function done(line: string) {
    if (!need) return;
    setReceipt(line);
    setAnswered((keys) => [...keys, need.key]);
    setAt(list[index + 1]?.key ?? list[0]?.key ?? null);
  }
  function onKeyDown(event: KeyboardEvent) {
    const plain = plainKey(event);
    if ((event.altKey && event.code === "KeyN") || (event.key === "n" && plain)) {
      event.preventDefault();
      later();
    } else if (/^[1-9]$/.test(event.key) && plain) {
      const option = dialog.current!.querySelectorAll<HTMLElement>(".item .option")[Number(event.key) - 1];
      if (option) {
        event.preventDefault();
        option.focus();
      }
    }
    event.stopPropagation();
  }

  return (
    <dialog ref={dialog} className="sheet" aria-label="Needs you" onKeyDown={onKeyDown} onClose={() => setOpen(false)}>
      {open && (
        <Workspace.Provider value={{ ...workspace, open: (ref, from) => (close(), workspace.open(ref, from)) }}>
          <header className="sheet-h">
            <span className="label">
              <i className="attn-sq" />
              Needs you
            </span>
            <span className="count">{list.length > 1 && `${index + 1} of ${list.length}`}</span>
            <button className="btn small later" disabled={list.length < 2} onClick={later}>
              Later <Kbd of={KEYS.needs.later} />
            </button>
            <button className="btn small" onClick={close}>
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
              className="item"
              data-kind={need.kind}
              style={need.who ? agentStyle(state, need.who) : undefined}
            >
              <NeedAuthor state={state} need={need} />
              {"request" in need && (
                <Ask
                  state={state}
                  need={need}
                  request={need.request}
                  onDone={done}
                  onCompose={(request, here) => (close(), onCompose(request, here))}
                />
              )}
              {"choice" in need && <Choose state={state} need={need} onDone={done} />}
              {"services" in need && <Services need={need} onDone={done} />}
              <StructuredNeed state={state} need={need} onDone={done} />
              <div className="refusals" />
            </article>
          ) : (
            <p className="clear">Nothing waits</p>
          )}
        </Workspace.Provider>
      )}
    </dialog>
  );
}
