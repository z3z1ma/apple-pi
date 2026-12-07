// The Needs You sheet: one waiting item at a time over the current view, oldest first, with its evidence and the
// host's own control for its kind. Answering records what the other paths record and moves to the next item.
import { useContext, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import * as api from "./api.ts";
import { type HostState, type HumanRequest } from "./api.ts";
import type { Need } from "./attention.ts";
import { busy, Live } from "./facts.ts";
import { AgentView, refPattern, RefChip, Workspace } from "./instruments.tsx";
import { Kbd, KEYS } from "./keys.tsx";
import { agentStyle, Mark } from "./marks.tsx";
import { go, paths } from "./route.ts";
import { Copy, When } from "./shell.tsx";
import { shareStep, terminalFacts } from "./terminal.tsx";
import "./sheet.css";

const typing = (target: EventTarget) => target instanceof HTMLElement && target.closest("input, textarea, select") !== null;

function arrival(state: HostState, name: string) {
  return state.trajectories.find((t) => t.name === name)?.state === "running" ? `arrives at ${name}'s next inference boundary` : `wakes ${name} now`;
}

// A written answer: refused in place when empty, sent with Enter as in the composer.
function Words({ placeholder, verb, says, onSend }: { placeholder: string; verb: string; says: string; onSend: (text: string) => Promise<boolean> }) {
  const live = useContext(Live);
  const input = useRef<HTMLTextAreaElement>(null);
  const [refused, setRefused] = useState("");
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const field = input.current!;
    const text = field.value.trim();
    if (!text) return setRefused("Write an answer first; nothing was sent.");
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
        <p className="says">{says}</p>
        <button className="btn primary send" disabled={!live}>
          {verb} <Kbd of={KEYS.needs.answer} />
        </button>
      </div>
    </form>
  );
}

function Ask({ state, need, request, onDone, onCompose }: { state: HostState; need: Need; request: HumanRequest; onDone: (receipt: string) => void; onCompose: (request: HumanRequest) => void }) {
  const refs = request.body.match(refPattern) ?? [];
  const question = request.body.replace(refPattern, "").replace(/[ \t]+$/gm, "").trim();
  const to = request.sender;
  async function send(text: string) {
    const body = to ? { message: text, to: [to], answers: request.id } : { message: text, task: request.task_id, broadcast: false, to: [], answers: request.id };
    const result = await api.operation("send", body);
    if (!result) return false;
    const id = /message (\d+)/.exec(result.text)?.[1];
    onDone([id ? `message ${id}` : result.text, `answers request ${request.id}`, to ? arrival(state, to) : `kept on task ${request.task_id}`].join(" · "));
    return true;
  }
  return (
    <>
      <Question text={question || need.what} />
      {refs.length > 0 && <Evidence refs={refs} />}
      <Words
        placeholder={`Your answer to ${to ?? `task ${request.task_id}`}`}
        verb={`Answer ${to ?? `task ${request.task_id}`}`}
        says={`Records your message${to ? ` to ${to}` : ` on task ${request.task_id}`} as the answer to request ${request.id}${to ? `; it ${arrival(state, to)}` : ""}.`}
        onSend={send}
      />
      <p className="aside">
        <button className="link" onClick={() => onCompose(request)}>
          Answer in the composer instead
        </button>{" "}
        to attach entries or files.
      </p>
    </>
  );
}

function Step({ state, need, onDone, onClose }: { state: HostState; need: Extract<Need, { terminal: unknown }>; onDone: (receipt: string) => void; onClose: () => void }) {
  const t = need.terminal;
  const by = t.private_requested!.by;
  const short = t.id.slice(0, 8);
  return (
    <>
      <Question text={t.private_requested!.reason} />
      <p className="facts copyable">
        <span>
          terminal {short} · {t.cols}×{t.rows} · {terminalFacts(t)}
        </span>
        <Copy value={t.id} />
      </p>
      <div className="primary-row">
        <button
          className="btn primary send"
          autoFocus
          onClick={() => {
            onClose();
            go(paths.terminal(t.id));
          }}
        >
          Open terminal {short}
        </button>
        <p className="says">What you type there during the private step is not recorded or shown to any agent.</p>
      </div>
      <p className="label after">Already done, or not needed</p>
      <Words
        placeholder={`A nonsecret result for ${by}`}
        verb="Share"
        says={`Sends ${by} only what you write here and closes the request; it ${arrival(state, by)}.`}
        onSend={async (text) => {
          if (!(await shareStep(t.id, text))) return false;
          onDone(`message to ${by} · closes the private step of terminal ${short} · ${arrival(state, by)}`);
          return true;
        }}
      />
    </>
  );
}

function Choose({ state, need, onDone }: { state: HostState; need: Extract<Need, { choice: unknown }>; onDone: (receipt: string) => void }) {
  const task = state.tasks.find((t) => t.id === need.choice.task);
  return (
    <>
      {need.choice.questions.map((question) => (
        <Question key={question} text={question} />
      ))}
      <p className="facts">Choosing records a message from you on task {need.choice.task}; it starts nothing.</p>
      {task && (
        <div className="view">
          <AgentView path={need.choice.path} task={task} onChosen={(result) => result && onDone(result.text)} />
        </div>
      )}
    </>
  );
}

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

export function NeedsSheet({ state, needs, onCompose }: { state: HostState; needs: Need[]; onCompose: (request: HumanRequest) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workspace = useContext(Workspace);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [answered, setAnswered] = useState<string[]>([]);
  const [receipt, setReceipt] = useState("");
  const list = needs.filter((need) => !answered.includes(need.key));
  const index = Math.max(0, list.findIndex((need) => need.key === at));
  const need = list[index];

  useEffect(() => {
    const open = (event: Event) => {
      setAt((event as CustomEvent<string | undefined>).detail ?? null);
      setAnswered([]);
      setReceipt("");
      setOpen(true);
      if (!dialog.current!.open) dialog.current!.showModal();
      requestAnimationFrame(() => dialog.current!.querySelector<HTMLElement>(".item textarea, .item .send, .item fieldset button, .sheet-h .btn:last-child")?.focus());
    };
    addEventListener("needs", open);
    return () => removeEventListener("needs", open);
  }, []);

  const close = () => dialog.current!.close();
  const later = () => setAt(list[(index + 1) % list.length]?.key ?? null);
  function done(line: string) {
    setReceipt(line);
    setAnswered((keys) => [...keys, need.key]);
    setAt(list[index + 1]?.key ?? list[0]?.key ?? null);
  }
  function onKeyDown(event: KeyboardEvent) {
    if ((event.altKey && event.code === "KeyN") || (event.key === "n" && !event.metaKey && !event.ctrlKey && !typing(event.target))) {
      event.preventDefault();
      later();
    }
    event.stopPropagation();
  }

  return (
    <dialog ref={dialog} className="sheet" aria-label="Needs you" onKeyDown={onKeyDown} onClose={() => setOpen(false)}>
      {open && (
      <Workspace.Provider value={{ ...workspace, open: (ref) => (close(), workspace.open(ref)) }}>
        <header className="sheet-h">
          <span className="label">
            <i className="attn-sq" />
            Needs you
          </span>
          <span className="count">{list.length ? `${index + 1} of ${list.length}` : "nothing waits"}</span>
          <button className="btn small later" disabled={list.length < 2} onClick={later} title="Show the next item; nothing is recorded">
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
          <article key={need.key} className="item" data-kind={need.kind} style={need.who ? agentStyle(state, need.who) : undefined}>
            <p className="who">
              {need.who ? <Mark state={state} name={need.who} size="sm" /> : <span className="tag">agent-made</span>}
              <b data-agent={need.who ?? undefined} tabIndex={need.who ? 0 : undefined}>
                {need.who ?? `task ${need.task}`}
              </b>
              <span>{need.kind === "Answer" ? "asks you" : need.kind === "Private step" ? "asks you for a private step" : "asks you to choose"}</span>
              <When at={need.at} />
              <span>{need.detail.split(" · ").slice(1).join(" · ")}</span>
            </p>
            {"request" in need && <Ask state={state} need={need} request={need.request} onDone={done} onCompose={(request) => (close(), onCompose(request))} />}
            {"terminal" in need && <Step state={state} need={need} onDone={done} onClose={close} />}
            {"choice" in need && <Choose state={state} need={need} onDone={done} />}
          </article>
        ) : (
          <p className="clear">Nothing else waits for you.</p>
        )}
      </Workspace.Provider>
      )}
    </dialog>
  );
}
