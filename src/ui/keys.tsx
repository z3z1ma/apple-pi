// Every key the interface answers, by place. The help sheet lists them all; each place prints its own hints from
// the same entries, so a hint and the sheet cannot disagree.
import { Fragment, useEffect, useRef } from "react";

export const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl ";

type Binding = { keys: string[][]; does: string };

export const KEYS = {
  anywhere: {
    title: "Anywhere",
    palette: { keys: [[`${mod}K`]], does: "go to or do anything" },
    search: { keys: [[`${mod}K`, "Tab"]], does: "search every record" },
    write: { keys: [["/"]], does: "write" },
    needs: { keys: [["n"]], does: "open the oldest item that waits for you" },
    switch: { keys: [["⌥↑", "⌥↓"]], does: "switch agent" },
    stop: { keys: [["⌥."]], does: "stop the agent you see" },
    rail: { keys: [[`${mod}B`]], does: "fold or open the rail" },
    resize: { keys: [["←", "→"]], does: "resize, on a focused edge; double-click resets" },
    help: { keys: [["?"]], does: "all keys" },
    close: { keys: [["Esc"]], does: "close a menu or dialog" },
  },
  rail: {
    title: "The rail",
    fold: { keys: [["⌥←", "⌥→"]], does: "fold or open the agents below; ⌥← goes up" },
    filter: { keys: [["f"]], does: "filter agents" },
  },
  floor: {
    title: "The floor",
    pin: { keys: [["p"]], does: "pin or unpin the agent you focus or read; a pinned agent keeps its desk" },
  },
  record: {
    title: "A record",
    move: { keys: [["↑", "↓"], ["j", "k"]], does: "move between entries" },
    fork: { keys: [["f"]], does: "fork from the chosen entry" },
    attach: { keys: [["a"]], does: "attach it to the message" },
    send: { keys: [["s"]], does: "send it to another agent" },
    saw: { keys: [["w"]], does: "what the model saw there" },
    compare: { keys: [["c"]], does: "compare a stack edit" },
    lines: { keys: [["↑", "↓"]], does: "pick output lines, in focused output" },
    extend: { keys: [["⇧↑", "⇧↓"]], does: "extend the picked lines" },
    clear: { keys: [["Esc"]], does: "clear the picked lines" },
  },
  composer: {
    title: "The composer",
    send: { keys: [["Enter"]], does: "send" },
    line: { keys: [["⇧Enter"]], does: "new line" },
    mention: { keys: [["@"]], does: "address an agent, a task, a file or a new agent" },
    recall: { keys: [["↑"]], does: "recall your last message, in an empty field" },
    leave: { keys: [["Esc"]], does: "leave the field" },
  },
  needs: {
    title: "Needs you",
    later: { keys: [["n"], ["⌥N"]], does: "show the next item; nothing is recorded" },
    answer: { keys: [["Enter"]], does: "answer or choose" },
    close: { keys: [["Esc"]], does: "close" },
  },
  score: {
    title: "The score",
    marks: { keys: [["←", "→"]], does: "step through the marks" },
    open: { keys: [["Enter"]], does: "open the mark's entry" },
    clear: { keys: [["Esc"]], does: "leave the mark" },
    zoom: { keys: [[`${mod}wheel`]], does: "zoom, in the Time view" },
    pan: { keys: [["⇧wheel"]], does: "pan, in the Time view" },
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
      <Kbd of={of} /> {of.does}
    </span>
  );
}

export const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.closest("input, textarea, select, .xterm") !== null || target.isContentEditable);

export function KeySheet() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey || typing(event.target) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      dialog.current!.showModal();
    }
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <dialog ref={dialog} className="key-sheet" aria-label="Keys" onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <header className="key-sheet-h">
        <h2>Keys</h2>
        <span className="kbd">Esc</span>
      </header>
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
    </dialog>
  );
}
