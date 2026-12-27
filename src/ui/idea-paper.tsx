import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { IdeaEdition, IdeaNote } from "../core/ideas.ts";
import { observationBody, passages, PassageDiscussions, type SelectionNote } from "./idea-discussion.tsx";
import { Live } from "./time.tsx";
import { operation } from "./api.ts";
import { RefChip, Words } from "./words.tsx";
import { Copy } from "./controls.tsx";
import { Workspace } from "./views/host.tsx";
import { ideaLink } from "./route.ts";

type Props = { edition: IdeaEdition; refresh: () => void };
function Note({ edition, refresh, selection, close }: { selection?: SelectionNote; close: () => void } & Props) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, fail] = useState("");
  const [saving, save] = useState(false);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  async function submit(note: string) {
    if (!note.trim() || saving) return;
    save(true);
    fail("");
    try {
      const body = observationBody(selection, note);
      const refs = [edition.ref];
      if (selection?.reply) refs.push(`observation:${selection.reply}`);
      const receipt = await operation("record", { subject: edition.ref, body, refs });
      if (!receipt?.ref) throw Error();
      refresh();
      close();
    } catch {
      fail("Note not confirmed. Check this edition before retrying.");
      save(false);
    }
  }
  return (
    <dialog
      className="ideas-note"
      aria-label="New note"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(String(new FormData(e.currentTarget).get("note")));
        }}
      >
        <strong>
          {selection?.reply ? `Reply to note #${selection.reply}` : "Note"} on {edition.title} · r{edition.revision}
        </strong>
        {selection && <blockquote>{selection.text}</blockquote>}
        <label>
          Shared note
          <textarea autoFocus name="note" required maxLength={6000} readOnly={saving} />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="ideas-tools">
          <button type="button" className="btn" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={saving || !live}>
            Save note
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function IdeaNotes({ edition, notes, refresh }: Props & { notes: IdeaNote[] }) {
  const [open, show] = useState(false);
  return (
    <details>
      <summary>Notes · {notes.length}</summary>
      <button className="link" onClick={() => show(true)}>
        Add a note
      </button>
      {open && <Note edition={edition} refresh={refresh} close={() => show(false)} />}
      {notes.map((n) => (
        <div key={n.id} className="ideas-comment">
          <small>
            {n.author ?? "Human"} · {n.created_at.slice(0, 10)}
          </small>
          <p>{n.body}</p>
          <RefChip value={"observation:" + n.id} />
        </div>
      ))}
    </details>
  );
}
function useQuote(node: React.RefObject<HTMLDivElement | null>) {
  const [quote, set] = useState<SelectionNote>({ text: "" });
  useEffect(() => {
    function read() {
      const selection = getSelection();
      const text =
        selection?.rangeCount && node.current?.contains(selection.getRangeAt(0).commonAncestorContainer)
          ? selection.toString().trim()
          : "";
      if (!text || text.length > 1600) return set((last) => (last.text ? { text: "" } : last));
      const range = selection!.getRangeAt(0);
      if (Array.from(node.current!.querySelectorAll(".ideas-thread")).some((el) => range.intersectsNode(el)))
        return set({ text: "" });
      const start = range.commonAncestorContainer;
      const index = Array.from(node.current!.querySelectorAll(passages)).findIndex((p) => p.contains(start));
      set(index < 0 ? { text } : { text, passage: `p${index + 1}` });
    }
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, []);
  return quote;
}
// Number each kind separately within a pinned edition. Figure shells exist even
// before the chart library has loaded, or if the supplied drawing fails.
type Landmark = { element: HTMLElement; address: string; title: string };
function figureLabel(element: HTMLElement, number: number) {
  const caption = element.nextElementSibling?.querySelector(":scope > em:first-child")?.textContent;
  return caption && /^Figure \d+\b/i.test(caption) ? caption : `Figure ${number}`;
}
function outline(node: HTMLElement) {
  let section = 0,
    figure = 0;
  return Array.from(node.querySelectorAll<HTMLElement>(".ideas-prose > :is(h1,h2,h3,h4,h5,h6,.drawing)"), (element) => {
    if (element.classList.contains("drawing")) {
      figure++;
      return { element, address: `f${figure}`, title: figureLabel(element, figure) };
    }
    // Imported papers already have section links starting at the introduction.
    if (element.matches(".ideas-with-abstract > h2:first-child"))
      return { element, address: "abstract", title: element.textContent };
    return { element, address: `s${++section}`, title: element.textContent };
  });
}
function useContents(node: React.RefObject<HTMLDivElement | null>, section?: string) {
  const [contents, set] = useState<{ items: Landmark[]; missing: boolean }>({ items: [], missing: false });
  useLayoutEffect(() => {
    const items = outline(node.current!);
    const target = section?.startsWith("p")
      ? Array.from(node.current!.querySelectorAll<HTMLElement>(passages)).find((_, i) => `p${i + 1}` === section)
      : items.find((item) => item.address === section)?.element;
    set({ items, missing: !!section && !target });
    if (target) jump(target);
  }, [section]);
  return contents;
}
function jump(el: HTMLElement) {
  el.tabIndex = -1;
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
}
// Keep the entire document in a single Markdown tree (references, math and
// source positions span sections). Never relabel an ordinary lead paragraph.
export function PaperText({ markdown }: { markdown: string }) {
  const abstract = /^\s*##[ \t]+Abstract[ \t]*\r?\n/i.test(markdown);
  return <Words text={markdown} className={abstract ? "ideas-prose ideas-with-abstract" : "ideas-prose"} />;
}
export function IdeaPaper({
  edition: e,
  section,
  refresh,
  notes,
}: Props & { section: string | undefined; notes: IdeaNote[] }) {
  const node = useRef<HTMLDivElement>(null);
  const { items, missing } = useContents(node, section);
  const selection = useQuote(node);
  const { text: quote, passage } = selection;
  const [noting, set] = useState<SelectionNote>();
  const { annotate } = useContext(Workspace);
  return (
    <>
      {missing && <p role="alert">This location is not in this edition.</p>}
      {items.length > 0 && (
        <details className="ideas-outline">
          <summary>Contents</summary>
          {items.map(({ element, address, title }) => (
            <div key={address}>
              <button className="link" onClick={() => jump(element)}>
                {title}
              </button>
              <Copy
                value={ideaLink(e.slug, e.revision, address)}
                label={(address.startsWith("f") ? "Copy figure link: " : "Copy section link: ") + title}
              />
            </div>
          ))}
        </details>
      )}
      <div ref={node}>
        <PaperText markdown={e.markdown} />
      </div>
      <PassageDiscussions node={node} notes={notes} edition={e.ref} reply={set} />
      {quote && !noting && (
        <div className="ideas-selection ideas-tools" onMouseDown={(e) => e.preventDefault()}>
          {passage && <Copy label="Copy passage link" value={ideaLink(e.slug, e.revision, passage)} />}
          <button className="btn" onClick={() => set(selection)}>
            {passage ? "Add note" : "Add edition note"}
          </button>
          <button className="btn primary" onClick={() => annotate?.("“" + quote + "”", [e.ref])}>
            Quote in draft
          </button>
        </div>
      )}
      {noting && <Note edition={e} selection={noting} refresh={refresh} close={() => set(undefined)} />}
    </>
  );
}
