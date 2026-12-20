import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { diff } from "@codemirror/merge";
import { searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, StateEffect, Transaction } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  layer,
  lineNumbers,
  RectangleMarker,
  type LayerMarker,
  type ViewUpdate,
} from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { useLayoutEffect, useRef } from "react";
import "./code-room-editor.css";

type Selection = { anchor: number; head: number };
type Peer = Selection & { key: string; name: string; color: string };
type Props = {
  text: string;
  path: string;
  peers: Peer[];
  follow: string | null;
  onInput: (text: string, anchor: number, head: number) => void;
  onSelection: (anchor: number, head: number) => void;
  onSave: () => void;
  onComposition: (active: boolean) => void;
  onUnfollow: () => void;
  readOnly: boolean;
  selection: Selection;
};

// Keep presence out of the editable DOM (including clipboard text, IME and
// browser selection). CodeMirror measures these rectangles in its read phase.
class PeerMarker implements LayerMarker {
  box: RectangleMarker;
  peer: Peer;
  flip: boolean;
  constructor(view: EditorView, box: RectangleMarker, peer: Peer) {
    this.box = box;
    this.peer = peer;
    this.flip = box.left - view.scrollDOM.scrollLeft > view.scrollDOM.clientWidth / 2;
  }
  eq(other: PeerMarker) {
    return (
      this.box.eq(other.box) &&
      this.flip === other.flip &&
      this.peer.name === other.peer.name &&
      this.peer.color === other.peer.color
    );
  }
  draw() {
    const el = this.box.draw();
    el.style.backgroundColor = this.peer.color;
    if (this.box.width === null) {
      const flag = document.createElement("b");
      flag.textContent = this.peer.name;
      if (this.flip) flag.style.right = "0";
      el.append(flag);
    }
    return el;
  }
}

function samePeers(before: Peer[], after: Peer[]) {
  return (
    before.length === after.length &&
    before.every((p, i) => {
      const n = after[i]!;
      return p.key === n.key && p.anchor === n.anchor && p.head === n.head && p.name === n.name && p.color === n.color;
    })
  );
}

function markers(view: EditorView, peers: Peer[]) {
  const result: PeerMarker[] = [];
  for (const peer of peers) {
    const { anchor, head } = peer;
    if (Math.max(anchor, head) > view.state.doc.length) continue;
    if (anchor !== head) {
      const range = EditorSelection.range(anchor, head);
      for (const box of RectangleMarker.forRange(view, "room-peer-range", range))
        result.push(new PeerMarker(view, box, peer));
    }
    const cursor = EditorSelection.cursor(head);
    for (const box of RectangleMarker.forRange(view, "room-peer-caret", cursor))
      result.push(new PeerMarker(view, box, peer));
  }
  return result;
}

const access = new Compartment();
function permissions(readOnly: boolean) {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({ "aria-readonly": String(readOnly), tabindex: "0" }),
  ];
}

function editor(parent: HTMLElement, initial: Props) {
  let props = initial;
  let text = props.text;
  let destroyed = false;
  function unfollow() {
    if (props.follow) props.onUnfollow();
  }
  function changed(update: ViewUpdate) {
    if (update.transactions.some((tr) => tr.annotation(Transaction.remote))) return;
    if (!update.docChanged && !update.selectionSet) return;
    unfollow();
    const { anchor, head } = update.state.selection.main;
    if (update.docChanged) {
      text = update.state.doc.toString();
      props.onInput(text, anchor, head);
    } else props.onSelection(anchor, head);
  }
  const view = new EditorView({
    parent,
    doc: text,
    selection: initial.selection,
    extensions: [
      EditorView.contentAttributes.of({ "aria-label": `Live editor: ${props.path}` }),
      access.of(permissions(props.readOnly)),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      syntaxHighlighting(classHighlighter),
      bracketMatching(),
      indentOnInput(),
      closeBrackets(),
      history(),
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            if (!props.readOnly) props.onSave();
            return true;
          },
        },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        indentWithTab,
      ]),
      layer({
        above: true,
        markers: (view) => markers(view, props.peers),
        update: (u) => u.transactions.some((tr) => tr.annotation(Transaction.remote)),
      }),
      EditorView.updateListener.of(changed),
      EditorView.domEventObservers({
        compositionstart: () => props.onComposition(true),
        compositionend: () => props.onComposition(false),
      }),
    ],
  });
  // Only load the parser for this file. The editor remains usable as plain text
  // if the language isn't recognized or its chunk can't be fetched.
  const language = LanguageDescription.matchFilename(languages, props.path.split("/").at(-1)!);
  language?.load().then(
    (support) => {
      if (!destroyed) view.dispatch({ effects: StateEffect.appendConfig.of(support) });
    },
    () => {},
  );
  let lastFollow: Peer | undefined;
  function sync(next: Props) {
    const previous = props;
    props = next;
    const effects: StateEffect<unknown>[] = [];
    if (view.state.readOnly !== props.readOnly) effects.push(access.reconfigure(permissions(props.readOnly)));
    const before = text;
    text = props.text;
    // Local echoes must not reset selection or IME. Map undo/redo over remote
    // splices rather than treating every snapshot as a whole-file replacement.
    if (before !== text || effects.length || !samePeers(previous.peers, props.peers))
      view.dispatch({
        effects,
        annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
        ...(before === text
          ? {}
          : {
              selection: props.selection,
              changes: diff(before, text, { scanLimit: 1000 }).map(({ fromA, toA, fromB, toB }) => ({
                from: fromA,
                to: toA,
                insert: text.slice(fromB, toB),
              })),
            }),
      });
    // Scroll separately: CodeMirror clips the effect to the pre-update document.
    const target = props.peers.find((peer) => peer.key === props.follow);
    if (target && (target.key !== lastFollow?.key || target.head !== lastFollow.head)) {
      view.dispatch({ effects: EditorView.scrollIntoView(target.head, { y: "center" }) });
    }
    lastFollow = target;
  }
  view.scrollDOM.addEventListener("wheel", unfollow, { passive: true });
  view.scrollDOM.addEventListener("pointerdown", unfollow);
  return {
    sync,
    destroy() {
      destroyed = true;
      view.scrollDOM.removeEventListener("wheel", unfollow);
      view.scrollDOM.removeEventListener("pointerdown", unfollow);
      view.destroy();
    },
  };
}

export function CodeRoomEditor(props: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof editor> | null>(null);
  useLayoutEffect(() => {
    instance.current = editor(parent.current!, props);
    return () => instance.current?.destroy();
  }, [props.path]);
  useLayoutEffect(() => {
    instance.current?.sync(props);
  });
  return <div className="code-room-editor" ref={parent} />;
}
