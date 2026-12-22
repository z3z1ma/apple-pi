import { useLineQuestions } from "./codebase-questions.tsx";
import { useSharedPointer } from "./presence-cursor.ts";
import { useViewRoot } from "./view-root.ts";
import { parseDiffFromFile, type FileContents, type SelectedLineRange, type ThemeTypes } from "@pierre/diffs";
import {
  Editor,
  EditStateManager,
  type EditorChange,
  type EditorFactory,
  type EditorOptions,
  type TextDocument,
} from "@pierre/diffs/edit";
import { EditProvider, File, FileDiff, Virtualizer } from "@pierre/diffs/react";
import {
  Component,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  caretMenuPoint,
  fileContextScope,
  evidenceGroup,
  fileLineActions,
  getEditorHost,
  hasNativeDiffPick,
  isEditorInput,
  isMenuKey,
  lineLabel,
  menuPoint,
  newSideLines,
  readOnlyContextLines,
  selectionLines,
  useCodebaseLineMenu,
  type LineEvidence,
} from "./codebase-line-menu.tsx";
import { copyEvidence } from "./evidence-menu.tsx";
import "./codebase-editor.css";

export type EditorLocation = { line: number; column: number };

export interface CodebaseEditorProps extends LineEvidence {
  identity?: string | undefined;
  path: string;
  text: string;
  baseText: string;
  revision: string;
  onChange: (text: string) => void;
  onSave: () => void;
  focusRequest?: number | undefined;
  focusLocation?: EditorLocation | undefined;
  onFocusRequestHandled?: ((request: number) => void) | undefined;
  mode: "edit" | "diff" | "view";
}

const baseOptions = {
  disableFileHeader: true,
  overflow: "scroll",
  preferredHighlighter: "shiki-js",
  theme: { light: "github-light-default", dark: "github-dark-default" },
  // Selection actions are created inside a shadow root, so light-DOM selectors cannot reach them.
  unsafeCSS: `
    [data-file] [data-code] { min-height: var(--codebase-viewport, auto); align-content: start; }
    [data-peer-cursor] { box-shadow: inset 3px 0 var(--ink); }
    [data-peer-cursor]::after {
      content: " ◀ " attr(data-peer-cursor);
      position: absolute;
      pointer-events: none;
      background: var(--ink);
      color: var(--bg);
      margin-left: 1ch;
      padding: 0 4px;
      max-width: 24ch;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    [data-diff-span], [data-separator-content] { border-radius: 0; }
    [data-gutter] { font-size: var(--mono-s); box-shadow: inset -1px 0 var(--line); }
    [data-gutter] [data-editor-active-line] { color: var(--fg); font-weight: 600; }
    /* Pierre's unlayered widget CSS outranks this injected layer. */
    [data-selection-action-popover] {
      display: var(--codebase-selection-action-display, flex) !important;
      padding: 0 !important;
      --diffs-widget-shadow: var(--shadow) !important;
      --diffs-widget-border: var(--line) !important;
      --diffs-widget-bg: var(--bg-float) !important;
      border-radius: 6px !important;
    }
    .codebase-selection-action {
      display: inline-flex;
      align-items: center;
      gap: var(--s1);
      min-height: var(--s6);
      font: 500 var(--sans-s)/1 var(--f-sans);
      color: var(--fg-2);
      background: transparent;
      border: 0;
      border-radius: inherit;
      padding: 0 var(--s2);
      cursor: pointer;
    }
    .codebase-selection-action:focus-visible {
      outline: 2px solid var(--ink);
      outline-offset: -2px;
    }
    .codebase-selection-action:hover,
    .codebase-selection-action:focus-visible {
      color: var(--fg);
      background: var(--bg-3);
    }
  `,
} as const;

// The unvirtualized surface is simpler for small files; a file near the API's
// byte limit can contain tens of thousands of lines, so window those rows.
const VIRTUALIZE_AT = 2_000;

function Viewport({ virtualized, children }: { virtualized: boolean; children: ReactNode }) {
  return virtualized ? <Virtualizer className="codebase-editor-scroll">{children}</Virtualizer> : children;
}

function themeType(): ThemeTypes {
  const theme = document.documentElement.dataset.theme;
  return theme === "light" || theme === "dark" ? theme : "system";
}

function useThemeType() {
  const [theme, setTheme] = useState(themeType);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(themeType()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

// Pierre preserves a file's *uniform* line ending and any BOM. For mixed files it
// normalizes to the first ending on attach. Keep the original terminators for
// untouched lines, choose that first ending for inserted ones, and retain the
// terminator snapshots alongside Pierre's versioned undo/redo history.
const lineEndings = (text: string) => text.match(/\r\n|\r|\n/g) ?? [];

class MixedEndings {
  private readonly snapshots = new Map<number, string[]>();
  private endings: string[];
  private readonly preferred: string;
  private version = 0;
  private redoEntry: object | undefined;

  constructor(text: string) {
    this.endings = lineEndings(text);
    this.preferred = this.endings[0] ?? "\n";
    this.snapshots.set(0, this.endings);
  }

  restore(text: string) {
    let at = 0;
    return text.replace(/\r\n|\r|\n/g, () => this.endings[at++] ?? this.preferred);
  }

  update(doc: TextDocument<"file", undefined>, changes: EditorChange[]) {
    const { version, history } = doc;
    const replay =
      version < this.version || (this.redoEntry !== undefined && history.undoStack.at(-1) === this.redoEntry);
    const snapshot = replay ? this.snapshots.get(version) : undefined;
    this.endings = snapshot ?? this.apply(changes);
    this.snapshots.set(version, this.endings);
    this.version = version;
    this.redoEntry = history.redoStack.at(-1);
    this.prune(doc);
    return this.restore(doc.getText());
  }

  // Coalescing and branching can discard intermediate version numbers as well
  // as the oldest history. Keep only versions Pierre can actually replay.
  private prune(doc: TextDocument<"file", undefined>) {
    const versions = new Set([doc.version]);
    for (const entry of [...doc.history.undoStack, ...doc.history.redoStack]) {
      versions.add(entry.versionBefore);
      versions.add(entry.versionAfter);
    }
    for (const key of this.snapshots.keys()) if (!versions.has(key)) this.snapshots.delete(key);
  }

  private apply(changes: EditorChange[]) {
    let next = this.endings;
    // Ranges refer to the previous document; walk backwards so their line numbers stay valid.
    for (const { range, text } of changes.slice().reverse()) {
      const count = lineEndings(text).length;
      const remove = range.end.line - range.start.line;
      if (count === 0 && remove === 0) continue;
      const insert: string[] = Array.from({ length: count }, () => this.preferred);
      next = [...next.slice(0, range.start.line), ...insert, ...next.slice(range.start.line + remove)];
    }
    return next;
  }
}

const mixedDocuments = new WeakMap<TextDocument<"file", undefined>, MixedEndings | null>();

function exactText(doc: TextDocument<"file", undefined>) {
  return mixedDocuments.get(doc)?.restore(doc.getText()) ?? doc.getText();
}

function mixedEndings(doc: TextDocument<"file", undefined>, input: string) {
  if (!mixedDocuments.has(doc)) {
    const mixed = new Set(lineEndings(input)).size > 1 ? new MixedEndings(input) : null;
    mixedDocuments.set(doc, mixed);
  }
  return mixedDocuments.get(doc);
}

// Retain Pierre's document, selection and history by path. A truly new external
// draft must not resume an older retained editor, even when the path is unchanged.
function createFileEditor(
  file: FileContents,
  openSelection: (source: HTMLElement) => void,
): EditorFactory<undefined, undefined> {
  return (type, options, key) => {
    const retained = key === undefined ? undefined : EditStateManager.get<"file", undefined>("file", key);
    if (retained && exactText(retained.document) !== file.contents && key !== undefined)
      EditStateManager.clear("file", key);
    const editorOptions: EditorOptions<"file", undefined, undefined> = {
      enabledSelectionAction: true,
      renderSelectionAction() {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "codebase-selection-action";
        button.setAttribute("aria-haspopup", "menu");
        button.setAttribute("aria-label", "Selected line actions");
        button.title = "Selected line actions (Shift+F10)";
        button.textContent = "Lines ⋯";
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => openSelection(button));
        return button;
      },
    };
    return new Editor(type, { ...options, ...editorOptions } as EditorOptions<typeof type, undefined, undefined>, key);
  };
}

type FocusBoundaryProps = {
  generation: number;
  request: number | undefined;
  location: EditorLocation | undefined;
  onHandled: CodebaseEditorProps["onFocusRequestHandled"];
  root: RefObject<HTMLDivElement | null>;
  editor: RefObject<Editor<"file"> | null>;
  children: ReactNode;
};
type FileView = ReturnType<Editor<"file">["getViewState"]>;

function visible(element: HTMLElement) {
  return (
    element.isConnected &&
    element.getClientRects().length > 0 &&
    !element.closest('[inert], [hidden], [aria-hidden="true"]') &&
    (element.checkVisibility?.({ visibilityProperty: true }) ?? getComputedStyle(element).visibility === "visible")
  );
}

function restoreCaret(editor: Editor<"file">, view: FileView) {
  const selection = view.selections?.at(-1);
  const doc = editor.getEditState()?.document;
  if (!selection || !doc) return;
  const caret = doc.normalizePosition(selection.direction < 0 ? selection.start : selection.end);
  editor.setViewState({ ...view, selections: [{ start: caret, end: caret, direction: 0 }] });
}

// React's snapshot lifecycle runs before host DOM deletion (Pierre's completion
// callback runs after it has already removed contentEditable). Only same-pane
// replacements can create a restoration ticket.
class EditorFocusBoundary extends Component<FocusBoundaryProps, Record<string, never>, FileView | null> {
  private restore: FileView | null = null;
  private guard: AbortController | null = null;
  private handled = 0;

  private host() {
    return getEditorHost(this.props.root.current);
  }

  override getSnapshotBeforeUpdate(previous: FocusBoundaryProps) {
    if (previous.generation === this.props.generation) return null;
    const host = this.host();
    const active = host?.shadowRoot?.activeElement;
    if (document.activeElement !== host || !(active instanceof HTMLElement) || !active.isContentEditable) return null;
    return this.props.editor.current?.getViewState() ?? null;
  }

  override componentDidUpdate(previous: FocusBoundaryProps, _state: Record<string, never>, snapshot: FileView | null) {
    if (previous.generation !== this.props.generation) this.awaitReplacement(snapshot);
    this.focusIfNeeded();
  }

  override componentDidMount() {
    this.focusIfNeeded();
  }

  override componentWillUnmount() {
    this.cancelRestore();
  }

  private awaitReplacement(view: FileView | null) {
    this.cancelRestore();
    if (!view) return;
    this.restore = view;
    this.guard = new AbortController();
    const options = { capture: true, signal: this.guard.signal };
    // Any subsequent focus or pointer action takes precedence over restoration.
    document.addEventListener("focusin", this.cancelRestore, options);
    document.addEventListener("pointerdown", this.cancelRestore, options);
    window.addEventListener("blur", this.cancelRestore, options);
  }

  private cancelRestore = () => {
    this.restore = null;
    this.guard?.abort();
    this.guard = null;
  };

  private consume(request: number) {
    this.handled = request;
    this.props.onHandled?.(request);
  }

  focusIfNeeded() {
    const { request } = this.props;
    if (request && request !== this.handled) this.requestFocus(request);
    else if (this.restore) this.restoreFocus(this.restore);
  }

  private requestFocus(request: number) {
    const { root, editor } = this.props;
    if (!root.current) return;
    if (!visible(root.current)) {
      this.cancelRestore();
      this.consume(request);
      return;
    }
    const content = this.content();
    if (!editor.current || !content) return;
    this.cancelRestore();
    this.consume(request);
    if (!this.canFocus(content)) return;
    const location = this.props.location;
    if (location) editor.current.focus({ lineNumber: location.line, character: location.column - 1 });
    else content.focus({ preventScroll: true });
  }

  private restoreFocus(view: FileView) {
    const { editor, root } = this.props;
    if (!root.current || !visible(root.current)) {
      this.cancelRestore();
      return;
    }
    const content = this.content();
    if (!editor.current || !content) return;
    this.cancelRestore();
    if (document.activeElement !== document.body || !this.canFocus(content)) return;
    restoreCaret(editor.current, view);
    content.focus({ preventScroll: true });
  }

  private content() {
    return this.host()?.shadowRoot?.querySelector<HTMLElement>('[contenteditable="true"]');
  }

  private canFocus(content: HTMLElement) {
    const host = this.host();
    return host != null && visible(host) && visible(content) && document.hasFocus();
  }

  override render() {
    return this.props.children;
  }
}

function editHotkeys(
  event: KeyboardEvent<HTMLElement>,
  editor: Editor<"file"> | null,
  evidence: LineEvidence,
  save: () => void,
) {
  if (!(event.metaKey || event.ctrlKey)) return;
  if (event.key.toLowerCase() === "s") {
    event.preventDefault();
    save();
    return;
  }
  if (!event.shiftKey || event.key !== "Enter" || !evidence.canAttach) return;
  const selections = editor?.getViewState().selections;
  if (selections?.length !== 1) return;
  event.preventDefault();
  evidence.onAttach(...selectionLines(selections[0]!));
}

function FilePane({
  identity,
  path,
  text,
  onChange,
  onAttach,
  onAsk,
  onDiscuss,
  lineReference,
  onSave,
  revision,
  canAttach = true,
  focusRequest,
  focusLocation,
  onFocusRequestHandled,
}: CodebaseEditorProps) {
  const theme = useThemeType();
  // Change the supplied File only for an external replacement. Echoing its own
  // onEditChange into `file` makes Pierre replace the active document.
  const [source, setSource] = useState(() => ({ observed: text, latest: text, input: text, generation: 0 }));
  if (text !== source.observed) {
    setSource(
      text === source.latest
        ? { ...source, observed: text }
        : { observed: text, latest: text, input: text, generation: source.generation + 1 },
    );
  }
  const editor = useRef<Editor<"file"> | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const questions = useLineQuestions(path, revision, canAttach);
  useSharedPointer(root, canAttach ? identity : undefined, path, revision);
  const focus = useRef<EditorFocusBoundary | null>(null);
  const project = useViewRoot();
  const file = useMemo(() => ({ name: path, contents: source.input }), [path, source.input]);
  const virtualized = useMemo(() => lineEndings(source.input).length > VIRTUALIZE_AT, [source.input]);
  const actions = { onAttach, onAsk, onDiscuss, lineReference, canAttach };
  const lineMenu = useCodebaseLineMenu(text, revision, canAttach);
  const openSelection = (source: HTMLElement) => {
    const instance = editor.current;
    if (!instance) return;
    const scope = fileLineActions(instance, undefined, actions);
    if (scope) lineMenu.open(source, menuPoint(source), scope.label, scope.groups);
  };
  const selectionAction = useRef(openSelection);
  useLayoutEffect(() => {
    selectionAction.current = openSelection;
  });
  const createEditor = createFileEditor(file, (source) => selectionAction.current(source));

  return (
    <div
      className="codebase-editor"
      ref={root}
      data-can-attach={canAttach}
      data-virtualized={virtualized || undefined}
      onScrollCapture={lineMenu.close}
      onContextMenu={(event) => {
        const target = fileContextScope(event, getEditorHost(root.current));
        const instance = editor.current;
        if (!target || !instance) return;
        const scope = fileLineActions(instance, target.line, actions);
        if (scope) lineMenu.context(event, scope.groups, scope.label);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.defaultPrevented) return;
        const instance = editor.current;
        if (instance && isMenuKey(event) && isEditorInput(event.nativeEvent)) {
          const host = getEditorHost(root.current);
          const scope = fileLineActions(instance, undefined, actions);
          if (host && scope) {
            event.preventDefault();
            lineMenu.open(host, caretMenuPoint(host, instance), scope.label, scope.groups);
          }
          return;
        }
        editHotkeys(event, instance, actions, onSave);
      }}
    >
      <EditorFocusBoundary
        ref={focus}
        root={root}
        editor={editor}
        generation={source.generation}
        request={focusRequest}
        location={focusLocation}
        onHandled={onFocusRequestHandled}
      >
        <Viewport virtualized={virtualized}>
          <EditProvider createEditor={createEditor}>
            <File
              key={source.generation}
              file={file}
              {...questions}
              edit
              editStateKey={JSON.stringify([project, path])}
              options={{ ...baseOptions, themeType: theme }}
              editorOptions={{
                ownsVerticalViewport: virtualized,
                onAttach(instance) {
                  editor.current = instance;
                  const doc = instance.getEditState()?.document;
                  if (doc) mixedEndings(doc, file.contents);
                  focus.current?.focusIfNeeded();
                },
              }}
              onEditChange={(event) => {
                const doc = event.editor.getEditState()?.document;
                const mixed = doc && mixedEndings(doc, file.contents);
                const next = doc && mixed ? mixed.update(doc, event.changes) : event.file.contents;
                setSource((previous) => ({ ...previous, latest: next }));
                onChange(next);
              }}
              onEditComplete={() => {
                editor.current = null;
                return "accept";
              }}
            />
          </EditProvider>
        </Viewport>
      </EditorFocusBoundary>
      {lineMenu.menu}
    </div>
  );
}

function ReadOnlyPane({
  mode,
  path,
  text,
  baseText,
  revision,
  onAttach,
  onAsk,
  onDiscuss,
  lineReference,
  onSave,
  canAttach = true,
}: CodebaseEditorProps) {
  const theme = useThemeType();
  const source = useMemo(() => {
    const file = { name: path, contents: text };
    const diff = mode === "diff" ? parseDiffFromFile({ name: path, contents: baseText }, file) : null;
    const rows = diff ? diff.additionLines.length + diff.deletionLines.length : lineEndings(text).length;
    return { file, diff, virtualized: rows > VIRTUALIZE_AT };
  }, [path, text, baseText, mode]);
  const { file, diff, virtualized } = source;
  const [picked, setPicked] = useState<{ source: typeof source; range: SelectedLineRange | null } | null>(null);
  const selection = picked?.source === source ? picked.range : null;
  const options = {
    ...baseOptions,
    themeType: theme,
    enableLineSelection: true,
    onLineSelected: (range: SelectedLineRange | null) => setPicked({ source, range }),
  };
  const title = diff ? "New file" : path;
  const chosen = newSideLines(selection);
  const nativeDiffPick = useRef(false);
  const lineMenu = useCodebaseLineMenu(text, revision, canAttach, baseText);
  const diffScope = (lines: [number, number]) => {
    const contents = text.split(/\r\n|\r|\n/);
    const [from, to] = lines;
    const code = contents.slice(from - 1, to).join("\n");
    return [
      {
        name: "Copy",
        actions: code ? [{ label: from === to ? "Copy Line" : "Copy Lines", run: () => copyEvidence(code) }] : [],
      },
      evidenceGroup(lines, { onAttach, onAsk, onDiscuss, lineReference, canAttach }, () => true),
    ];
  };
  function content() {
    if (diff && baseText === text) return <p className="codebase-editor-empty">No changes.</p>;
    if (!diff && !text) return <p className="codebase-editor-empty">Empty file.</p>;
    return (
      <Viewport virtualized={virtualized}>
        {diff ? (
          <FileDiff fileDiff={diff} selectedLines={selection} options={{ ...options, diffStyle: "unified" }} />
        ) : (
          <File file={file} selectedLines={selection} options={options} />
        )}
      </Viewport>
    );
  }
  return (
    <div
      className="codebase-editor codebase-editor-diff"
      data-virtualized={virtualized || undefined}
      onScrollCapture={lineMenu.close}
      onPointerDownCapture={(event) => {
        // WebKit may highlight a word or a line number before dispatching
        // contextmenu. Only honor a text selection that preceded the click.
        nativeDiffPick.current = (event.button === 2 || event.ctrlKey) && hasNativeDiffPick(event);
      }}
      onContextMenu={(event) => {
        const preserveNative = nativeDiffPick.current;
        nativeDiffPick.current = false;
        if (preserveNative) return;
        const lines = readOnlyContextLines(event, chosen);
        if (lines) lineMenu.context(event, diffScope(lines), `${title} · ${lineLabel(lines)}`);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (!(event.metaKey || event.ctrlKey)) return;
        if (event.key.toLowerCase() === "s") {
          event.preventDefault();
          onSave();
        }
      }}
    >
      {(diff || chosen) && (
        <div className="codebase-editor-tools">
          <span className="label">{diff ? "Diff" : "Selected lines"}</span>
          {chosen && (
            <button
              type="button"
              className="btn small"
              aria-haspopup="menu"
              onClick={(event) =>
                lineMenu.open(
                  event.currentTarget,
                  menuPoint(event.currentTarget),
                  `${title} · ${lineLabel(chosen)}`,
                  diffScope(chosen),
                )
              }
              onKeyDown={(event) => {
                if (isMenuKey(event)) {
                  event.preventDefault();
                  lineMenu.open(
                    event.currentTarget,
                    menuPoint(event.currentTarget),
                    `${title} · ${lineLabel(chosen)}`,
                    diffScope(chosen),
                  );
                }
              }}
            >
              {lineLabel(chosen)} ⋯
            </button>
          )}
        </div>
      )}
      {content()}
      {lineMenu.menu}
    </div>
  );
}

export function CodebaseEditor(props: CodebaseEditorProps) {
  return props.mode !== "edit" ? (
    <ReadOnlyPane key={props.path} {...props} />
  ) : (
    <FilePane key={props.path} {...props} />
  );
}
