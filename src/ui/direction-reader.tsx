import { useContext, useRef, useState } from "react";
import type { DirectionEdition, DirectionRead } from "../core/tool-results.d.ts";
import { parseDirectionRef } from "../core/direction-path.ts";
import { readDirection } from "./direction-api.ts";
import { standing, subject } from "./direction-labels.ts";
import { DirectionBrief } from "./direction-brief.tsx";
import { Article } from "./direction-article.tsx";
import { ProjectFile, FileWarnings } from "./direction-project.tsx";
import { Review } from "./direction-review.tsx";
import { useTaskRead } from "./task-read.ts";
import { go, paths, shareOrigin, workspaceHref } from "./route.ts";
import { InspectState } from "./reference-inspection.tsx";
import { Copy } from "./controls.tsx";
import { Workspace } from "./views/host.tsx";
import { Live, fullTime } from "./time.tsx";
import { operation } from "./api.ts";
import { RefChip } from "./words.tsx";

function Revision({ e, current }: { e: DirectionEdition; current?: boolean }) {
  const lane = parseDirectionRef(e.ref)!.lane;
  return (
    <button className="dir-revision" aria-current={current} onClick={() => go(paths.direction(e.ref))}>
      <span>
        {lane === "proposal" ? "Proposal" : subject(e)} · r{e.revision} · {standing(e)}
      </span>
      <strong>{current === undefined ? e.title : e.change || e.title}</strong>
      <span>
        <bdi>{e.author}</bdi> · {new Date(e.created_at).toLocaleDateString()}
      </span>
    </button>
  );
}
// Links are edition-specific. Count studies, not every plan or report revision;
// keep older citations available even if the latest report no longer cites this goal.
function studies({ related, edition }: DirectionRead) {
  const bySlug = new Map<string, DirectionEdition[]>();
  for (const item of related) {
    if (item.kind !== "inquiry" || !item.refs.includes(edition.ref)) continue;
    const group = bySlug.get(item.slug);
    if (group) group.push(item);
    else bySlug.set(item.slug, [item]);
  }
  return [...bySlug.values()];
}
function Feedback({ research }: { research: DirectionEdition[][] }) {
  if (!research.length) return null;
  return (
    <section className="dir-feedback">
      <h2>Research on this revision</h2>
      {research.map((group) => {
        const e = group[0]!;
        return (
          <div key={e.ref}>
            <Revision e={e} />
            {e.result && <p dir="auto">{e.result}</p>}
            {e.guardrailResult && (
              <p>
                <strong>Guardrail · </strong>
                <bdi>{e.guardrailResult}</bdi>
              </p>
            )}
            {group.length > 1 && (
              <details>
                <summary>Earlier citations · {group.length - 1}</summary>
                {group.slice(1).map((x) => (
                  <Revision key={x.ref} e={x} />
                ))}
              </details>
            )}
          </div>
        );
      })}
    </section>
  );
}
function Connections({ reading: r }: { reading: DirectionRead }) {
  const cited = r.related.filter((x) => r.edition.refs.includes(x.ref));
  const citing = r.related.filter((x) => x.kind !== "inquiry" && x.refs.includes(r.edition.ref));
  return (
    <>
      {!!cited.length && (
        <section>
          <h2>Draws on</h2>
          {cited.map((e) => (
            <Revision key={e.ref} e={e} />
          ))}
        </section>
      )}
      {!!citing.length && (
        <section>
          <h2>Cited by</h2>
          {citing.map((e) => (
            <Revision key={e.ref} e={e} />
          ))}
        </section>
      )}
      <details>
        <summary>History · {r.history.length}</summary>
        {r.history.map((e) => (
          <Revision key={e.ref} e={e} current={e.ref === r.edition.ref} />
        ))}
      </details>
    </>
  );
}
function Notes({ reading: r, retry }: { reading: DirectionRead; retry: () => void }) {
  const live = useContext(Live);
  const [body, edit] = useState("");
  const [state, set] = useState<"ready" | "pending" | "error">("ready");
  const pending = state === "pending";
  const ref = r.edition.ref;
  async function add() {
    set("pending");
    const receipt = await operation("record", { body: body.trim(), subject: ref, refs: [ref] }).catch(() => null);
    if (receipt?.ref) {
      set("ready");
      edit("");
    } else set("error");
    retry();
  }
  return (
    <section className="dir-notes">
      <h2 tabIndex={-1}>Observations · {r.notes.length}</h2>
      {r.notes.map((n) => (
        <div key={n.id}>
          <div className="dir-muted">
            <bdi>{n.author ?? "Human"}</bdi> · {fullTime(n.created_at)}
          </div>
          <p dir="auto">{n.body}</p>
          <div className="dir-controls">
            <RefChip value={`observation:${n.id}`} />
            {n.refs
              .filter((x) => x !== ref)
              .map((x, i) => (
                <RefChip key={i} value={x} />
              ))}
          </div>
        </div>
      ))}
      <details>
        <summary>Add an observation</summary>
        <textarea
          aria-label="Shared observation"
          rows={3}
          maxLength={6000}
          value={body}
          onChange={(e) => edit(e.target.value)}
          readOnly={pending}
        />
        {state === "error" && <p role="alert">Save not confirmed. Check observations before retrying.</p>}
        <button className="btn" disabled={!live || pending || !body.trim()} onClick={() => void add()}>
          {pending ? "Saving…" : "Save observation"}
        </button>
      </details>
    </section>
  );
}
type Actions = { write: (r: DirectionRead) => void; test: (e: DirectionEdition) => void };
type Props = Actions & { reading: DirectionRead; retry: () => void; disabled: boolean; done: (ref: string) => void };
function Decide({ reading: { edition }, disabled, retry, done, live }: Props & { live: DirectionEdition | undefined }) {
  if (edition.status !== "pending") return null;
  const review = { edition, disabled, retry, done };
  const stale = live?.ref !== edition.base;
  return (
    <>
      {stale && <p role="status">The original direction changed. Revise before adopting.</p>}
      <div className="dir-controls">
        <Review {...review} disabled={disabled || stale} action="adopt" />
        <Review {...review} action="decline" />
      </div>
    </>
  );
}
function Next(props: Props) {
  const { reading: r, write, test } = props;
  const e = r.edition;
  const pending = r.history.find((x) => x.status === "pending");
  const live = r.history.find((x) => x.status === "active" || x.status === "retired");
  const canRevise = revisable(r, pending);
  return (
    <>
      {pending && pending.ref !== e.ref && (
        <button className="link" onClick={() => go(paths.direction(pending.ref))}>
          Review proposal · r{pending.revision}
        </button>
      )}
      {live && live.ref !== e.ref && (
        <button className="link" onClick={() => go(paths.direction(live.ref))}>
          {standing(live)} {live.kind} · r{live.revision}
        </button>
      )}
      <Decide {...props} live={live} />
      <div className="dir-controls">
        {e.status === "active" && (
          <button className="btn primary" onClick={() => test(e)}>
            Research this
          </button>
        )}
        {canRevise && (
          <button className="btn" onClick={() => write(r)}>
            {editLabel(e)}
          </button>
        )}
      </div>
    </>
  );
}
function revisable({ edition: e, head }: DirectionRead, pending?: DirectionEdition) {
  return e.ref === head && e.status !== "adopted" && (!pending || pending.ref === e.ref);
}
function editLabel(e: DirectionEdition) {
  if (e.kind === "inquiry") return e.result ? "Revise findings" : "Add findings";
  return e.status === "pending" ? "Revise proposal" : "Propose change";
}
function Sidebar(props: Props) {
  const { reading, retry, disabled, done } = props;
  const e = reading.edition;
  const { state, annotate, focusComposer } = useContext(Workspace);
  const cwd = e.scope === "workspace" ? state?.cwd : e.scope;
  return (
    <aside className="dir-side" aria-label="Actions and history">
      <Next {...props} />
      {cwd && <DirectionBrief cwd={cwd} edition={e} />}
      {annotate && (
        <button
          className="link"
          onClick={() => {
            if (annotate(`Let’s discuss “${e.title}” at revision ${e.revision}.`, [e.ref])) focusComposer?.();
          }}
        >
          Discuss in chat
        </button>
      )}
      <Connections reading={reading} />
      <div className="dir-controls">
        <InspectState address={e.ref} />
        {e.status === "active" && <Review action="retire" edition={e} disabled={disabled} retry={retry} done={done} />}
      </div>
    </aside>
  );
}
function Back() {
  return (
    <button className="link" onClick={() => go(paths.direction())}>
      ← Direction
    </button>
  );
}
function Reading(props: Props) {
  const { reading: r, retry } = props;
  const { pick, focusComposer } = useContext(Workspace);
  const e = r.edition;
  const body = useRef<HTMLDivElement>(null);
  const research = studies(r);
  function jump(selector: string) {
    const el = body.current!.querySelector<HTMLElement>(selector);
    el?.focus();
    el?.scrollIntoView({ block: "center" });
  }
  return (
    <>
      <header className="dir-controls dir-bar">
        <Back />
        <button className="link" onClick={retry}>
          Refresh
        </button>
        <button className="btn dir-jump" onClick={() => jump(".dir-side button:enabled")}>
          Actions ↓
        </button>
        <button
          className="btn"
          onClick={() => {
            if (pick(e.ref) !== false) focusComposer?.();
          }}
        >
          Attach
        </button>
        <Copy value={shareOrigin() + workspaceHref(paths.direction(e.ref))} label="Copy exact revision link" />
      </header>
      <div className="dir-scroll" ref={body}>
        <div className="dir-spread">
          <div>
            {r.head !== e.ref && (
              <div className="dir-controls dir-historical">
                Historical revision{" "}
                <button className="link" onClick={() => go(paths.direction(r.head))}>
                  Open latest {parseDirectionRef(e.ref)?.lane === "proposal" ? "proposal" : subject(e).toLowerCase()}
                </button>
              </div>
            )}
            <FileWarnings warnings={r.warnings} />
            <Article reading={r}>
              <ProjectFile reading={r} disabled={props.disabled} done={props.done} retry={retry} />
              <div className="dir-controls dir-anchors">
                {research.length > 0 && (
                  <button className="link" onClick={() => jump(".dir-feedback button")}>
                    Research · {research.length}
                  </button>
                )}
                <button className="link" onClick={() => jump(".dir-notes h2")}>
                  Observations · {r.notes.length}
                </button>
              </div>
            </Article>
            <Feedback research={research} />
            <Notes reading={r} retry={retry} />
          </div>
          <Sidebar {...props} />
        </div>
      </div>
    </>
  );
}
export function DirectionReader({ address, ...actions }: { address: string } & Actions) {
  const pin = useRef(address);
  const alive = useRef<HTMLDivElement>(null);
  const { data, failed, retry } = useTaskRead(
    undefined,
    async () => {
      const result = await readDirection(pin.current);
      pin.current = result.edition.ref;
      return result;
    },
    address,
    0,
  );
  const live = useContext(Live);
  function done(ref: string) {
    if (!alive.current) return;
    if (ref === data?.edition.ref) retry();
    else go(paths.direction(ref));
  }
  return (
    <>
      <div ref={alive} />
      {!data && (
        <div className="dir-bar dir-controls">
          <Back />
          <InspectState address={address} />
        </div>
      )}
      {failed ? (
        <div className="dir-alert" role="alert">
          {data ? "Refresh failed. Showing the last reading." : "Couldn’t open this record."}{" "}
          <button className="link" onClick={retry}>
            Retry
          </button>
        </div>
      ) : (
        !live && (
          <div role="status" className="dir-alert">
            Disconnected. Showing the last reading.
          </div>
        )
      )}
      {data ? (
        <Reading {...actions} reading={data} disabled={failed || !live} retry={retry} done={done} />
      ) : (
        !failed && (
          <p className="dir-alert" role="status">
            Loading…
          </p>
        )
      )}
    </>
  );
}
