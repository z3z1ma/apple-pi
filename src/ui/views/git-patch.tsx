import { useBoundProp } from "@json-render/react";
import { useMemo, useState, useEffect } from "react";
import type { z } from "zod";
import type { gitPatch as schemas } from "../../apps/components/git-patch.ts";
import { taskFile } from "../api.ts";
import { useCarried } from "./common.tsx";
import { useLive, useView, within } from "./host.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";
import { lineLabel } from "./review-lines.tsx";
import { parsePatch, patchModel, Surface, type FilePatch, type Model } from "./review-diff.tsx";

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
    facts: partial && !unavailable ? ["Partial patch"] : [],
    added: additions,
    removed: deletions,
    hunks: unavailable ? [] : file.hunks,
    unavailable,
  };
}

// Supplied hunks have neither an exact host revision nor a local worktree.
function inlineModel(files: Files, revision: string): Model {
  return {
    source: "",
    revision,
    title: "Read-only",
    hint: "Supplied hunks · no local file references",
    files: files.map(inlineFile),
    sides: false,
    prose: false,
    viewed: null,
    place: () => null,
    find: () => [],
  };
}

function usePatch(path: string | undefined, files: Files | undefined) {
  const { dir } = useView();
  const abs = path ? within(dir, path) : "";
  const patch = useLive(path ? () => taskFile(abs) : null, abs);
  const revision = JSON.stringify(files);
  return useMemo(() => {
    if (files) return inlineModel(files, revision);
    if (!patch) return;
    if (!patch.ok) return { error: patch.text };
    const model = patchModel(abs, patch);
    if (!model.files.length && patch.text.trim()) return { error: "No unified patch found." };
    // Never fill gaps in a PR with unrelated files from this checkout.
    model.sides = false;
    for (const f of model.files) if (f.incomplete) f.facts.push("Partial patch");
    return model;
  }, [abs, patch, revision]);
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

export const gitPatch: Renderers<typeof schemas> = {
  GitPatch: (view) => {
    const { props } = view;
    const model = usePatch(props.path, props.files);
    const [file, setFile] = useFile(view);
    const select = useCarried(view, "select");
    if (!model) return <p className="rv-empty">Loading patch…</p>;
    if ("error" in model) return <p className="view-error">{model.error}</p>;
    const selected = model.files.some((f) => f.path === file) ? file : null;
    return (
      <Surface
        key={model.source}
        model={model}
        file={selected}
        setFile={setFile}
        annotations={(props.annotations ?? []).map((note) => ({ ...note, external: Boolean(props.files) }))}
        layout={props.layout ?? "unified"}
        picker={filePicker(model.files, selected, setFile)}
        line={selected === props.file ? props.line : null}
        side={props.side}
        renderSelection={(range) =>
          props.files &&
          select && (
            <span className="rv-pick">
              <span className="rv-picked">
                {!selected && `${range.file} · `}
                {range.side} {lineLabel(range.start, range.end)}
              </span>
              <button className="btn small" type="button" onClick={() => void select(range)}>
                Review selection
              </button>
            </span>
          )
        }
      />
    );
  },
};
