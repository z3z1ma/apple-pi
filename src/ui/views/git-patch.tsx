import { useBoundProp } from "@json-render/react";
import { useMemo, useState, useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import type { z } from "zod";
import type { PatchSelection } from "../../core/page-api.d.ts";
import type { gitPatch as schemas } from "../../apps/components/git-patch.ts";
import { GitDiffTitle, GitFiles, useFileNavigation, usePatchPosition } from "../git-files.tsx";
import { SplitPanes } from "../split-panes.tsx";
import "./git-patch.css";
import { taskFile } from "../api.ts";
import { fileName } from "./file-facts.ts";
import { useCarried } from "./common.tsx";
import { useLive, useView, within } from "./host.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";
import { isMenuKey, menuPoint, pointerPoint, useEvidenceMenu, type EvidenceAction } from "../evidence-menu.tsx";
import type { TreeMenu } from "../tree-list.tsx";
import {
  parsePatch,
  patchModel,
  Surface,
  useViewed,
  type FilePatch,
  type Model,
  type PatchExcerpt,
} from "./review-diff.tsx";

type Props = z.infer<typeof schemas.GitPatch.props>;
type Files = NonNullable<Props["files"]>;

function changeKind({ status, previousPath }: Files[number]): FilePatch["status"] {
  switch (status.toLowerCase()) {
    case "added":
      return "added";
    case "deleted":
    case "removed":
      return "deleted";
    case "renamed":
      if (previousPath) return "renamed";
  }
  return "modified";
}

// Parse a raw hunk stream without interpolating an untrusted filename into patch syntax.
function inlineFile(item: Files[number]): FilePatch {
  const { path, previousPath, additions, deletions, patch } = item;
  const parsed = parsePatch(patch ?? "", path);
  const file = parsed[0]!;
  const unavailable = parsed.length !== 1 || !file.hunks.length || file.path !== path;
  const partial = file.incomplete || file.added !== additions || file.removed !== deletions;
  return {
    path,
    from: previousPath ?? null,
    status: changeKind(item),
    binary: false,
    incomplete: Boolean(partial && !unavailable),
    facts: [],
    added: additions,
    removed: deletions,
    hunks: unavailable ? [] : file.hunks,
    unavailable,
  };
}

// Supplied hunks have neither an exact host revision nor a local worktree.
function inlineModel(item: Files[number], revision: string): Model {
  return {
    source: "",
    revision,
    title: item.path,
    hint: "Supplied hunks · no local file references",
    files: [inlineFile(item)],
    sides: false,
    prose: false,
    viewed: null,
    place: () => null,
    find: () => [],
  };
}

function usePatch(path: string | undefined) {
  const { dir } = useView();
  const abs = path ? within(dir, path) : "";
  const patch = useLive(path ? () => taskFile(abs) : null, abs);

  return useMemo(() => {
    if (!patch) return;
    if (!patch.ok) return { error: patch.text };
    const model = patchModel(abs, patch);
    if (!model.files.length && patch.text.trim()) return { error: "No unified patch found." };
    // Never fill gaps in a PR with unrelated files from this checkout.
    model.sides = false;
    for (const f of model.files) if (f.incomplete) f.facts.push("Partial patch");
    return model;
  }, [abs, patch]);
}

function useFile(view: ViewProps<Props>) {
  const { props, bindings } = view;
  const [bound, setBound] = useBoundProp(props.file, bindings?.file);
  const [local, setLocal] = useState(props.file);
  const press = useCarried(view, "press");
  const setFile = (file: string | null) => {
    if (bindings?.file) setBound(file);
    else setLocal(file);
    void press?.({ file });
  };
  useEffect(() => setLocal(props.file), [props.path, props.file, props.line, props.side]);
  return [(bindings?.file ? bound : local) ?? null, setFile] as const;
}

function filePicker(files: FilePatch[], file: string | null, setFile: (path: string | null) => void) {
  return (
    files.length > 0 && (
      <select
        aria-label="Changed files"
        title={file ?? "All files"}
        className="rv-file-picker"
        value={file ?? ""}
        onChange={(e) => setFile(e.target.value || null)}
      >
        <option value="">All files ({files.length})</option>
        {files.map((f) => (
          <option key={f.path} value={f.path}>
            {f.path} · {f.unavailable ? "unavailable" : `+${f.added} −${f.removed}`}
          </option>
        ))}
      </select>
    )
  );
}

type Supplied = {
  props: Props & { files: Files };
  scope?: string | undefined;
  select?: ((range: PatchSelection) => void) | undefined;
  attach?: ((part: { name: string; text: string }) => void) | undefined;
};

// These are snapshots of app-supplied evidence, never references into the host checkout.
function patchPart(item: Files[number], selection?: PatchExcerpt) {
  const { path, previousPath, status, additions, deletions, patch } = item;
  const header = [`Path: ${JSON.stringify(path)}`];
  if (previousPath) header.push(`Previous path: ${JSON.stringify(previousPath)}`);
  const base = fileName(path);
  if (!selection) {
    header.push(`Change: ${status} (+${additions} −${deletions})`);
    const content = patch ? `Supplied patch:\n${patch}` : "No patch supplied.";
    return { name: base, text: `${header.join("\n")}\n\n${content}` };
  }
  const { side, start, end, text, highlighted } = selection;
  const lines = start === end ? String(start) : `${start}-${end}`;
  header.push(`Side: ${side}`, `${start === end ? "Line" : "Lines"}: ${lines}`);
  return {
    name: `${base}-${side}-${lines}${highlighted ? "-selection" : ""}`,
    text: `${header.join("\n")}\n\n${highlighted ? "Selected text" : "Code"}:\n${text}`,
  };
}

// A host panel scopes marks to both the calling app and the exact hunks and paths.
// Inline copies keep their own marks in memory, including in opaque-origin sandboxes.
function useViewKey(scope: string | undefined, revision: string) {
  const [entry, setEntry] = useState<{ scope: string; revision: string; key: string }>();
  useEffect(() => {
    if (!scope || !crypto.subtle) return;
    let live = true;
    const input = new TextEncoder().encode(JSON.stringify([scope, revision]));
    void crypto.subtle.digest("SHA-256", input).then((bytes) => {
      if (live)
        setEntry({
          scope,
          revision,
          key: `apple-pi-supplied:${Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("")}`,
        });
    });
    return () => {
      live = false;
    };
  }, [scope, revision]);
  return entry && entry.scope === scope && entry.revision === revision ? entry.key : null;
}

const markers = { added: "A", deleted: "D", modified: "M", renamed: "R", compared: "M" };

export function SuppliedPatch(supplied: Supplied) {
  const [file, setFile] = useState(supplied.props.file ?? null);
  return <PatchBrowser {...supplied} file={file} setFile={setFile} />;
}

function ignoreShortcut(event: KeyboardEvent<HTMLElement>) {
  return (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    (event.target as HTMLElement).closest("input,textarea,select,.git-file-switcher,.patch-copy,[role=menu]")
  );
}

// An opaque app frame cannot use the host clipboard. Keep its copy gesture
// in the frame and offer the actual text if the browser disallows copying.
function usePatchCopy() {
  const dialog = useRef<HTMLDialogElement>(null);
  const copy = async (text: string) => {
    try {
      if (window.origin !== "null") return await navigator.clipboard.writeText(text);
      let copied = false;
      const write = (event: ClipboardEvent) => {
        if (!event.clipboardData) return;
        event.clipboardData.setData("text/plain", text);
        event.preventDefault();
        copied = true;
      };
      document.addEventListener("copy", write);
      try {
        if (document.execCommand("copy") && copied) return;
      } finally {
        document.removeEventListener("copy", write);
      }
    } catch {
      // Permission denied or no clipboard API.
    }
    const modal = dialog.current;
    if (!modal) return;
    const field = modal.querySelector("textarea")!;
    field.value = text;
    modal.showModal();
    field.select();
  };
  const fallback = (
    <dialog ref={dialog} aria-label="Copy manually" className="patch-copy" onKeyDown={(e) => e.stopPropagation()}>
      <label>
        Clipboard unavailable. Copy this text manually:
        <textarea readOnly rows={5} />
      </label>
      <button type="button" className="btn" onClick={() => dialog.current?.close()}>
        Done
      </button>
    </dialog>
  );
  return { copy, fallback };
}

function attachExcerpt(item: Files[number] | undefined, attach: Supplied["attach"]) {
  return item && attach ? (selection: PatchExcerpt) => attach(patchPart(item, selection)) : undefined;
}

function PatchBrowser({
  props,
  scope,
  select,
  attach,
  file,
  setFile,
}: Supplied & { file: string | null; setFile: (path: string) => void }) {
  const root = useRef<HTMLElement>(null);
  const pane = useRef<HTMLElement>(null);
  const [flat, setFlat] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("");
  const revision = useMemo(() => JSON.stringify(props.files), [props.files]);
  const marks = useViewed(useViewKey(scope, revision), revision);
  const value = useMemo(
    () => ({
      files: props.files.map((item) => ({ path: item.path, status: markers[changeKind(item)] })),
      truncated: false,
    }),
    [props.files],
  );
  const item = props.files.find((f) => f.path === file) ?? props.files[0];
  const path = item?.path ?? "";
  const model = useMemo(() => item && inlineModel(item, revision), [revision, path]);

  const focus = () =>
    requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>(".rv-diff")?.focus({ preventScroll: true }));
  const open = (next: string) => {
    setFile(next);
    if (!root.current?.ownerDocument.activeElement?.closest(".git-files")) focus();
  };
  const menu = useEvidenceMenu();
  const { copy, fallback } = usePatchCopy();
  useLayoutEffect(() => menu.close(), [revision, path, marks[0], !!attach]);
  const onMenu: TreeMenu = (id, source, point) => {
    const target = props.files.find((f) => f.path === id);
    const actions: EvidenceAction[] = [{ label: "Copy path", run: () => void copy(id) }];
    if (target) {
      const { previousPath, patch } = target;
      if (previousPath) actions.push({ label: "Copy previous path", run: () => void copy(previousPath) });
      if (patch) actions.push({ label: "Copy patch", run: () => void copy(patch) });
      if (attach) actions.push({ label: "Attach to composer…", run: () => attach(patchPart(target)) });
      if (patch || marks[0].has(id))
        actions.push({ label: marks[0].has(id) ? "Mark as unviewed" : "Mark as viewed", run: () => marks[1](id) });
      if (id !== path) actions.unshift({ label: "Show diff", run: () => open(id) });
    }
    source.focus({ preventScroll: true });
    menu.open(source, point, id, actions);
  };
  const changes = { value, file: path, filter, setFilter, select: open, viewed: marks[0], onMenu };
  const { step, pickFile, switcher } = useFileNavigation(changes);
  usePatchPosition(pane, { file: path, revision: item?.patch ?? "" });
  // The tree can mount hidden until a dialog opens or a split becomes wide.
  // Scroll only its own viewport, never the app or conversation enclosing it.
  useEffect(() => {
    const tree = root.current?.querySelector<HTMLElement>(".git-file-tree");
    if (!tree) return;
    const observer = new ResizeObserver(() => {
      const row = tree.querySelector("[aria-selected=true]")?.getBoundingClientRect();
      if (!row || !tree.clientHeight) return;
      const frame = tree.getBoundingClientRect();
      if (row.top < frame.top) tree.scrollTop += row.top - frame.top;
      else if (row.bottom > frame.bottom) tree.scrollTop += row.bottom - frame.bottom;
    });
    observer.observe(tree);
    return () => observer.disconnect();
  }, [path, filter, flat]);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (isMenuKey(event) && (event.target as HTMLElement).matches(".git-choose-file,.patch-file-actions")) {
      event.preventDefault();
      event.stopPropagation();
      const source = event.target as HTMLElement;
      onMenu(path, source, menuPoint(source));
      return;
    }
    if (ignoreShortcut(event)) return;
    if (event.key === "g") pickFile();
    else if (["[", "]", "n", "p"].includes(event.key)) step(event.key === "]" || event.key === "n" ? 1 : -1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  if (!model) return <p className="git-empty">No changed files.</p>;
  return (
    <section
      className="git-workspace supplied-patch"
      aria-label="Supplied changes"
      ref={root}
      onKeyDownCapture={keys}
      onContextMenu={(event) => {
        const source = (event.target as Element).closest<HTMLElement>(".git-choose-file,.patch-file-actions");
        if (!source || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onMenu(path, source, pointerPoint(event));
      }}
    >
      {menu.menu}
      {fallback}
      {switcher}
      <SplitPanes
        sizes={[1, 10]}
        minSizes={[268, 330]}
        stackBelow={640}
        labels={["Files", "Diff"]}
        fill
        paneScroll={false}
        collapsible="external"
        folded={expanded}
        onFoldChange={setExpanded}
      >
        <GitFiles changes={changes} flat={flat} setFlat={setFlat} />
        <section className="git-diff-pane" aria-label="Selected file diff" tabIndex={-1} ref={pane}>
          <GitDiffTitle
            path={path}
            value={value}
            filter={filter}
            step={step}
            pickFile={pickFile}
            expanded={expanded}
            toggle={() => setExpanded(!expanded)}
            actions={
              <button
                type="button"
                className="btn small patch-file-actions"
                aria-haspopup="menu"
                aria-label="File actions"
                title="File actions"
                onClick={(e) => onMenu(path, e.currentTarget, menuPoint(e.currentTarget))}
              >
                ⋯
              </button>
            }
          />
          <div className="git-diff-scroll">
            <Surface
              model={model}
              file={path}
              setFile={setFile}
              annotations={(props.annotations ?? [])
                .filter((note) => !note.path || note.path === path)
                .map((note) => ({ ...note, external: true }))}
              layout={props.layout ?? "unified"}
              captured={{
                compact: true,
                supplied: marks,
                select,
                copy,
                attach: attachExcerpt(item, attach),
              }}
              line={path === props.file ? props.line : null}
              side={props.side}
            />
          </div>
        </section>
      </SplitPanes>
    </section>
  );
}

export const gitPatch: Renderers<typeof schemas> = {
  GitPatch: (view) => {
    const { props } = view;
    const model = usePatch(props.path);
    const [file, setFile] = useFile(view);
    const select = useCarried(view, "select");
    if (props.files)
      return (
        <PatchBrowser
          props={{ ...props, files: props.files }}
          file={file}
          setFile={setFile}
          select={select ?? undefined}
        />
      );
    if (!model) return <p className="rv-empty">Loading patch…</p>;
    if ("error" in model) return <p className="view-error">{model.error}</p>;
    const selected = model.files.some((f) => f.path === file) ? file : null;
    return (
      <Surface
        key={model.source}
        model={model}
        file={selected}
        setFile={setFile}
        annotations={props.annotations ?? []}
        layout={props.layout ?? "unified"}
        picker={filePicker(model.files, selected, setFile)}
        line={selected === props.file ? props.line : null}
        side={props.side}
      />
    );
  },
};
