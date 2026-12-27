import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { IdeaEdition, IdeaNote } from "../core/ideas.ts";
import {
  observationBody,
  passages,
  PassageDiscussions,
  useNoteLocations,
  revealNote,
  type SelectionNote,
} from "./idea-discussion.tsx";
import { Live } from "./time.tsx";
import { operation } from "./api.ts";
import { RefChip, Words } from "./words.tsx";
import { Copy } from "./controls.tsx";
import { Workspace } from "./views/host.tsx";
import { ideaLink } from "./route.ts";
import "./idea-paper.css";
export { PaperDiscussion } from "./idea-discussion.tsx";

type Props = { edition: IdeaEdition; refresh: () => void };
function Note({ edition, refresh, selection, close }: { selection?: SelectionNote; close: () => void } & Props) {
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, fail] = useState("");
  const [text, edit] = useState("");
  const [saving, save] = useState(false);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    d.querySelector("textarea")!.focus();
    return () => d.close();
  }, []);
  const canSave = live && !saving && !!text.trim();
  async function submit() {
    if (!canSave) return;
    save(true);
    fail("");
    try {
      const body = observationBody(selection, text);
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
          void submit();
        }}
      >
        <div className="ideas-note-context">
          <strong>
            {selection?.reply ? `Reply to note #${selection.reply}` : "Note"} on {edition.title} · r{edition.revision}
          </strong>
          {selection && <blockquote>{selection.text}</blockquote>}
        </div>
        <label>
          Shared note
          <textarea
            required
            maxLength={6000}
            value={text}
            onChange={(e) => edit(e.target.value)}
            readOnly={saving}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
        </label>
        {!live && <p role="status">Reconnect to save this note.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="ideas-tools">
          <button type="button" className="btn" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            aria-keyshortcuts="Control+Enter Meta+Enter"
            title="Save note (⌘ Enter or Ctrl Enter)"
            disabled={!canSave}
          >
            {saving ? "Saving…" : "Save note"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function IdeaNotes({ edition, notes, refresh }: Props & { notes: IdeaNote[] }) {
  const [open, show] = useState(false);
  const locations = useNoteLocations();
  return (
    <details>
      <summary>Notes · {notes.length}</summary>
      <button className="link" onClick={() => show(true)}>
        Add a note
      </button>
      {open && <Note edition={edition} refresh={refresh} close={() => show(false)} />}
      {notes.map((n) => {
        const location = locations.get(n.id);
        return (
          <div key={n.id} className="ideas-comment">
            <small>
              {n.author ?? "Human"} · {n.created_at.slice(0, 10)}
            </small>
            {location && (
              <button className="ideas-quotation" title="Show in paper" onClick={() => revealNote(location)}>
                <span>{location.text}</span>
                Show in paper
              </button>
            )}
            <p>{location?.comment ?? n.body}</p>
            <RefChip value={"observation:" + n.id} />
          </div>
        );
      })}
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
// Keep a place in the text, not a percentage of a changing scroll range.
// Section links always win. Only remember addresses and offsets in this pane.
const places = new Map<string, { index: number; inset: number }>();
function remember(scroll: HTMLElement, ref: string) {
  if (!scroll.clientHeight) return;
  places.delete(ref);
  if (!scroll.scrollTop) return;
  const blocks = Array.from(scroll.querySelectorAll(passages));
  const edge = scroll.getBoundingClientRect().top;
  const index = blocks.findIndex((el) => el.getBoundingClientRect().bottom > edge);
  if (index < 0) return;
  const inset = blocks[index]!.getBoundingClientRect().top - edge;
  if (inset > scroll.clientHeight) return;
  places.set(ref, { index, inset });
  if (places.size > 32) places.delete(places.keys().next().value!);
}
function useContents(node: React.RefObject<HTMLDivElement | null>, ref: string, section?: string) {
  const [contents, set] = useState<{ items: Landmark[]; missing: boolean; target: HTMLElement | undefined }>({
    items: [],
    missing: false,
    target: undefined,
  });
  useLayoutEffect(() => {
    const items = outline(node.current!);
    const target = section?.startsWith("p")
      ? Array.from(node.current!.querySelectorAll<HTMLElement>(passages)).find((_, i) => `p${i + 1}` === section)
      : items.find((item) => item.address === section)?.element;
    set({ items, missing: !!section && !target, target });
  }, [section]);
  // Wait for the navigator and passage notes to take their space before landing.
  useLayoutEffect(() => {
    if (contents.target) jump(contents.target);
    else if (!section) {
      const mark = places.get(ref);
      const block = mark && node.current!.querySelectorAll(passages)[mark.index];
      if (block) {
        const scroll = block.closest(".ideas-scroll")!;
        scroll.scrollTop += block.getBoundingClientRect().top - scroll.getBoundingClientRect().top - mark.inset;
      }
    }
  }, [contents]);
  useLayoutEffect(() => {
    const scroll = node.current!.closest<HTMLElement>(".ideas-scroll")!;
    return () => remember(scroll, ref);
  }, [ref]);
  return contents;
}
function jump(el: HTMLElement) {
  el.tabIndex = -1;
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
}
// Headings and figures are in document order. Inspect only the few needed
// for this frame, even when a paper has hundreds of sections.
function currentLandmark(items: Landmark[], edge: number) {
  let start = 0,
    end = items.length;
  while (start < end) {
    const mid = (start + end) >>> 1;
    if (items[mid]!.element.getBoundingClientRect().top <= edge) start = mid + 1;
    else end = mid;
  }
  return items[start - 1];
}
function Contents({ edition, items }: { edition: IdeaEdition; items: Landmark[] }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLElement>(null);
  // Build rows only on demand. Rapid close/reopen can coalesce into a
  // single toggle event; center and focus the current row on every opening.
  const [opened, show] = useState<number>();
  const [current, select] = useState<Landmark>();
  useLayoutEffect(() => {
    const bar = trigger.current!;
    const scroll = bar.closest(".ideas-scroll")!;
    const read = () => {
      const inset = parseFloat(getComputedStyle(scroll).scrollPaddingTop) || 0;
      // Match scrollIntoView's landing line, including fractional scroll rounding.
      const edge = scroll.getBoundingClientRect().top + bar.offsetHeight + inset + 1;
      select(currentLandmark(items, edge));
    };
    const observer = new ResizeObserver(read);
    observer.observe(bar.closest("article")!);
    scroll.addEventListener("scroll", read);
    read();
    return () => {
      scroll.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [items]);
  useLayoutEffect(() => {
    if (opened === undefined) return;
    const nav = menu.current!;
    const chosen = nav.querySelector<HTMLElement>('[aria-current="location"]')!;
    nav.scrollTop = chosen.offsetTop - nav.clientHeight / 2;
    chosen.focus({ preventScroll: true });
  }, [opened]);
  function visit(element: HTMLElement) {
    menu.current!.hidePopover();
    jump(element);
  }
  return (
    <>
      <button className="ideas-contents" ref={trigger} popoverTarget={id}>
        Contents <span aria-hidden="true" className="disclosure-chevron" />
        <span>{current?.title}</span>
      </button>
      <nav
        className="ideas-sections"
        id={id}
        ref={menu}
        popover="auto"
        aria-label="Contents"
        onToggle={(event) => show(event.newState === "open" ? event.timeStamp : undefined)}
      >
        <button
          aria-current={!current ? "location" : undefined}
          onClick={() => visit(trigger.current!.closest("article")!)}
        >
          Top of paper
        </button>
        {opened !== undefined &&
          items.map(({ element, address, title }) => (
            <div key={address}>
              <button
                aria-current={current?.address === address ? "location" : undefined}
                onClick={() => visit(element)}
              >
                {title}
              </button>
              <Copy
                value={ideaLink(edition.slug, edition.revision, address)}
                label={(address.startsWith("f") ? "Copy figure link: " : "Copy section link: ") + title}
              />
            </div>
          ))}
      </nav>
    </>
  );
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
  const { items, missing } = useContents(node, e.ref, section);
  const selection = useQuote(node);
  const { text: quote, passage } = selection;
  const [noting, set] = useState<SelectionNote>();
  const { annotate } = useContext(Workspace);
  return (
    <>
      {missing && <p role="alert">This location is not in this edition.</p>}
      {items.length > 0 && <Contents edition={e} items={items} />}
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
          {annotate && (
            <button className="btn primary" onClick={() => annotate("“" + quote + "”", [e.ref])}>
              Quote in draft
            </button>
          )}
        </div>
      )}
      {noting && <Note edition={e} selection={noting} refresh={refresh} close={() => set(undefined)} />}
    </>
  );
}
