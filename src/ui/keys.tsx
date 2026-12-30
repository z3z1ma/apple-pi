import { tools as canvasTools } from "./canvas-editor-tools.ts";
import { tapToSend } from "./mobile-writing.ts";
// Every key the interface answers, by place. The help sheet lists them all; each place prints its own hints from
// the same entries, so a hint and the sheet cannot disagree.
import { paneGeneration } from "./pane.ts";
import { quickKey } from "./quick-key.ts";
import { Fragment, memo, useEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent } from "react";
import { session, localOwner } from "./identity.ts";
import { shortcutFilter } from "./shortcut-sheet-search.ts";
import "./shortcut-sheet.css";
import { dismissCodebaseComposer } from "./codebase-compose-events.ts";
import { installAreaFocus } from "./area-focus.ts";
import { mainCovered, setParam, sideCovered } from "./route.ts";

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

type Binding = { keys: string[][]; does: string };

export const quickBinding = { keys: [["⌃⌘J"]], does: "open Needs you from any app (opt in under Settings)" };

export const KEYS = {
  ...(quickKey ? { desktop: { title: "Desktop", quick: quickBinding } } : {}),
  anywhere: {
    title: "Anywhere",
    palette: { keys: [[`${mod}K`]], does: "open the Go to or do command palette" },
    search: { keys: [[`${mod}K`, "Tab"]], does: "search every record" },
    write: { keys: [["/"]], does: "focus the composer to write a message" },
    needs: { keys: [["n"]], does: "open Needs you, oldest first" },
    switch: { keys: [["⌥↑", "⌥↓"]], does: "switch agent" },
    unread: { keys: [["u"]], does: "next agent with something new" },
    catchUp: { keys: [["b"]], does: "catch up on results" },
    tasks: { keys: [["t"]], does: "open Tasks" },
    stop: { keys: [["⌥."]], does: "stop the agent you see" },
    focus: { keys: [["F6", "⇧F6"]], does: "cycle focus between rail, record, composer and side panel" },
    rail: { keys: [[`${mod}B`]], does: "show or hide Places labels" },
    resize: { keys: [["←", "→"]], does: "resize a focused edge; double-click resets" },
    zoom: { keys: [[`${mod}+`, `${mod}-`]], does: "zoom the workspace in or out" },
    actualSize: { keys: [[`${mod}0`]], does: "reset workspace zoom" },
    help: { keys: [["?"]], does: "show keyboard shortcuts" },
    close: { keys: [["Esc"]], does: "close the topmost layer, then picked lines, full screen chat or the side panel" },
  },
  rail: {
    title: "The rail",
    fold: { keys: [["⌥←", "⌥→"]], does: "fold or open the agents below; ⌥← goes up" },
    filter: { keys: [["f"]], does: "filter agents" },
    pin: { keys: [["p"]], does: "pin or unpin the app in focus" },
  },
  catchUp: {
    title: "Catch up",
    filter: { keys: [["f"]], does: "search loaded agents, tasks and reply previews" },
    move: {
      keys: [
        ["↑", "↓"],
        ["Home", "End"],
      ],
      does: "move in the reply list without opening a reply",
    },
    open: { keys: [["Enter"]], does: "read a reply or open the first search result" },
    scan: { keys: [["←", "→"]], does: "compare run times on the chart; Enter opens a reply" },
    step: { keys: [["[", "]"]], does: "previous or next reply in the list, from the reader" },
    back: { keys: [["Esc"]], does: "return from the reader to the reply list" },
  },
  direction: {
    title: "Direction",
    filter: { keys: [["f"]], does: "search principles, goals and research" },
    move: {
      keys: [
        ["↑", "↓"],
        ["Home", "End"],
      ],
      does: "move through results",
    },
    open: { keys: [["Enter"]], does: "open the focused record or first search result" },
    split: { keys: [["⇧Enter"]], does: "open a focused record in split" },
  },
  ideas: {
    title: "Ideas",
    filter: { keys: [["f"]], does: "find a paper by title, author, summary or slug" },
    move: {
      keys: [
        ["↑", "↓"],
        ["Home", "End"],
      ],
      does: "move through this page of ideas",
    },
    open: { keys: [["Enter"]], does: "read the focused paper or the first search result" },
    split: { keys: [["⇧Enter"]], does: "open a focused paper in split" },
    note: { keys: [[`${mod}Enter`]], does: "save a shared note while writing it" },
  },
  decisions: {
    title: "Decisions",
    filter: { keys: [["f"]], does: "search decisions, answers, revisions and updates" },
    move: {
      keys: [
        ["↑", "↓"],
        ["Home", "End"],
      ],
      does: "move between decisions on the current page",
    },
    open: { keys: [["Enter"]], does: "open the focused decision" },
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
  canvas: {
    title: "Canvas",
    ...Object.fromEntries(
      Object.entries(canvasTools).map(([tool, [key, label]]) => [tool, { keys: [[key]], does: label }]),
    ),
    move: { keys: [["←", "↑", "↓", "→"]], does: "nudge the selection; hold Shift for ten units" },
    label: { keys: [["Enter"]], does: "edit or finish a label; Shift + Enter adds a line" },
    pan: { keys: [["Space", "drag"]], does: "pan the canvas" },
    zoom: { keys: [[`${mod}wheel`]], does: "zoom around the pointer" },
    fit: { keys: [["0"], ["1"]], does: "fit the selection or the entire canvas" },
    undo: { keys: [[`${mod}Z`], [`⇧${mod}Z`]], does: "undo or redo a local edit" },
    selectAll: { keys: [[`${mod}A`]], does: "select all objects" },
    duplicate: { keys: [[`${mod}D`]], does: "duplicate the selection" },
    stack: { keys: [["[", "]"]], does: "send to back or bring to front" },
    copy: { keys: [[`${mod}C`], [`${mod}X`], [`${mod}V`]], does: "copy, cut or paste objects as canvas JSON" },
    remove: { keys: [["Delete"], ["Backspace"]], does: "delete objects and attached connectors" },
    cancel: { keys: [["Esc"]], does: "cancel a gesture, exit a tool or clear the selection" },
  },
  nucleus: {
    title: "Nucleus",
    aim: { keys: [["←", "↑", "↓", "→"]], does: "use the arrow keys on the map to aim at an agent" },
    center: { keys: [["c"]], does: "center the map on the agent you’re aiming at" },
    chat: { keys: [["Enter"], ["o"]], does: "open chat with the targeted or centered agent on the map" },
    split: { keys: [["⇧Enter"]], does: "open that agent’s chat in split from the map" },
    connections: { keys: [["[", "]"]], does: "previous or next connection on the map with the reader closed" },
    clear: { keys: [["Esc"]], does: "clear the aim or selected connection on the map" },
    latest: { keys: [["⇧←"]], does: "latest workspace report" },
    deck: { keys: [["←", "→"]], does: "newer or older workspace report" },
    scroll: {
      keys: [
        ["↑", "↓"],
        ["Space", "⇧Space"],
      ],
      does: "scroll a report by line or page",
    },
    motion: { keys: [["Space"]], does: "pause or resume motion when the text fits" },
    labels: { keys: [["l"]], does: "show or hide labels" },
    immerse: { keys: [["i"]], does: "toggle immersive mode" },
    close: { keys: [["Esc"]], does: "close the reader or leave immersive mode" },
  },
  agentMenu: {
    title: "Agent actions menu",
    pin: { keys: [["p"]], does: "pin or unpin the agent" },
    done: { keys: [["d"]], does: "put the agent and eligible descendants on leave, or restore the agent" },
  },
  git: {
    title: "Git",
    layout: { keys: [["v"]], does: "cycle Diff, Log, Side by side and Stacked on a wide canvas" },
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
    orbit: { keys: [["o"]], does: "reveal this agent in Nucleus" },
    leave: { keys: [["Esc"]], does: "leave the composer, then reveal this agent in Nucleus" },
    find: { keys: [[`${mod}F`]], does: "find in this record" },
    move: {
      keys: [
        ["↑", "↓"],
        ["j", "k"],
      ],
      does: "move between entries",
    },
    fork: { keys: [["f"]], does: "fork from the chosen entry" },
    attach: { keys: [["a"]], does: "attach the chosen entry to your message" },
    send: { keys: [["s"]], does: "send the chosen entry to another agent" },
    saw: { keys: [["w"]], does: "see the model’s context at this entry" },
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
    send: { keys: [["Enter"]], does: "send the message" },
    advance: { keys: [[`${mod}Enter`]], does: "send and next unread, or start and continue" },
    stash: { keys: [[`${mod}S`]], does: "park or restore a prompt" },
    line: { keys: [[tapToSend ? "Enter" : "⇧Enter"]], does: "insert a new line without sending" },
    mention: { keys: [["@"]], does: "mention an agent or task" },
    prompt: { keys: [["/"]], does: "insert a spell" },
    choose: { keys: [["↑", "↓"]], does: "move in the list" },
    pick: { keys: tapToSend ? [["Tab"]] : [["Enter"], ["Tab"]], does: "pick from it" },
    close: { keys: [["Esc"]], does: "close it" },
    recall: { keys: [["↑"]], does: "last message, in an empty field" },
    leave: { keys: [["Esc"]], does: "leave the field" },
  },
  needs: {
    title: "Needs you",
    later: { keys: [["n"], ["⌥N"]], does: "next item, nothing recorded" },
    answer: { keys: [["Enter"]], does: "submit a freeform answer" },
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
    choose: { keys: [["↑", "↓"]], does: "choose a command or destination" },
    page: { keys: [["PageUp", "PageDown"]], does: "move one page through results" },
    beside: { keys: [["⇧Enter"]], does: "open a destination in split" },
    attachReply: {
      keys: [[`${mod}Enter`]],
      does: "attach the selected agent’s latest reply to the current draft, if available",
    },
    run: { keys: [["Enter"]], does: "open the destination or run the command" },
    search: { keys: [["Tab"]], does: "search every record" },
    open: { keys: [["Enter"]], does: "open the selected search result" },
    back: { keys: [["Esc"]], does: "go back or close the palette" },
  },
  view: {
    title: "Apps and inline views",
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

// Record and filter shortcuts listen during window capture, before the tab bar
// can handle its own keys. The selected Main tab on a phone belongs to Main.
export function sideTabKey(event: KeyboardEvent) {
  const path = event.composedPath();
  return (
    path.some((node) => node instanceof Element && node.matches(".side-tabbar")) &&
    !path.some((node) => node instanceof Element && node.matches('.main-tab [aria-selected="true"]'))
  );
}

export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.closest("input, textarea, select, .xterm, .codebase-editor") !== null || target.isContentEditable);

export function plainFilterKey(event: KeyboardEvent) {
  return (
    event.key === "f" &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !typing(event.target) &&
    !sideTabKey(event)
  );
}

export function openKeySheet() {
  const dialog = document.querySelector<HTMLDialogElement>(".key-sheet");
  dialog?.showModal();
  // Don't cover the reference with the software keyboard when opened by touch.
  if (!matchMedia("(pointer: coarse)").matches) dialog?.querySelector("input")?.focus();
}

const ownerOnly = new Set([
  KEYS.anywhere.stop,
  KEYS.anywhere.search,
  KEYS.palette.search,
  KEYS.palette.open,
  KEYS.record.fork,
  KEYS.record.saw,
  KEYS.record.compare,
  KEYS.agentMenu.done,
]);

const hiddenBindings = new Set(tapToSend ? [KEYS.composer.send, KEYS.composer.advance, KEYS.needs.answer] : []);
function sheetBinding(binding: Binding) {
  if (hiddenBindings.has(binding)) return;
  if (session()?.person.role !== "owner") {
    if (ownerOnly.has(binding)) return;
    if (binding === KEYS.record.find) return { ...binding, does: "find in loaded entries" };
  }
  if (
    !localOwner() &&
    (binding === KEYS.nucleus.latest || binding === KEYS.nucleus.deck || binding === KEYS.nucleus.scroll)
  )
    return;
  return binding;
}

function sheetGroups() {
  return Object.entries(KEYS)
    .filter(([place]) => {
      if (place === "ideas" || place === "direction") return localOwner();
      return place !== "codebase" || session()?.person.role === "owner";
    })
    .map(([place, { title, ...bindings }]) => ({
      place,
      title,
      rows: Object.entries(bindings as Record<string, Binding>).flatMap(([id, raw]) => {
        const binding = sheetBinding(raw);
        return binding ? [{ id, binding }] : [];
      }),
    }));
}

type Group = ReturnType<typeof sheetGroups>[number];

// Use the same keycaps as the reference. These are examples to read, not commands to run.
function workflow(place: string) {
  switch (place) {
    case "anywhere":
      return (
        <>
          Open an agent beside your work: press <Kbd of={KEYS.anywhere.palette} />, type the agent’s name, then press{" "}
          <Kbd of={KEYS.palette.beside} />.
        </>
      );
    case "nucleus":
      return (
        <>
          With the map focused, use the arrow keys to aim at an agent. Press <Kbd of={KEYS.nucleus.chat} /> to chat,{" "}
          <Kbd of={KEYS.nucleus.center} /> to center them or <Kbd of={KEYS.nucleus.split} /> to chat beside the map.
        </>
      );
    case "tasks":
      return (
        <>
          Outside a text field, press <Kbd of={KEYS.anywhere.tasks} /> then <Kbd of={KEYS.tasks.filter} />. Type a name
          or task ID and press <Kbd of={KEYS.tasks.open} /> to open the first match.
        </>
      );
    case "record":
      return (
        <>
          Use <Kbd of={KEYS.record.move} /> to choose an entry, then <Kbd of={KEYS.record.attach} /> to attach it to
          your draft.
        </>
      );
    case "composer":
      return (
        <>
          Press <Kbd of={KEYS.anywhere.write} /> outside a field to start writing. In the composer, type{" "}
          <Kbd of={KEYS.composer.mention} /> and a name, then <Kbd of={KEYS.composer.pick} /> to insert the suggestion.
        </>
      );
    case "codebase":
      return (
        <>
          Press <Kbd of={KEYS.codebase.quickFile} />, type part of a file name, then use{" "}
          <Kbd of={KEYS.codebase.findMove} /> and <Kbd of={KEYS.codebase.findOpen} /> to open a match.
        </>
      );
  }
  return null;
}

function ShortcutGroup({ group, browsing }: { group: Group; browsing: boolean }) {
  const tip = browsing && workflow(group.place);
  return (
    <section className="key-group" data-place={group.place}>
      <h3>
        {group.title} <span className="count">{group.rows.length}</span>
      </h3>
      {tip && <p className="shortcut-example">{tip}</p>}
      <dl>
        {group.rows.map(({ id, binding }) => (
          <Fragment key={id}>
            <dt>
              <Kbd of={binding} />
            </dt>
            <dd>{binding.does}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

function sheetKey(event: ReactKeyEvent<HTMLDialogElement>) {
  // Don't let single keys or the palette shortcut reach the workspace behind the modal.
  event.stopPropagation();
  if (event.nativeEvent.isComposing || event.altKey) return;
  const field = event.currentTarget.querySelector("input")!;
  if ((event.metaKey || event.ctrlKey) && event.key === "f") {
    event.preventDefault();
    field.focus();
    field.select();
  } else if (event.target === field && event.key === "ArrowDown") {
    event.preventDefault();
    event.currentTarget.querySelector<HTMLElement>(".key-scroll")?.focus();
  }
}

export const KeySheet = memo(function KeySheet() {
  useEffect(installAreaFocus, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("");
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

  const groups = sheetGroups();
  const match = shortcutFilter(query);
  const visible = groups
    .filter((group) => !area || group.place === area)
    .map((group) => ({
      ...group,
      rows: group.rows.filter(({ binding }) => match(group.title, binding)),
    }))
    .filter((group) => group.rows.length);
  const total = visible.reduce((n, group) => n + group.rows.length, 0);
  function filter(text: string, place: string) {
    setQuery(text);
    setArea(place);
    scroll.current?.scrollTo(0, 0);
  }
  function clear(place: string) {
    filter("", place);
    search.current?.focus();
  }
  return (
    <dialog
      ref={dialog}
      className="key-sheet"
      aria-labelledby="shortcut-title"
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      onKeyDown={sheetKey}
      onClose={() => filter("", "")}
    >
      <header className="key-sheet-h">
        <h2 id="shortcut-title">Keyboard shortcuts</h2>
        <button type="button" className="btn small" onClick={() => dialog.current?.close()}>
          Close <Kbd of={KEYS.anywhere.close} />
        </button>
      </header>
      <div className="shortcut-tools">
        <div className="shortcut-field">
          <input
            ref={search}
            type="text"
            role="searchbox"
            aria-label="Search shortcuts"
            autoComplete="off"
            spellCheck={false}
            placeholder="Action or key"
            value={query}
            onChange={(event) => filter(event.currentTarget.value, area)}
          />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => clear(area)}>
              ×
            </button>
          )}
        </div>
        <select aria-label="Shortcut area" value={area} onChange={(event) => filter(query, event.currentTarget.value)}>
          <option value="">All areas</option>
          {groups.map((group) => (
            <option key={group.place} value={group.place}>
              {group.title}
            </option>
          ))}
        </select>
        <span className="count" role="status">
          {total} {total === 1 ? "shortcut" : "shortcuts"}
        </span>
      </div>
      <div className="key-scroll" ref={scroll} role="region" aria-label="Shortcuts" tabIndex={0}>
        {total ? (
          <div className="key-groups">
            {visible.map((group) => (
              <ShortcutGroup key={group.place} group={group} browsing={!query.trim()} />
            ))}
          </div>
        ) : (
          <div className="shortcut-empty">
            <h3>No matching shortcuts</h3>
            <p>Try an action like “attach” or a key like “Shift”.</p>
            <button type="button" className="btn" onClick={() => clear("")}>
              Show all shortcuts
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
});

// A modal makes the workspace inert, but its key events still bubble to the window.
// Let local handlers and native dialog behavior run; only the palette's own toggle
// should reach the workspace. Check the original path even if a handler closed it.
document.addEventListener("keydown", (event) => {
  const dialog = event.composedPath().find((node) => node instanceof HTMLDialogElement);
  if (!dialog) return;
  if (dialog.classList.contains("palette") && (event.metaKey || event.ctrlKey) && event.key === "k") return;
  event.stopPropagation();
});

// Escape closes the topmost transient layer and nothing else: of the @ list, popovers, menus, the agent card, sheets,
// dialogs and the drawer, the one opened last; with none open, picked lines, full screen chat, then the side panel. Only an unhandled
// Escape reaches chat navigation. Dialogs and auto popovers close themselves; this only keeps the key from everything
// beneath them, closes manual popovers, and gives focus back to the element that opened a layer.
// The record that shows picked lines puts here how to clear them.
export const pickedLines: { clear: (() => void) | null } = { clear: null };
const open: { layer: HTMLElement; opener: Element | null; generation: number }[] = [];
const shown = (layer: HTMLElement) =>
  layer.isConnected && (layer.matches(":popover-open") || (layer instanceof HTMLDialogElement && layer.open));

const topLayer = () => open.findLast((l) => shown(l.layer))?.layer;

// A sibling can reuse both a popover and its opener. Never return keyboard
// focus across the switch. Stateful dialogs are dismissed by their owners.
addEventListener("paneactivate", () => {
  for (const layer of document.querySelectorAll<HTMLElement>(":popover-open")) {
    if (layer.matches(":popover-open")) layer.hidePopover();
  }
  for (let i = open.length - 1; i >= 0; i--) if (!shown(open[i]!.layer)) open.splice(i, 1);
});

document.addEventListener(
  "beforetoggle",
  (event) => {
    const layer = event.target as HTMLElement;
    const at = open.findIndex((l) => l.layer === layer);
    const was = at >= 0 ? open.splice(at, 1)[0] : null;
    if ((event as ToggleEvent).newState === "open") {
      if (layer instanceof HTMLDialogElement)
        document.querySelector<HTMLElement>(".agent-card:popover-open")?.hidePopover();
      open.push({ layer, opener: was?.opener ?? document.activeElement, generation: paneGeneration() });
    } else if (was && layer.contains(document.activeElement)) {
      const opener = was.opener;
      setTimeout(() => {
        const lost = document.activeElement === document.body || layer.contains(document.activeElement);
        if (lost && was.generation === paneGeneration() && opener instanceof HTMLElement && opener.isConnected)
          opener.focus();
      });
    }
  },
  true,
);

// Removing a focused control can leave the body receiving keys even though a
// modal is still open. In that case there is no dialog in the event path, and
// even the record's window-capture shortcuts would otherwise see those keys.
function lostModalFocus(event: KeyboardEvent) {
  return (
    event.target === document.body &&
    event.key !== "Escape" &&
    open.some(({ layer }) => layer instanceof HTMLDialogElement && shown(layer))
  );
}

addEventListener(
  "keydown",
  (event) => {
    if (lostModalFocus(event)) return event.stopImmediatePropagation();
    if (event.key !== "Escape" || !event.isTrusted || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const stop = () => (event.preventDefault(), event.stopPropagation());
    const layer = topLayer();
    if (layer) return closeLayer(event, layer, target);
    if (target.closest(".view-modal")) return;
    if (dismissCodebaseComposer()) return stop();
    if (typing(target)) return;
    if (!target.closest(".rail-spine[data-labels]")) closeSelectionOrPanel(target, stop);
  },
  true,
);

// Android Back has no trusted Escape event or browser default action. Respect
// cancel handlers (including unsaved-change guards) before WebView history.
export function dismissLayer() {
  const layer = topLayer() ?? document.querySelector<HTMLElement>("dialog[open], :popover-open");
  if (!layer) return dismissCodebaseComposer();
  if (layer instanceof HTMLDialogElement) {
    if (typeof layer.requestClose === "function") layer.requestClose();
    else if (layer.dispatchEvent(new Event("cancel", { cancelable: true }))) layer.close();
  } else layer.hidePopover();
  return true;
}

function closeLayer(event: KeyboardEvent, layer: HTMLElement, target: HTMLElement) {
  if (layer.id === "mention-list" || layer.contains(target)) return;
  event.stopPropagation();
  if (layer.popover === "manual") {
    event.preventDefault();
    layer.hidePopover();
  }
}

function closeSelectionOrPanel(target: HTMLElement, stop: () => void) {
  // The phone switcher keeps both surfaces mounted. Only dismiss what is visible.
  if (pickedLines.clear && !mainCovered()) {
    if (document.querySelector(".ln.picked")?.parentElement!.contains(target)) return;
    stop();
    return pickedLines.clear();
  }
  if (document.querySelector('.chat-fullscreen[aria-expanded="true"]')) return;
  if (!sideCovered() && new URLSearchParams(location.search).has("panel") && !target.closest(".panel")) {
    stop();
    setParam("panel", null);
  }
}
