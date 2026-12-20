// Every key the interface answers, by place. The help sheet lists them all; each place prints its own hints from
// the same entries, so a hint and the sheet cannot disagree.
import { quickKey } from "./quick-key.ts";
import { Fragment, useEffect, useRef } from "react";
import { dismissCodebaseComposer } from "./codebase-compose-events.ts";
import { installAreaFocus } from "./area-focus.ts";
import { setParam } from "./route.ts";

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

type Binding = { keys: string[][]; does: string };

export const quickBinding = { keys: [["⌃⌘J"]], does: "open Needs you from any app (opt in under Settings)" };

export const KEYS = {
  ...(quickKey ? { desktop: { title: "Desktop", quick: quickBinding } } : {}),
  anywhere: {
    title: "Anywhere",
    palette: { keys: [[`${mod}K`]], does: "go to or do" },
    search: { keys: [[`${mod}K`, "Tab"]], does: "search every record" },
    write: { keys: [["/"]], does: "write" },
    needs: { keys: [["n"]], does: "needs you, oldest first" },
    switch: { keys: [["⌥↑", "⌥↓"]], does: "switch agent" },
    unread: { keys: [["u"]], does: "next agent with something new" },
    catchUp: { keys: [["b"]], does: "catch up on results" },
    tasks: { keys: [["t"]], does: "tasks" },
    stop: { keys: [["⌥."]], does: "stop the agent you see" },
    focus: { keys: [["F6", "⇧F6"]], does: "cycle focus between rail, record, composer and side panel" },
    rail: { keys: [[`${mod}B`]], does: "fold or open the rail" },
    resize: { keys: [["←", "→"]], does: "resize a focused edge; double-click resets" },
    zoom: { keys: [[`${mod}+`, `${mod}-`]], does: "zoom the workspace in or out" },
    actualSize: { keys: [[`${mod}0`]], does: "reset workspace zoom" },
    help: { keys: [["?"]], does: "all keys" },
    close: { keys: [["Esc"]], does: "close the topmost layer, then picked lines, full screen chat or the side panel" },
  },
  rail: {
    title: "The rail",
    fold: { keys: [["⌥←", "⌥→"]], does: "fold or open the agents below; ⌥← goes up" },
    filter: { keys: [["f"]], does: "filter agents" },
    pin: { keys: [["p"]], does: "pin or unpin the view in focus" },
  },
  observations: {
    title: "Observations",
    filter: { keys: [["f"]], does: "filter loaded observations" },
    open: { keys: [["Enter"]], does: "open the first filter result" },
  },
  tasks: {
    title: "Tasks",
    move: {
      keys: [
        ["↑", "↓"],
        ["j", "k"],
      ],
      does: "move between tasks",
    },
    open: { keys: [["Enter"]], does: "open the task" },
    filter: { keys: [["f"]], does: "filter tasks" },
    back: { keys: [["Esc"]], does: "back to the list, from a task" },
  },
  nucleus: {
    title: "Nucleus",
    tabs: { keys: [["[", "]"]], does: "previous or next reader tab" },
    latest: { keys: [["⇧←"]], does: "latest reply or report" },
    deck: { keys: [["←", "→"]], does: "newer or older reply or report" },
    scroll: {
      keys: [
        ["↑", "↓"],
        ["Space", "⇧Space"],
      ],
      does: "scroll a reply or report by line or page",
    },
    motion: { keys: [["Space"]], does: "pause or resume motion when the text fits" },
    labels: { keys: [["l"]], does: "show or hide labels" },
    immerse: { keys: [["i"]], does: "toggle immersive mode" },
    close: { keys: [["Esc"]], does: "close the reader or inspector, or leave immersive mode" },
  },
  floor: {
    title: "The floor",
    pin: { keys: [["p"]], does: "pin the agent in focus to a desk" },
    done: { keys: [["d"]], does: "put the focused agent and eligible descendants on leave, or restore the agent" },
    density: { keys: [["v"]], does: "desks or rows" },
  },
  codebase: {
    title: "Codebase",
    quickFile: { keys: [[`${mod}P`]], does: "fuzzy find a file or reopen a recent one" },
    grep: { keys: [[`${mod}⇧F`]], does: "search text in workspace files" },
    findMove: { keys: [["↑", "↓"]], does: "move through file matches" },
    findOpen: { keys: [["Enter"]], does: "open the selected file match" },
    fileMenu: { keys: [["⇧F10"]], does: "actions for the focused tab, tree row or editor selection" },
    closeTab: { keys: [["Delete"]], does: "close the focused file tab" },
    save: { keys: [[`${mod}S`]], does: "save the current file, in the editor" },
    attach: { keys: [[`${mod}⇧Enter`]], does: "attach selected saved lines" },
  },
  record: {
    title: "A record",
    find: { keys: [[`${mod}F`]], does: "find in this record" },
    move: {
      keys: [
        ["↑", "↓"],
        ["j", "k"],
      ],
      does: "move between entries",
    },
    fork: { keys: [["f"]], does: "fork from the chosen entry" },
    attach: { keys: [["a"]], does: "attach it to the message" },
    send: { keys: [["s"]], does: "send it to another agent" },
    saw: { keys: [["w"]], does: "the model's context there" },
    compare: { keys: [["c"]], does: "compare a stack edit" },
    more: { keys: [["."]], does: "more actions on the chosen entry" },
    previous: { keys: [["["]], does: "previous turn" },
    next: { keys: [["]"]], does: "next turn" },
    lines: { keys: [["↑", "↓"]], does: "pick output lines, in focused output" },
    extend: { keys: [["⇧↑", "⇧↓"]], does: "extend the picked lines" },
    clear: { keys: [["Esc"]], does: "clear the picked lines" },
  },
  composer: {
    title: "The composer",
    send: { keys: [["Enter"]], does: "send" },
    advance: { keys: [[`${mod}Enter`]], does: "send and next unread, or start and continue" },
    stash: { keys: [[`${mod}S`]], does: "park or restore a prompt" },
    line: { keys: [["⇧Enter"]], does: "new line" },
    mention: { keys: [["@"]], does: "mention" },
    prompt: { keys: [["/"]], does: "insert a saved prompt" },
    choose: { keys: [["↑", "↓"]], does: "move in the list" },
    pick: { keys: [["Enter"], ["Tab"]], does: "pick from it" },
    close: { keys: [["Esc"]], does: "close it" },
    recall: { keys: [["↑"]], does: "last message, in an empty field" },
    leave: { keys: [["Esc"]], does: "leave the field" },
  },
  needs: {
    title: "Needs you",
    later: { keys: [["n"], ["⌥N"]], does: "next item, nothing recorded" },
    option: { keys: [["1"], ["2"], ["3"]], does: "focus an option" },
    answer: { keys: [["Enter"]], does: "answer, or choose the focused option" },
    close: { keys: [["Esc"]], does: "close" },
  },
  score: {
    title: "The score",
    marks: { keys: [["←", "→"]], does: "step through the marks" },
    open: { keys: [["Enter"]], does: "open the mark's entry" },
    clear: { keys: [["Esc"]], does: "leave the mark" },
    zoom: { keys: [[`${mod}wheel`]], does: "zoom, in the Time view" },
    pan: { keys: [["⇧wheel"]], does: "pan, in the Time view" },
    range: { keys: [["drag"]], does: "zoom the Time view to that range" },
  },
  palette: {
    title: "Go to or do",
    choose: { keys: [["↑", "↓"]], does: "choose" },
    run: { keys: [["Enter"]], does: "go or do" },
    search: { keys: [["Tab"]], does: "search every record" },
    open: { keys: [["Enter"]], does: "open the entry" },
    back: { keys: [["Esc"]], does: "back" },
  },
  view: {
    title: "An agent-made view",
    move: { keys: [["↑", "↓"]], does: "move in a list" },
    pick: { keys: [["Enter"], ["Space"]], does: "choose" },
    fold: { keys: [["←", "→"]], does: "open or fold a folder; step through pictures" },
    close: { keys: [["Esc"]], does: "close a suggestion list" },
    extend: { keys: [["⇧↑", "⇧↓"]], does: "extend the picked lines" },
    comment: { keys: [["c"]], does: "comment on what is picked" },
    attach: { keys: [["a"]], does: "attach it to the message" },
    find: { keys: [["/"]], does: "find in a file or output" },
    wrap: { keys: [["w"]], does: "wrap long lines" },
    change: { keys: [["j", "k"]], does: "next or previous change" },
    file: { keys: [["n", "p"]], does: "next or previous file" },
    split: { keys: [["s"]], does: "split or unified" },
    save: { keys: [["Enter"]], does: "save the comment" },
    line: { keys: [["⇧Enter"]], does: "new line in a comment" },
    zoom: { keys: [["f"], ["1"], ["2"]], does: "fit or zoom a picture" },
    card: { keys: [["⇧←", "⇧→"]], does: "move a card to a column" },
    rank: { keys: [["⌥↑", "⌥↓"]], does: "move an item in a ranking" },
    undo: { keys: [["Esc"]], does: "take back a card's move, or clear the pick" },
  },
} satisfies Record<string, { title: string } & Record<string, Binding | string>>;

export function Kbd({ of }: { of: Binding }) {
  return of.keys.map((keys, i) => (
    <Fragment key={i}>
      {i > 0 && " or "}
      {keys.map((key) => (
        <span key={key} className="kbd">
          {key}
        </span>
      ))}
    </Fragment>
  ));
}

// The keys and what they do, as a place prints it beside the control.
export function KeyHint({ of }: { of: Binding }) {
  return (
    <span className="key-hint">
      <Kbd of={of} /> <span className="does">{of.does}</span>
    </span>
  );
}

export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.closest("input, textarea, select, .xterm, .codebase-editor") !== null || target.isContentEditable);

export function openKeySheet() {
  document.querySelector<HTMLDialogElement>(".key-sheet")?.showModal();
}

export function KeySheet() {
  useEffect(installAreaFocus, []);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "?" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      openKeySheet();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <dialog
      ref={dialog}
      className="key-sheet"
      aria-label="Keys"
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <header className="key-sheet-h">
        <h2>Keys</h2>
        <button type="button" className="btn small" onClick={() => dialog.current?.close()}>
          Close <Kbd of={KEYS.anywhere.close} />
        </button>
      </header>
      <div className="key-scroll" role="region" aria-label="Shortcuts" tabIndex={0}>
        <div className="key-groups">
          {Object.entries(KEYS).map(([place, { title, ...bindings }]) => (
            <section key={place} className="key-group" data-place={place}>
              <h3 className="label">{title}</h3>
              <dl>
                {Object.entries(bindings as Record<string, Binding>).map(([id, binding]) => (
                  <Fragment key={id}>
                    <dt>
                      <Kbd of={binding} />
                    </dt>
                    <dd>{binding.does}</dd>
                  </Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}

// Escape closes the topmost transient layer and nothing else: of the @ list, popovers, menus, the agent card, sheets,
// dialogs and the drawer, the one opened last; with none open, picked lines, full screen chat, then the side panel. It never navigates
// and never touches a draft. Dialogs and auto popovers close themselves; this only keeps the key from everything
// beneath them, closes manual popovers, and gives focus back to the element that opened a layer.
// The record that shows picked lines puts here how to clear them.
export const pickedLines: { clear: (() => void) | null } = { clear: null };
const open: { layer: HTMLElement; opener: Element | null }[] = [];
const shown = (layer: HTMLElement) =>
  layer.isConnected && (layer.matches(":popover-open") || (layer instanceof HTMLDialogElement && layer.open));

document.addEventListener(
  "beforetoggle",
  (event) => {
    const layer = event.target as HTMLElement;
    const at = open.findIndex((l) => l.layer === layer);
    const was = at >= 0 ? open.splice(at, 1)[0] : null;
    if ((event as ToggleEvent).newState === "open") {
      if (layer instanceof HTMLDialogElement)
        document.querySelector<HTMLElement>(".agent-card:popover-open")?.hidePopover();
      open.push({ layer, opener: was?.opener ?? document.activeElement });
    } else if (was && layer.contains(document.activeElement)) {
      const opener = was.opener;
      setTimeout(() => {
        const lost = document.activeElement === document.body || layer.contains(document.activeElement);
        if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus();
      });
    }
  },
  true,
);

addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || !event.isTrusted || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const stop = () => (event.preventDefault(), event.stopPropagation());
    const layer = open.findLast((l) => shown(l.layer))?.layer;
    if (layer) return closeLayer(event, layer, target);
    if (dismissCodebaseComposer()) return stop();
    if (typing(target)) return;
    closeSelectionOrPanel(target, stop);
  },
  true,
);

function closeLayer(event: KeyboardEvent, layer: HTMLElement, target: HTMLElement) {
  if (layer.id === "mention-list" || layer.contains(target)) return;
  event.stopPropagation();
  if (layer.popover === "manual") {
    event.preventDefault();
    layer.hidePopover();
  }
}

function closeSelectionOrPanel(target: HTMLElement, stop: () => void) {
  if (pickedLines.clear) {
    if (document.querySelector(".ln.picked")?.parentElement!.contains(target)) return;
    stop();
    return pickedLines.clear();
  }
  if (document.querySelector('.chat-fullscreen[aria-expanded="true"]')) return;
  if (new URLSearchParams(location.search).has("panel") && !target.closest(".panel")) {
    stop();
    setParam("panel", null);
  }
}
