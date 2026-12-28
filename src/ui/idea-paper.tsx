import { createPortal } from "react-dom";
import { withAbstract, withoutAbstract, SectionActions, type Action, type SectionDraft } from "./idea-sections.tsx";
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
const actions = {
  note: ["Add a note", "Shared note", "Save note", "", ""],
  discuss: [
    "Discuss this section",
    "What would you like to discuss?",
    "Draft message",
    "I’d like to discuss this section.",
    "This edition and section will be attached to your draft. Nothing is sent yet.",
  ],
  branch: [
    "Branch from here",
    "What premise should change?",
    "Draft branch",
    "",
    "Ask for a separate reading of this section. You’ll review the draft before sending it.",
  ],
} as const;
function NoteContext({
  edition,
  heading,
  selection,
}: {
  edition: IdeaEdition;
  heading: string;
  selection: SelectionNote | undefined;
}) {
  const chapter = selection?.passage?.startsWith("s") ? selection.passage.slice(1) : undefined;
  return (
    <div className="ideas-note-context">
      <strong>{selection?.reply ? `Reply to note #${selection.reply}` : heading}</strong>
      <span>
        {edition.title} · r{edition.revision}
      </span>
      {selection && (
        <blockquote>
          {chapter && <span className="ideas-ordinal">{chapter}</span>}
          {selection.text}
        </blockquote>
      )}
    </div>
  );
}
function ReadingAction({
  edition,
  refresh,
  selection,
  close,
  action = "note",
}: { selection?: SelectionNote; close: () => void; action?: Action } & Props) {
  const { annotate, focusComposer } = useContext(Workspace);
  const [heading, label, submitLabel, initial, hint] = actions[action];
  const live = useContext(Live);
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, fail] = useState("");
  const [text, edit] = useState<string>(initial);
  const [saving, save] = useState(false);
  useLayoutEffect(() => {
    const d = dialog.current!;
    d.showModal();
    d.querySelector("textarea")!.select();
    return () => d.close();
  }, []);
  const canSave = live && !saving && !!text.trim();
  function draft() {
    if (!selection?.passage) return;
    const prompt =
      action === "branch"
        ? `Develop a separate reading in Ideas. Publish under a new slug with expected:null and ${edition.ref} as parent. Leave the original unchanged.`
        : "";
    const message = [`Section ${selection.passage.slice(1)} · ${selection.text}`, text.trim(), prompt]
      .filter(Boolean)
      .join("\n\n");
    if (!annotate?.(message, [edition.ref]))
      return fail("Couldn’t add to the draft. Check your composer and try again.");
    dialog.current!.close();
    close();
    focusComposer?.();
  }
  async function submit() {
    if (!canSave) return;
    if (action !== "note") return draft();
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
      aria-label={heading}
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
        <NoteContext edition={edition} heading={heading} selection={selection} />
        <label>
          {label}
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
        {hint && <p className="ideas-draft-hint">{hint}</p>}
        {!live && <p role="status">Reconnect to continue.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button type="button" className="btn" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            aria-keyshortcuts="Control+Enter Meta+Enter"
            title={`${submitLabel} (⌘ Enter or Ctrl Enter)`}
            disabled={!canSave}
          >
            {saving ? "Saving…" : submitLabel}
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
      {open && <ReadingAction edition={edition} refresh={refresh} close={() => show(false)} />}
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
      if (
        Array.from(node.current!.querySelectorAll(".ideas-thread, [data-section-end]")).some((el) =>
          range.intersectsNode(el),
        )
      )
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
type Landmark = { element: HTMLElement; address: string; title: string; slot?: HTMLElement | undefined };
function figureLabel(element: HTMLElement, number: number) {
  const caption = element.nextElementSibling?.querySelector(":scope > em:first-child")?.textContent;
  return caption && /^Figure \d+\b/i.test(caption) ? caption : `Figure ${number}`;
}
function outline(node: HTMLElement) {
  let figure = 0;
  const slots = node.querySelectorAll<HTMLElement>(".ideas-prose > [data-section-end]");
  return Array.from(node.querySelectorAll<HTMLElement>(".ideas-prose > :is(h1,h2,h3,h4,h5,h6,.drawing)"), (element) => {
    if (element.classList.contains("drawing")) {
      figure++;
      return { element, address: `f${figure}`, title: figureLabel(element, figure) };
    }
    // Imported papers already have section links starting at the introduction.
    if (element.matches(".ideas-with-abstract > h2:first-child"))
      return { element, address: "abstract", title: element.textContent };
    const number = element.dataset.chapter!;
    const title = element.textContent.trim().replace(/\s+/g, " ") || `Section ${number}`;
    return { element, address: `s${number}`, title, slot: slots[Number(number) - 1] };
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
// A short final chapter can never reach the sticky bar. At the end, honor
// the actual jump, even when several headings share the same scroll offset.
function readingLocation(items: Landmark[], edge: number, scroll: Element) {
  const atEnd = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 1;
  if (!atEnd) return currentLandmark(items, edge);
  const jump = items.find((item) => item.element === document.activeElement);
  if (jump && jump.element.getBoundingClientRect().top >= edge - 2) return jump;
  return scroll.scrollTop ? items.at(-1) : currentLandmark(items, edge);
}
function MarginContents({ items, current }: { items: Landmark[]; current: Landmark | undefined }) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const side = nav.current?.closest(".ideas-side");
    const row = nav.current?.querySelector("[aria-current]");
    if (!side || !row || !side.clientHeight || side.contains(document.activeElement) || side.matches(":hover")) return;
    const { top, bottom } = row.getBoundingClientRect();
    const box = side.getBoundingClientRect();
    if (top < box.top || bottom > box.bottom)
      side.scrollTop += ((top - box.top) / box.height - 1 / 3) * side.clientHeight;
  }, [current]);
  const chapters = items.filter((item) => item.slot);
  if (!chapters.length) return null;
  const active =
    current && (current.slot ? current : items.slice(0, items.indexOf(current)).findLast((item) => item.slot));
  return (
    <nav ref={nav} aria-label="In this edition" className="ideas-index">
      <h2>In this edition</h2>
      {chapters.map(({ address, title, element }) => (
        <button
          key={address}
          title={title}
          aria-current={active?.address === address ? "location" : undefined}
          onClick={() => jump(element)}
        >
          <span className="ideas-ordinal">{address.slice(1)}</span>
          <span>{title}</span>
        </button>
      ))}
    </nav>
  );
}
function Contents({ edition, items, margin }: { edition: IdeaEdition; items: Landmark[]; margin: HTMLElement | null }) {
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
      const height = bar.getBoundingClientRect().height;
      const zoom = height / (bar.offsetHeight || 1);
      const edge = scroll.getBoundingClientRect().top + height + inset * zoom + 1;
      select(readingLocation(items, edge, scroll));
    };
    const observer = new ResizeObserver(read);
    observer.observe(bar.closest("article")!);
    scroll.addEventListener("scroll", read);
    scroll.addEventListener("focusin", focused);
    function focused(event: Event) {
      if (items.some((item) => item.element === event.target)) read();
    }
    read();
    return () => {
      scroll.removeEventListener("scroll", read);
      scroll.removeEventListener("focusin", focused);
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
      {margin && createPortal(<MarginContents items={items} current={current} />, margin)}
      <button className="ideas-contents" ref={trigger} popoverTarget={id}>
        Contents <span aria-hidden="true" className="disclosure-chevron" />
        <span>
          {current?.slot && <span className="ideas-ordinal">{current.address.slice(1)}</span>}
          {current?.title}
        </span>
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
                {address.startsWith("s") && <span className="ideas-ordinal">{address.slice(1)}</span>}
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
  return (
    <Words
      text={markdown}
      decorate={abstract ? withAbstract : withoutAbstract}
      className={abstract ? "ideas-prose ideas-with-abstract" : "ideas-prose"}
    />
  );
}
export function IdeaPaper({
  edition: e,
  margin,
  section,
  refresh,
  notes,
}: Props & { margin: HTMLElement | null; section: string | undefined; notes: IdeaNote[] }) {
  const node = useRef<HTMLDivElement>(null);
  const { items, missing } = useContents(node, e.ref, section);
  const selection = useQuote(node);
  const { text: quote, passage } = selection;
  const [noting, open] = useState<SectionDraft>();
  const set = (selection: SelectionNote) => open({ action: "note", selection });
  const { annotate } = useContext(Workspace);
  return (
    <>
      {missing && <p role="alert">This location is not in this edition.</p>}
      {items.length > 0 && <Contents edition={e} items={items} margin={margin} />}
      <div ref={node}>
        <PaperText markdown={e.markdown} />
      </div>
      {items.map(
        ({ slot, address, title }) =>
          slot && createPortal(<SectionActions address={address} title={title} open={open} />, slot, address),
      )}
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
      {noting && <ReadingAction edition={e} {...noting} refresh={refresh} close={() => open(undefined)} />}
    </>
  );
}
