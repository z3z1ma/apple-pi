import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ComponentProps,
} from "react";
import type { IdeaSummary } from "../core/ideas.ts";
import { listIdeas } from "./idea-api.ts";
import { useArchive } from "./idea-archive.tsx";
import { IdeaEditor, Unpublished } from "./idea-editor.tsx";
import { useRowMenu } from "./file-menu.tsx";
import { RegisterFilter } from "./register-filter.tsx";
import { go, openSplit, paths } from "./route.ts";
import { fullTime } from "./time.tsx";
import { Workspace } from "./views/host.tsx";
import "./idea-library.css";

type Filter = { query: string; archived: boolean; sort: "title" | "newest"; offset: number };
type Page = Awaited<ReturnType<typeof listIdeas>>;
const limit = 50;
// One in-memory return point per pane. Never persist someone's searches or
// paper contents. Re-read the page on return, including changes by others.
let last: Filter = { query: "", archived: false, sort: "newest", offset: 0 };
let returnTo: { slug: string; top: number } | undefined;
const path = (paper: IdeaSummary) => paths.ideas(paper.slug, paper.revision);
function usePage() {
  const [filter, set] = useState(last);
  const [loaded, show] = useState<{ filter: Filter; page?: Page; failed?: boolean }>();
  const earlier = useRef(filter);
  const update = (changes: Partial<Filter>) => {
    returnTo = undefined;
    set((old) => ({ ...old, offset: 0, ...changes }));
  };
  useEffect(() => {
    last = filter;
    const typing = earlier.current.query !== filter.query;
    earlier.current = filter;
    let active = true;
    const timer = window.setTimeout(
      () => {
        void listIdeas({ ...filter, limit }).then(
          (page) => {
            if (!active) return;
            if (filter.offset && filter.offset >= page.total)
              return update({ offset: Math.max(0, Math.floor((page.total - 1) / limit) * limit) });
            show({ filter, page });
          },
          () => {
            if (active) show({ filter, failed: true });
          },
        );
      },
      typing && filter.query ? 115 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [filter]);
  const current = loaded?.filter === filter;
  return {
    filter,
    update,
    page: loaded?.page,
    busy: !current,
    displayed: loaded?.filter ?? filter,
    failed: current && loaded.failed,
    reload: () => set((v) => ({ ...v })),
  };
}

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
// Show why a match was returned, even when it is deep in the summary or
// only in the permanent address. Treat the search as text, not a pattern.
function excerpt(paper: IdeaSummary, query: string) {
  const { title, summary, slug, author } = paper;
  const visible = `${title} ${author ?? "Human"}`.toLowerCase();
  const hidden = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => !visible.includes(w));
  const term = hidden.find((w) => summary.toLowerCase().includes(w));
  const at = term ? summary.toLowerCase().indexOf(term) : 0;
  const snippet = at > 52 ? `…${summary.slice(at - 24)}` : summary;
  return hidden.some((w) => !summary.toLowerCase().includes(w)) ? `${slug}${snippet ? " · " + snippet : ""}` : snippet;
}
function Row({
  paper,
  query,
  menu,
  open,
}: {
  paper: IdeaSummary;
  query: string;
  menu: (event: MouseEvent<HTMLElement>) => void;
  open: () => void;
}) {
  const subtitle = excerpt(paper, query);
  return (
    <div className="idea-row" onContextMenu={menu}>
      <button className="idea-open" data-slug={paper.slug} onClick={open}>
        <span className="idea-title">{paper.title}</span>
        {subtitle && <span className="idea-abstract">{subtitle}</span>}
        <span className="idea-credit">
          <bdi>{paper.author ?? "Human"}</bdi>
          <time dateTime={paper.created_at} title={fullTime(paper.created_at)}>
            {date.format(new Date(paper.created_at))}
          </time>
        </span>
      </button>
      <button className="idea-more" aria-label={`Actions for ${paper.title}`} aria-haspopup="menu" onClick={menu}>
        •••
      </button>
    </div>
  );
}
function rows(root: HTMLElement | null) {
  return Array.from(root?.querySelectorAll<HTMLButtonElement>(".idea-open") ?? []);
}
function move(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const el = event.target as HTMLButtonElement;
  const items = rows(event.currentTarget);
  const i = items.indexOf(el);
  if (i < 0) return;
  const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  items[next]?.focus();
}
function Pager({ page, offset, change }: { page: Page | undefined; offset: number; change: (offset: number) => void }) {
  if (!page) return null;
  const { total, nextOffset } = page;
  const many = total > limit;
  return (
    <div className="idea-pager">
      <span role="status">
        {many && `${(offset + 1).toLocaleString()}–${(offset + page.ideas.length).toLocaleString()} of `}
        {total.toLocaleString()}
        {!many && (total === 1 ? " idea" : " ideas")}
      </span>
      {many && (
        <>
          <button className="btn" aria-label="Previous page" disabled={!offset} onClick={() => change(offset - limit)}>
            ‹
          </button>
          <button
            className="btn"
            aria-label="Next page"
            disabled={nextOffset === null}
            onClick={() => change(nextOffset!)}
          >
            ›
          </button>
        </>
      )}
    </div>
  );
}

function restoreList(el: HTMLElement, reset: boolean) {
  if (returnTo || reset) el.scrollTop = returnTo?.top ?? 0;
  const prior = returnTo && rows(el).find((r) => r.dataset.slug === returnTo?.slug);
  if (prior && document.activeElement === document.body) {
    prior.focus({ preventScroll: true });
    prior.scrollIntoView({ block: "nearest" });
  }
  returnTo = undefined;
}
export function Library({
  write,
}: {
  write: (draft: Omit<ComponentProps<typeof IdeaEditor>, "onClose" | "onPublished">) => void;
}) {
  const { filter, update, page, busy, displayed, failed, reload } = usePage();
  const { archived, query, sort } = filter;
  const archive = useArchive(reload);
  const menu = useRowMenu();
  const { pick, focusComposer } = useContext(Workspace);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLElement>(null);
  const reset = useRef(false);
  const intent = useRef<"first" | 0 | -1 | null>(null);
  function enter(action: "first" | 0 | -1) {
    if (busy || !page) {
      if (!failed) intent.current = action;
      return;
    }
    const targets = rows(list.current);
    if (action === "first") targets[0]?.click();
    else targets.at(action)?.focus();
  }
  useLayoutEffect(() => {
    if (failed) intent.current = null;
    if (!page || busy) return;
    const el = list.current!;
    restoreList(el, reset.current);
    reset.current = false;
    if (intent.current !== null && search.current?.querySelector("input:focus")) enter(intent.current);
    intent.current = null;
  }, [page, busy, failed]);
  function change(changes: Partial<Filter>) {
    intent.current = null;
    reset.current = true;
    archive.clear();
    update(changes);
  }
  function open(paper: IdeaSummary) {
    returnTo = { slug: paper.slug, top: list.current!.scrollTop };
    go(path(paper));
  }
  function actions(event: MouseEvent<HTMLElement>, paper: IdeaSummary) {
    menu.show(event, [
      { label: "Open in split", detail: "Keep the list in view", run: () => openSplit(path(paper)) },
      {
        label: "Attach to draft",
        detail: `${paper.slug} · r${paper.revision}`,
        run: () => {
          if (pick(paper.ref) !== false) focusComposer?.();
        },
      },
      ...(archive.enabled
        ? [
            {
              label: archived ? "Restore idea" : "Archive idea",
              detail: archived
                ? "Return to the shared library"
                : "Remove from everyone’s library, not history. Links and notes still work.",
              run: () => void archive.move(paper),
            },
          ]
        : []),
    ]);
  }
  return (
    <section
      className="idea-index"
      ref={search}
      onBlur={(e) => {
        if (e.target.tagName === "INPUT") intent.current = null;
      }}
    >
      <header>
        <h1>Ideas</h1>
        <RegisterFilter
          place="ideas"
          placeholder="Search ideas or authors"
          value={query}
          maxLength={256}
          update={(query) => change({ query })}
          openFirst={() => enter("first")}
          focusResult={enter}
        />
        <select
          value={sort}
          aria-label="Sort ideas"
          onChange={(e) => change({ sort: e.target.value === "title" ? "title" : "newest" })}
        >
          <option value="newest">Newest</option>
          <option value="title">Title A–Z</option>
        </select>
        <button
          className="idea-refresh"
          aria-label="Refresh ideas"
          title="Refresh ideas"
          disabled={busy}
          onClick={reload}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20">
            <path d="M16 8a6.5 6.5 0 1 0 .1 4M16 3v5h-5" />
          </svg>
        </button>
        <button className="btn primary" onClick={() => write({})}>
          New idea
        </button>
      </header>
      <div className="idea-order">
        <div className="idea-scopes">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              aria-pressed={archived === value}
              onClick={() => {
                if (archived !== value) change({ archived: value });
              }}
            >
              {value ? "Archived" : "Library"}
            </button>
          ))}
        </div>
        <Pager
          page={page}
          offset={displayed.offset}
          change={(offset) => {
            if (!busy) change({ offset });
          }}
        />
      </div>
      {archive.notice}
      <div
        className="ideas-scroll"
        ref={list}
        inert={busy && !!page}
        aria-busy={busy}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.shiftKey) {
            const slug = (e.target as HTMLElement).dataset.slug;
            const item = page?.ideas.find((p) => p.slug === slug);
            if (item) {
              e.preventDefault();
              openSplit(path(item));
            }
          } else move(e);
        }}
      >
        <Unpublished open={(resume) => write({ resume })} />
        <Results
          {...{ page, failed, reload, actions, open, change }}
          query={displayed.query}
          archived={displayed.archived}
        />
      </div>
      {menu.layer}
    </section>
  );
}

function Results({
  page,
  failed,
  query,
  archived,
  reload,
  actions,
  open,
  change,
}: {
  page: Page | undefined;
  failed: boolean | undefined;
  query: string;
  archived: boolean;
  reload: () => void;
  actions: (event: MouseEvent<HTMLElement>, paper: IdeaSummary) => void;
  open: (paper: IdeaSummary) => void;
  change: (update: Partial<Filter>) => void;
}) {
  if (failed)
    return (
      <p role="alert">
        Couldn’t load ideas.{" "}
        <button className="link" onClick={reload}>
          Retry
        </button>
      </p>
    );
  if (!page) return <p role="status">Looking up ideas…</p>;
  if (page.total)
    return page.ideas.map((p) => (
      <Row key={p.ref} paper={p} query={query} menu={(event) => actions(event, p)} open={() => open(p)} />
    ));
  if (query)
    return (
      <p>
        No matches in {archived ? "the archive" : "the library"}.{" "}
        <button className="link" onClick={() => change({ archived: !archived })}>
          Search {archived ? "library" : "archive"}
        </button>
      </p>
    );
  return (
    <p>
      {archived
        ? "No archived ideas. Papers you archive can be restored here."
        : "No ideas in the library yet. A paper can be as short as a paragraph."}
    </p>
  );
}
