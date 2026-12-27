import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ideaSlug, type IdeaEdition, type IdeaPublication } from "../core/ideas.ts";
import { publishIdea } from "./idea-api.ts";
import { Live } from "./time.tsx";
import { Contained } from "./views/host.tsx";
import { PaperText } from "./idea-paper.tsx";
import "./idea-editor.css";

type Props = {
  edition?: IdeaEdition | undefined;
  parent?: string | undefined;
  resume?: Unfinished;
  onClose: () => void;
  onPublished: (edition: IdeaEdition) => void;
};

function initial(edition?: IdeaEdition) {
  if (!edition) return { title: "", markdown: "", summary: "", change: "", refs: "", questions: "" };
  return {
    title: edition.title,
    markdown: edition.markdown,
    summary: edition.summary,
    change: "",
    refs: edition.refs.join("\n"),
    questions: edition.questions.join("\n"),
  };
}
type Draft = ReturnType<typeof initial>;
const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
const suggest = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-|-$/g, "");

function preview(draft: Draft) {
  return (
    <article className="idea-editor-preview">
      <h2>{draft.title || "Untitled idea"}</h2>
      {draft.summary && <p>{draft.summary}</p>}
      <Contained
        input={draft.markdown}
        fallback={() => (
          <p role="alert">
            Preview unavailable. Showing the Markdown.{"\n\n"}
            {draft.markdown}
          </p>
        )}
      >
        <PaperText markdown={draft.markdown} />
      </Contained>
      {draft.questions && (
        <section>
          <h3>Open questions</h3>
          <p>{draft.questions}</p>
        </section>
      )}
      {draft.refs && (
        <section>
          <h3>Sources</h3>
          <p>{draft.refs}</p>
        </section>
      )}
      {draft.change && (
        <section>
          <h3>Change note</h3>
          <p>{draft.change}</p>
        </section>
      )}
    </article>
  );
}

function fields(draft: Draft, update: (draft: Draft) => void, saving: boolean, address: React.ReactNode) {
  const field = (name: keyof Draft) => ({
    name,
    value: draft[name],
    readOnly: saving,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
      update({ ...draft, [name]: name === "title" ? e.target.value.replace(/[\r\n]+/g, " ") : e.target.value }),
  });
  return (
    <>
      <textarea
        {...field("title")}
        rows={1}
        aria-label="Title"
        placeholder="Title"
        className="idea-editor-title"
        required
        maxLength={200}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.closest(".form")?.querySelector<HTMLTextAreaElement>('[name="markdown"]')?.focus();
          }
        }}
      />
      <label>
        Paper · Markdown
        <textarea
          {...field("markdown")}
          className="idea-editor-body"
          required
          rows={12}
          placeholder="What should a new reader know first?"
        />
      </label>
      {address}
      <label>
        Summary (optional)
        <textarea {...field("summary")} rows={2} maxLength={2000} />
      </label>
      <label>
        Change note (optional)
        <textarea {...field("change")} rows={2} maxLength={2000} />
      </label>
      <label>
        Open questions · one per line
        <textarea {...field("questions")} rows={2} />
      </label>
      <label>
        Sources · one reference per line
        <textarea {...field("refs")} rows={2} spellCheck={false} placeholder="task:42" />
      </label>
    </>
  );
}

function Conflict({ latest, base }: { latest: IdeaEdition | null; base: Base }) {
  return (
    <div className="idea-editor-conflict">
      <p role="alert">
        {latest?.archived && "An archived idea uses this slug. "}
        {base.edition
          ? "This edition is no longer available to revise. Your draft is intact. Choose a different slug to publish a companion paper."
          : "This slug is unavailable. Choose another to publish your draft."}
      </p>
      {latest && (
        <details>
          <summary>Read published revision {latest.revision}</summary>
          {preview({ ...initial(latest), change: latest.change })}
        </details>
      )}
    </div>
  );
}

type Base = { edition: IdeaEdition | undefined; source: string | undefined; draft: Draft };
type Collision = { slug: string; latest: IdeaEdition | null };
// Keep unfinished papers in this pane, not in the shared ledger or browser storage.
// An edition opened for editing remains the base even after navigating away.
type Bookmark = { field: string; start: number; end: number; top: number; inside: number };
type Unfinished = {
  bookmark: Bookmark;
  base: Base;
  draft: Draft;
  custom: string | undefined;
  conflict: Collision | undefined;
};
const unfinished = new Map<Bookmark, Unfinished>();
// A request can outlive this editor. Don't reopen a copy while publication is unresolved.
const publishing = new Set<Bookmark>();
const listeners = new Set<() => void>();
function subscribe(refresh: () => void) {
  listeners.add(refresh);
  return () => {
    listeners.delete(refresh);
  };
}
addEventListener("beforeunload", (event) => {
  if (unfinished.size) event.preventDefault();
});
export function Unpublished({ open }: { open: (resume: Unfinished) => void }) {
  useSyncExternalStore(subscribe, () => publishing.size);
  if (!unfinished.size) return null;
  return (
    <details className="idea-drafts" open>
      <summary>
        Drafts · {unfinished.size} <span>Cleared on reload</span>
      </summary>
      <div>
        {Array.from(unfinished.values())
          .reverse()
          .map((entry, i) => (
            <button
              key={i}
              disabled={publishing.has(entry.bookmark)}
              type="button"
              onClick={() => {
                if (unfinished.get(entry.bookmark) === entry) open(entry);
              }}
            >
              <strong>
                {entry.draft.title.trim() || entry.draft.markdown.trim().slice(0, 120) || "Untitled idea"}
              </strong>
              <span>
                {entry.base.edition && `r${entry.base.edition.revision} · `}
                {publishing.has(entry.bookmark) ? "Publishing…" : "Resume →"}
              </span>
            </button>
          ))}
      </div>
    </details>
  );
}
function useUnfinished(entry: Unfinished, changed: boolean) {
  const key = entry.bookmark;
  useLayoutEffect(() => {
    unfinished.delete(key);
    if (changed) unfinished.set(key, entry);
  }, [entry, changed]);
  return () => unfinished.delete(key);
}
function target(base: Base, draft: Draft, custom?: string, conflict?: Collision) {
  const revision = conflict ? undefined : base.edition;
  const slug = revision?.slug ?? custom ?? suggest(draft.title);
  const source = revision ? revision.parent : base.source;
  const changed =
    custom !== undefined ||
    Object.keys(draft).some((key) => draft[key as keyof Draft] !== base.draft[key as keyof Draft]);
  const valid = changed && slug !== conflict?.slug && [draft.title, draft.markdown].every((value) => value.trim());
  return { revision, slug, source, changed, valid };
}

function begin({ edition, parent, resume }: Props): Unfinished {
  if (resume) return resume;
  const draft = initial(edition);
  const bookmark = { field: edition ? "markdown" : "title", start: 0, end: 0, top: 0, inside: 0 };
  return {
    bookmark,
    base: { edition, source: edition?.ref ?? parent, draft },
    draft,
    custom: undefined,
    conflict: undefined,
  };
}
// Remember the working line, not the button that took the writer away from it.
function usePlace(place: Bookmark, reading: boolean) {
  const page = useRef<HTMLDivElement>(null);
  const previewPage = useRef<HTMLDivElement>(null);
  const previewTop = useRef(0);
  useLayoutEffect(() => {
    const node = page.current!;
    if (reading) {
      const preview = previewPage.current!;
      preview.scrollTop = previewTop.current;
      return;
    }
    const field = node.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${place.field}"]`);
    if (!field) return;
    const { start, end, top, inside } = place;
    field.setSelectionRange(start, end);
    field.focus({ preventScroll: true });
    field.scrollTop = inside;
    node.scrollTop = top;
  }, [reading, place]);
  function remember(event: React.SyntheticEvent) {
    const target = event.target;
    if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.closest(".form")) {
      place.field = target.name;
      place.start = target.selectionStart ?? 0;
      place.end = target.selectionEnd ?? place.start;
      place.inside = target.scrollTop;
    }
  }
  return {
    preview: {
      ref: previewPage,
      onScroll: (event: React.UIEvent<HTMLDivElement>) => {
        previewTop.current = event.currentTarget.scrollTop;
      },
    },
    write: {
      ref: page,
      onSelect: remember,
      onFocus: remember,
      onBlur: remember,
      onScroll: (event: React.UIEvent<HTMLDivElement>) => {
        if (!reading) place.top = event.currentTarget.scrollTop;
      },
    },
  };
}
// The draft belongs to the edition opened, never a newer one received while typing.
export function IdeaEditor(props: Props) {
  const { onPublished, onClose } = props;
  const [start] = useState(() => begin(props));
  const { base, bookmark } = start;
  const [draft, setDraft] = useState(start.draft);
  const [custom, setCustom] = useState(start.custom);
  const [reading, setReading] = useState(false);
  const place = usePlace(bookmark, reading);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(start.conflict);
  const slugField = useRef<HTMLInputElement>(null);
  const live = useContext(Live);
  const { revision, slug, source, changed, valid } = target(base, draft, custom, conflict);
  const forget = useUnfinished({ bookmark, base, draft, custom, conflict }, changed);
  const ready = live && !saving && valid;
  function collision(latest: IdeaEdition | null) {
    if (revision && latest?.ref === revision.ref && latest?.archived) {
      setError(
        "This idea was archived. Keep your draft, restore the idea in Ideas, then resume your draft to publish.",
      );
      return;
    }
    setConflict({ slug, latest });
    setCustom(slug);
    setReading(false);
    requestAnimationFrame(() => slugField.current?.focus());
  }
  function busy(value: boolean) {
    if (value) publishing.add(bookmark);
    else publishing.delete(bookmark);
    for (const refresh of listeners) refresh();
    setSaving(value);
  }
  async function publish() {
    if (!ready) return;
    if (!ideaSlug.test(slug)) {
      setReading(false);
      requestAnimationFrame(() => slugField.current?.focus());
      setError("Use 1–80 lowercase letters, digits or hyphens. Start with a letter or digit.");
      return;
    }
    const input: IdeaPublication = {
      ...draft,
      slug,
      refs: lines(draft.refs),
      questions: lines(draft.questions),
      expected: revision?.revision ?? null,
      ...(source ? { parent: source } : {}),
    };
    busy(true);
    setError("");
    try {
      const result = await publishIdea(input);
      if (result.applied && result.edition) {
        forget();
        return onPublished(result.edition);
      }
      collision(result.edition);
    } catch (err) {
      setError(`Publication not confirmed. ${String(err)}`);
    } finally {
      busy(false);
    }
  }
  function address() {
    if (revision) return null;
    return (
      <div className="idea-editor-address">
        <label>
          Permanent slug
          <input
            name="slug"
            ref={slugField}
            value={slug}
            placeholder="Generated from the title"
            onChange={(e) => {
              setCustom(e.target.value);
              setError("");
            }}
            readOnly={saving}
            required
            maxLength={80}
            spellCheck={false}
            autoCapitalize="none"
          />
        </label>
        {custom !== undefined && !conflict && (
          <button
            disabled={saving}
            className="link"
            onClick={() => {
              setCustom(undefined);
              setError("");
            }}
          >
            Use title
          </button>
        )}
      </div>
    );
  }
  function actions() {
    return (
      <div className="idea-editor-actions">
        {changed && (
          <button
            className="link"
            disabled={saving}
            onClick={() => {
              if (confirm("Discard this unpublished draft?")) {
                forget();
                onClose();
              }
            }}
          >
            Discard
          </button>
        )}
        {changed && <span>In this pane until reload</span>}
        <button
          className="btn"
          disabled={saving}
          onClick={onClose}
          title={changed ? "Resume in Ideas until you reload or close this pane" : undefined}
        >
          {changed ? "Keep draft" : "Close"}
        </button>
        <button className="btn primary" aria-busy={saving} disabled={!ready} onClick={publish}>
          {saving ? "Publishing…" : conflict && base.edition ? "Publish separately" : "Publish"}
        </button>
      </div>
    );
  }
  function writePage() {
    return (
      <>
        {!revision && source && (
          <span>
            Responding to <code>{source}</code>
          </span>
        )}
        {conflict && (
          <div className="idea-editor-conflict">
            <Conflict latest={conflict.latest} base={base} />
            <div className="form">{address()}</div>
          </div>
        )}
        <div className="form">{fields(draft, setDraft, saving, !conflict && address())}</div>
      </>
    );
  }
  return (
    <div className="idea-editor">
      <div className="idea-editor-actions">
        <strong>{revision ? `Revising r${revision.revision}` : "New idea"}</strong>
        <button className="btn" aria-pressed={!reading} onClick={() => setReading(false)}>
          Write
        </button>
        <button className="btn" aria-pressed={reading} onClick={() => setReading(true)}>
          Preview
        </button>
      </div>
      <div className="idea-editor-scroll" hidden={reading} {...place.write}>
        <div className="idea-editor-page">{writePage()}</div>
      </div>
      {reading && (
        <div className="idea-editor-scroll" {...place.preview}>
          <div className="idea-editor-page">{preview(draft)}</div>
        </div>
      )}
      {(!live || error) && (
        <div className="idea-editor-warning" role="alert">
          {live ? error : "Disconnected. You can still write and keep a draft."}
        </div>
      )}
      {actions()}
    </div>
  );
}
