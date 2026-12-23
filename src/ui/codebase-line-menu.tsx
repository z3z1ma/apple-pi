import type { SelectedLineRange } from "@pierre/diffs";
import type { Editor, Range, TextDocument } from "@pierre/diffs/edit";
import { useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { showRefusal } from "./api.ts";
import { clearMenuPoint, onMenuKeys, showMenu, type MenuPoint } from "./context-menu.ts";
import { copyEvidence, isMenuKey, menuPoint } from "./evidence-menu.tsx";

export { isMenuKey, menuPoint };

type Lines = [from: number, to: number];
type LineHandler = (...lines: Lines) => unknown;
export type LineEvidence = {
  canAttach?: boolean;
  onAttach: LineHandler;
  onAsk?: LineHandler | undefined;
  onDiscuss?: LineHandler | undefined;
  lineReference?: ((...lines: Lines) => string | undefined) | undefined;
};

type Action = { label: string; detail?: string; hint?: string; run: () => void };
type Group = { name: string; actions: Action[] };
type LineInvocation = { label: string; groups: Group[] };

export function lineLabel(lines: Lines) {
  const [from, to] = lines;
  return from === to ? `Line ${from}` : `Lines ${from}–${to}`;
}

export function useCodebaseLineMenu(text: string, revision: string, canAttach: boolean, baseText?: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<LineInvocation | null>(null);
  const pending = useRef<AbortController | null>(null);
  const isOpen = () => ref.current?.matches(":popover-open") ?? false;
  const close = () => {
    pending.current?.abort();
    if (isOpen()) ref.current?.hidePopover();
  };
  // A menu always describes the buffer as it was opened, not a renamed or edited replacement.
  useLayoutEffect(() => {
    close();
    return () => pending.current?.abort();
  }, [text, revision, canAttach, baseText]);
  const open = (source: HTMLElement, point: MenuPoint, label: string, groups: Group[]) => {
    const available = groups.filter(({ actions }) => actions.length);
    if (!available.length) return;
    close();
    flushSync(() => setTarget({ label, groups: available }));
    if (!ref.current) return;
    showMenu(ref.current, source, point, true);
    ref.current.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  };
  const context = (event: MouseEvent<HTMLElement>, groups: Group[], label: string) => {
    if (event.defaultPrevented || !groups.some(({ actions }) => actions.length)) return;
    event.preventDefault();
    event.stopPropagation();
    const source = event.currentTarget;
    const point = { x: event.clientX, y: event.clientY };
    const show = () => open(source, point, label, groups);
    // WebKit can dispatch contextmenu on press, then dismiss the new popover
    // on release. Keep the original selection but wait for that release.
    if (!event.buttons) return show();
    close();
    const controller = new AbortController();
    pending.current = controller;
    const options = { capture: true, signal: controller.signal };
    window.addEventListener("pointerup", show, options);
    const cancel = () => controller.abort();
    window.addEventListener("pointercancel", cancel, options);
    window.addEventListener("pointerdown", cancel, options);
    window.addEventListener("blur", cancel, { signal: controller.signal });
  };
  const menu = (
    <div
      ref={ref}
      className="row-menu evidence-menu codebase-line-menu"
      popover="auto"
      role="menu"
      aria-label={target?.label ?? "Line actions"}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Tab") return close();
        onMenuKeys(event);
        // Shared arrow navigation focuses without scrolling. Keep the active item
        // visible when the menu is taller than the available viewport.
        if (event.defaultPrevented) event.currentTarget.querySelector(":focus")?.scrollIntoView({ block: "nearest" });
      }}
      onToggle={(event) => {
        if (event.newState !== "closed" || isOpen()) return;
        clearMenuPoint(event.currentTarget);
        setTarget(null);
      }}
    >
      {target && (
        <>
          <span className="evidence-menu-label" aria-hidden="true">
            {target.label}
          </span>
          {target.groups.map(({ name, actions }) => (
            <div key={name} role="group" aria-label={name}>
              {actions.map(({ label, detail, hint, run }) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-description={detail}
                  title={detail}
                  onClick={() => (close(), run())}
                >
                  <span>{label}</span>
                  {hint && (
                    <span className="code-line-hint" aria-hidden="true">
                      {hint}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </>
      )}
    </div>
  );
  return { open, context, close, menu };
}

export function selectionLines({ start, end }: Range): Lines {
  // A selection ending at the first character of the next line excludes that line.
  return [start.line + 1, Math.max(start.line + 1, end.line + (end.character > 0 ? 1 : 0))];
}

export function newSideLines(selection: SelectedLineRange | null): Lines | undefined {
  if (!selection || selection.side === "deletions" || selection.endSide === "deletions") return;
  return [Math.min(selection.start, selection.end), Math.max(selection.start, selection.end)];
}

// Task file previews share this menu, but use the task draft rather than the Codebase π composer.
function discussionLabel(evidence: LineEvidence, suffix: string) {
  return evidence.onAsk ? "Discuss in π" : `Discuss ${suffix}`;
}

export function evidenceGroup(lines: Lines | undefined, evidence: LineEvidence, valid: () => boolean): Group {
  const actions: Action[] = [];
  if (!lines || !evidence.canAttach) return { name: "Saved reference", actions };
  const saved = evidence.lineReference?.(...lines);
  const guarded = (run: LineHandler) => () => {
    if (valid()) run(...lines);
  };
  const suffix = lines[0] === lines[1] ? "Line" : "Lines";
  actions.push({
    label: `Attach ${suffix}`,
    hint: "Draft only",
    detail: "Add the exact saved reference to the draft without sending.",
    run: guarded(evidence.onAttach),
  });
  if (evidence.onDiscuss)
    actions.push({
      label: discussionLabel(evidence, suffix),
      hint: "Current draft",
      detail: "Attach the saved reference and focus the current draft. Nothing is sent.",
      run: guarded(evidence.onDiscuss),
    });
  if (evidence.onAsk)
    actions.push({
      label: "Ask separately…",
      hint: "New conversation",
      detail: "Review the saved code, then choose a new agent or a Side-Thread.",
      run: guarded(evidence.onAsk),
    });
  if (saved)
    actions.push({
      label: "Copy Exact Reference",
      hint: saved.match(/@sha256:([a-f0-9]{10})[a-f0-9]{54}#L\d+-L\d+$/)?.[1] ?? "Saved version",
      detail: `Copy the exact saved reference: ${saved}`,
      run: guarded(() => copyEvidence(saved)),
    });
  return { name: "Saved reference", actions };
}

export const getEditorHost = (root: HTMLElement | null) => root?.querySelector<HTMLElement>("diffs-container");
const rowSelector = "[data-line], [data-column-number]";

// Composed paths retain the actual row, rather than the event's retargeted shadow host.
function codeRow(event: Event) {
  return event
    .composedPath()
    .find((node): node is HTMLElement => node instanceof HTMLElement && node.matches(rowSelector));
}

function rowNumber(row: HTMLElement | undefined) {
  const line = Number(row?.dataset.line ?? row?.dataset.columnNumber);
  return Number.isSafeInteger(line) && line > 0 ? line : undefined;
}

function isTouchMenu(event: MouseEvent<HTMLElement>) {
  return event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch";
}

function touchesPickedText(event: MouseEvent<HTMLElement>, row: HTMLElement) {
  if (!row.hasAttribute("data-line")) return false;
  const root = row.getRootNode() as ShadowRoot;
  // Pierre renders its own highlight behind the editable text. The rectangle
  // also covers virtualized and multi-caret selections (the native Range need not).
  return [...root.querySelectorAll("[data-selection-range]")].some((part) => {
    const r = part.getBoundingClientRect();
    return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
  });
}

export function caretMenuPoint(host: HTMLElement, editor: Editor<"file">) {
  const selection = editor.getViewState().selections?.at(-1);
  const head = selection?.direction === -1 ? selection.start : selection?.end;
  const row = head && host.shadowRoot?.querySelector<HTMLElement>(`[data-line="${head.line + 1}"]`);
  return menuPoint(row ?? host);
}

export function isEditorInput(event: Event) {
  const target = event.composedPath()[0];
  return (
    target instanceof HTMLElement &&
    target.getRootNode() instanceof ShadowRoot &&
    !!target.closest('[contenteditable="true"][data-content]')
  );
}

const isExpanded = ({ start, end }: Range) => start.line !== end.line || start.character !== end.character;

function nativeClipboard(editor: Editor<"file">, command: "copy" | "cut") {
  editor.focus({ preventScroll: true });
  // A trusted menu gesture uses Pierre's native clipboard listeners, keeping
  // undo behavior and paired multicaret clipboard data instead of simulating input.
  if (!document.execCommand(command)) showRefusal(`Could not ${command} to the clipboard.`);
}

type Guard = (run: () => void) => () => void;

function editActions(editor: Editor<"file">, guard: Guard, selected: boolean, copyLine?: () => void) {
  const history = (label: string, command: "undo" | "redo") => ({
    label,
    run: guard(() => {
      editor.focus({ preventScroll: true });
      editor[command]();
    }),
  });
  const actions: Action[] = [];
  if (selected) {
    actions.push(
      { label: "Copy Selection", run: guard(() => nativeClipboard(editor, "copy")) },
      { label: "Cut Selection", run: guard(() => nativeClipboard(editor, "cut")) },
    );
  } else if (copyLine) actions.push({ label: "Copy Line", run: guard(copyLine) });
  if (editor.canUndo) actions.push(history("Undo", "undo"));
  if (editor.canRedo) actions.push(history("Redo", "redo"));
  return actions;
}

function navigationActions(
  editor: Editor<"file">,
  doc: TextDocument<"file", undefined>,
  line: number,
  guard: Guard,
  selection?: Range,
) {
  const actions = [
    {
      label: selection ? "Go to Selection Start" : "Go to Line Start",
      run: guard(() => editor.focus({ lineNumber: line, character: selection?.start.character ?? 0 })),
    },
  ];
  if (!selection && doc.getLineLength(line - 1, true) > 0) {
    actions.push({
      label: "Select Line",
      run: guard(() =>
        editor.setSelections([
          {
            start: { line: line - 1, character: 0 },
            end:
              line < doc.lineCount
                ? { line, character: 0 }
                : { line: line - 1, character: doc.getLineLength(line - 1) },
            direction: "forward",
          },
        ]),
      ),
    });
  }
  return actions;
}

function lineTarget(editor: Editor<"file">, pickedLine: number | undefined) {
  const selections = pickedLine === undefined ? (editor.getViewState().selections ?? []) : [];
  const primary = selections.at(-1);
  const line = pickedLine ?? (primary?.start.line ?? 0) + 1;
  const lines = primary ? selectionLines(primary) : ([line, line] satisfies Lines);
  const multiple = selections.length > 1;
  return { line, primary, lines, multiple, selected: selections.some(isExpanded) };
}

export function fileLineActions(
  editor: Editor<"file">,
  pickedLine: number | undefined,
  evidence: LineEvidence,
): LineInvocation | undefined {
  const doc = editor.getEditState()?.document;
  const { line, lines, primary, multiple, selected } = lineTarget(editor, pickedLine);
  if (!doc || line > doc.lineCount) return;
  const version = doc.version;
  const valid = () => editor.getEditState()?.document === doc && doc.version === version;
  const guard: Guard = (run) => () => {
    if (valid()) run();
  };
  const copyLine = doc.getLineLength(line - 1) > 0 ? () => copyEvidence(doc.getLineText(line - 1)) : undefined;
  return {
    label: multiple ? "Multiple selections" : lineLabel(lines),
    groups: [
      { name: "Edit", actions: editActions(editor, guard, selected, copyLine) },
      evidenceGroup(multiple ? undefined : lines, evidence, valid),
      { name: "Navigate", actions: navigationActions(editor, doc, line, guard, selected ? primary : undefined) },
    ],
  };
}

export function fileContextScope(event: MouseEvent<HTMLElement>, host: HTMLElement | null | undefined) {
  if (event.defaultPrevented || isTouchMenu(event)) return;
  const row = codeRow(event.nativeEvent);
  if (!row || !host?.shadowRoot?.contains(row)) return;
  const line = rowNumber(row);
  if (line === undefined) return;
  return { line: touchesPickedText(event, row) ? undefined : line };
}

function containsLine(selection: Lines | undefined, line: number) {
  return selection && line >= selection[0] && line <= selection[1];
}

export function readOnlyContextLines(event: MouseEvent<HTMLElement>, selection: Lines | undefined): Lines | undefined {
  if (event.defaultPrevented || isTouchMenu(event)) return;
  const row = codeRow(event.nativeEvent);
  const line = rowNumber(row);
  if (line === undefined || row?.dataset.lineType === "change-deletion") return;
  if (containsLine(selection, line)) return selection;
  return [line, line];
}

function nativeRange(selection: Selection, shadowRoot: ShadowRoot) {
  // Older WebKit used a different getComposedRanges signature. Fall back to
  // its normal range without allowing a browser API mismatch to eat the click.
  try {
    const snapshot = selection.getComposedRanges?.({ shadowRoots: [shadowRoot] })[0];
    if (snapshot) {
      const range = document.createRange();
      range.setStart(snapshot.startContainer, snapshot.startOffset);
      range.setEnd(snapshot.endContainer, snapshot.endOffset);
      return range;
    }
  } catch {
    /* Fall through to the standard range. */
  }
  return selection.getRangeAt(0);
}

export function hasNativeDiffPick(event: ReactPointerEvent<HTMLElement>) {
  const row = codeRow(event.nativeEvent);
  const root = row?.getRootNode();
  const selection = getSelection();
  if (!row?.hasAttribute("data-line") || !(root instanceof ShadowRoot)) return false;
  if (!selection?.rangeCount || selection.isCollapsed) return false;
  const range = nativeRange(selection, root);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  return [...range.getClientRects()].some(
    (rect) =>
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom,
  );
}
