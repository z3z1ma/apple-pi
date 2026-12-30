import { useContext, useEffect, useId, useRef, useState } from "react";
import { ideaRef, type IdeaSummary, type IdeaEdition } from "../core/ideas.ts";
import type { HostState } from "./api.ts";
import { readIdea } from "./idea-api.ts";
import { useArchive } from "./idea-archive.tsx";
import { Library } from "./idea-library.tsx";
import { IdeaEditor } from "./idea-editor.tsx";
import { DirectionLinks } from "./direction-links.tsx";
import { IdeaInquiry } from "./idea-inquiry.tsx";
import { PaperDiscussion, IdeaPaper, IdeaNotes } from "./idea-paper.tsx";
import { Copy } from "./controls.tsx";
import { Workspace } from "./views/host.tsx";
import { InspectState } from "./reference-inspection.tsx";
import { go, ideaLink, openSplit, paths, type Place } from "./route.ts";
import { RefChip } from "./words.tsx";
import "./ideas.css";

type Address = Extract<Place, { view: "ideas" }>;
type Props = { place: Address; state: HostState };
type Reading = Awaited<ReturnType<typeof readIdea>>;
type Compose = Omit<React.ComponentProps<typeof IdeaEditor>, "onClose" | "onPublished">;
type Write = (draft: Compose) => void;

function usePapers<T>(fetch: (last: T | undefined) => Promise<T>) {
  const [result, set] = useState<T>();
  const [status, setStatus] = useState<"pending" | "ready" | "error">("pending");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let stale = false;
    void fetch(result).then(
      (value) => {
        if (!stale) {
          set(value);
          setStatus("ready");
        }
      },
      () => {
        if (!stale) setStatus("error");
      },
    );
    return () => {
      stale = true;
    };
  }, [refresh]);
  const reload = () => {
    setStatus("pending");
    setRefresh((r) => r + 1);
  };
  return {
    result,
    refreshing: status === "pending",
    reload,
    issue:
      status === "error" ? (
        <p role="alert">
          {result ? "Refresh failed. Showing the last reading." : "Unable to load this reading."}{" "}
          <button className="link" onClick={reload}>
            Retry
          </button>
        </p>
      ) : !result ? (
        <p role="status">Reading…</p>
      ) : null,
  };
}
function byline(item: IdeaSummary) {
  return `${item.author ?? "Human"} · ${item.created_at.slice(0, 10)} · r${item.revision}`;
}
function Papers({ papers }: { papers: IdeaSummary[] }) {
  return (
    <div className="ideas-list">
      {papers.map((p) => (
        <button type="button" key={p.ref} onClick={() => go(paths.ideas(p.slug, p.revision))}>
          <strong>{p.title}</strong>
          {p.summary && <span>{p.summary}</span>}
          <small>
            {byline(p)}
            {p.archived ? " · Archived" : ""}
          </small>
        </button>
      ))}
    </div>
  );
}
type HistoryProps = { reading: Reading; refresh: () => void; refreshing: boolean };
function History({ reading, refresh, refreshing }: HistoryProps) {
  const { edition, history, head } = reading;
  const id = useId();
  const menu = useRef<HTMLElement>(null);
  return (
    <>
      <button type="button" className="btn ideas-editions" popoverTarget={id}>
        Editions · {history.length} <small>r{edition.revision}</small> <span aria-hidden="true">▾</span>
      </button>
      <nav
        ref={menu}
        id={id}
        aria-label="Editions"
        className="ideas-history"
        popover="auto"
        onBeforeToggle={(event) => {
          if (event.newState === "open") refresh();
        }}
      >
        {refreshing ? (
          <p role="status">Checking editions…</p>
        ) : (
          history.map((p) => {
            const current = p.ref === edition.ref;
            const path = paths.ideas(p.slug, p.revision);
            return (
              <div key={p.ref}>
                <button
                  type="button"
                  className="ideas-version"
                  aria-current={current}
                  onClick={() => {
                    menu.current?.hidePopover();
                    if (!current) go(path);
                  }}
                >
                  <span>
                    <strong>r{p.revision}</strong>
                    {current && " · Reading"}
                    {p.ref === head && " · Latest"}
                  </span>
                  {p.change || p.title}
                  <small>
                    {p.author ?? "Human"} · {p.created_at.slice(0, 10)}
                  </small>
                  {(p.noteCount > 0 || p.contributionCount > 0) && (
                    <small>
                      Notes {p.noteCount} · Other readings {p.contributionCount}
                    </small>
                  )}
                </button>
                {!current && (
                  <button
                    className="link"
                    aria-label={`Open r${p.revision} in split`}
                    onClick={() => {
                      menu.current?.hidePopover();
                      openSplit(path);
                    }}
                  >
                    Open in split
                  </button>
                )}
              </div>
            );
          })
        )}
      </nav>
    </>
  );
}
function Sources({ edition }: { edition: IdeaEdition }) {
  const { state } = useContext(Workspace);
  const tasks = edition.refs.filter((r) => /^task:\d+(@\d+)?$/.test(r));
  const others = edition.refs.filter((r) => !tasks.includes(r));
  return (
    <>
      {tasks.length > 0 && (
        <details>
          <summary>Tasks · {tasks.length}</summary>
          {tasks.map((r) => {
            const task = state?.tasks.find((t) => t.id === Number(r.slice(5).split("@")[0]));
            return (
              <p key={r}>
                <RefChip value={r} /> {task?.title}
              </p>
            );
          })}
        </details>
      )}
      {others.length > 0 && (
        <details>
          <summary>Sources · {others.length}</summary>
          {others.map((r) => (
            <p key={r}>
              <RefChip value={r} />
            </p>
          ))}
        </details>
      )}
    </>
  );
}
function Margin({
  reading,
  state,
  write,
  refresh,
}: {
  reading: Reading;
  state: HostState;
  write: Write;
  refresh: () => void;
}) {
  const { edition: e, contributions, notes } = reading;
  const { annotate } = useContext(Workspace);
  return (
    <aside className="ideas-margin" aria-label="About this edition">
      <h2>Explore this edition</h2>
      <IdeaInquiry state={state} edition={e} />
      {(e.parent || contributions.length > 0) && (
        <details>
          <summary>Other readings{contributions.length > 0 && ` · ${contributions.length}`}</summary>
          {e.parent && (
            <p>
              Responding to <RefChip value={e.parent} />
            </p>
          )}
          <Papers papers={contributions} />
        </details>
      )}
      {e.questions.length > 0 && (
        <details>
          <summary>Open questions · {e.questions.length}</summary>
          {e.questions.map((q, i) => (
            <p key={i}>
              {q}{" "}
              <button className="link" onClick={() => annotate?.(q, [e.ref])}>
                Discuss
              </button>
            </p>
          ))}
        </details>
      )}
      <IdeaNotes edition={e} notes={notes} refresh={refresh} />
      <Sources edition={e} />
      <DirectionLinks input={e.ref} />
      <div className="ideas-margin-actions">
        <button className="link" onClick={() => write({ parent: e.ref })}>
          Write a companion paper
        </button>
        <div className="ideas-tools">
          <button type="button" className="link" onClick={refresh} aria-label="Refresh notes and editions">
            Refresh
          </button>
          <InspectState address={e.ref} />
        </div>
      </div>
    </aside>
  );
}
function EditionBar({
  reading,
  refresh,
  refreshing,
  write,
  archive,
}: HistoryProps & { write: Write; archive: ReturnType<typeof useArchive> }) {
  const { pick, focusComposer } = useContext(Workspace);
  const { edition: e, head } = reading;
  return (
    <header className="ideas-tools ideas-bar">
      <button className="link" onClick={() => go(paths.ideas())}>
        ← Ideas
      </button>
      <History reading={reading} refresh={refresh} refreshing={refreshing} />
      <div className="ideas-tools">
        <Copy label="Copy edition link" value={ideaLink(e.slug, e.revision)} />
        <button
          className="btn"
          onClick={() => {
            if (pick(e.ref) !== false) focusComposer?.();
          }}
        >
          Attach
        </button>
        {head === e.ref && e.archived ? (
          <button className="btn" disabled={!archive.enabled || refreshing} onClick={() => void archive.move(e)}>
            Restore
          </button>
        ) : head === e.ref ? (
          <button className="btn" onClick={() => write({ edition: e })}>
            Revise
          </button>
        ) : (
          head && (
            <button
              className="btn"
              aria-label="Latest edition"
              onClick={() => go(paths.ideas(e.slug, reading.history[0]?.revision))}
            >
              Latest
            </button>
          )
        )}
      </div>
    </header>
  );
}
function Edition({ reading, place, state, write, refresh, refreshing }: HistoryProps & { write: Write } & Props) {
  const { edition: e, head } = reading;
  const margin = useRef<HTMLDivElement>(null);
  const [index, placeIndex] = useState<HTMLDivElement | null>(null);
  const archive = useArchive(refresh);
  return (
    <>
      <EditionBar {...{ reading, refresh, refreshing, write, archive }} />
      {archive.notice}
      <div className="ideas-scroll">
        <PaperDiscussion>
          <div className="ideas-spread">
            <article className="ideas-article">
              <div className="ideas-byline">
                <span>
                  {e.archived && <strong>Archived · </strong>}
                  {byline(e)}
                  {head !== e.ref ? " · historical edition" : ""}
                </span>
                <button
                  className="link ideas-jump"
                  onClick={() => {
                    margin.current?.scrollIntoView();
                    margin.current?.focus({ preventScroll: true });
                  }}
                >
                  Explore ↓
                </button>
              </div>
              <h1>{e.title}</h1>
              {e.summary && <p className="ideas-summary">{e.summary}</p>}
              {e.parent && (
                <p>
                  In response to <RefChip value={e.parent} />
                </p>
              )}
              <IdeaPaper margin={index} notes={reading.notes} edition={e} section={place.section} refresh={refresh} />
              <footer className="ideas-tools">
                <button
                  className="link"
                  onClick={(event) => {
                    const title = event.currentTarget.closest("article")!.querySelector("h1")!;
                    title.tabIndex = -1;
                    title.closest(".ideas-scroll")!.scrollTop = 0;
                    title.focus({ preventScroll: true });
                  }}
                >
                  ↑ Back to title
                </button>
                <button className="link" onClick={() => go(paths.ideas())}>
                  Back to Ideas →
                </button>
              </footer>
            </article>
            <div className="ideas-side" ref={margin} tabIndex={-1}>
              <div ref={placeIndex} />
              <Margin reading={reading} state={state} write={write} refresh={refresh} />
              {head === e.ref && !e.archived && (
                <details className="idea-archive">
                  <summary>Archive idea</summary>
                  <p>
                    Removes this paper from everyone’s library. Editions, links and notes stay available. Restore it
                    from Archived.
                  </p>
                  <button
                    className="btn"
                    disabled={!archive.enabled || refreshing}
                    onClick={() => void archive.move(e)}
                  >
                    Archive idea
                  </button>
                </details>
              )}
            </div>
          </div>
        </PaperDiscussion>
      </div>
    </>
  );
}
function Reader({ place, state, write }: { write: Write } & Props) {
  const ref = ideaRef(place.slug!, place.revision);
  const { result, issue, reload, refreshing } = usePapers<Reading>((last) => readIdea(last?.edition.ref ?? ref));
  if (!result)
    return (
      <div className="ideas-scroll">
        <section className="ideas-library">
          <button className="link" onClick={() => go(paths.ideas())}>
            ← Ideas
          </button>
          {issue}
          <InspectState address={ref} />
        </section>
      </div>
    );
  return (
    <>
      {issue}
      <Edition
        key={result.edition.ref}
        place={place}
        state={state}
        reading={result}
        write={write}
        refresh={reload}
        refreshing={refreshing}
      />
    </>
  );
}
function Surface({ place, state }: Props) {
  const [draft, write] = useState<Compose>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <>
      <div className="ideas-surface" hidden={!!draft}>
        {place.slug ? <Reader place={place} state={state} write={write} /> : <Library write={write} />}
      </div>
      {draft && (
        <IdeaEditor
          {...draft}
          onClose={() => write(undefined)}
          onPublished={(paper) => {
            if (active.current) {
              write(undefined);
              go(paths.ideas(paper.slug, paper.revision));
            }
          }}
        />
      )}
    </>
  );
}
export function Ideas(props: Props) {
  return <Surface key={ideaPathKey(props.place)} {...props} />;
}
const ideaPathKey = ({ slug, revision }: Address) => (slug ? ideaRef(slug, revision) : "library");
