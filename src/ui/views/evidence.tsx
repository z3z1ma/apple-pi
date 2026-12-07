import { useEffect, useMemo, useRef, useState } from "react";
import type { evidence as schemas } from "../../instruments/components/evidence.ts";
import * as api from "../api.ts";
import type { TaskFile } from "../api.ts";
import { RefChip } from "../words.tsx";
import { useView, watchedPath, within, type SourceView } from "./host.tsx";
import { frameHead, scheme } from "./kit.ts";
import type { Renderers } from "./registry.tsx";
import { Code } from "./review-code.tsx";

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
const isHtml = (path: string) => /\.html$/i.test(path);
export const short = (revision: string) => revision.slice(7, 15);
export const fileName = (path: string) => path.split("/").pop()!;
const strings = (value: unknown) => (Array.isArray(value) && value.every((v) => typeof v === "string") ? value : undefined);

// A task image, fetched with the human's token, as an object URL that lives as long as the component.
export function TaskImage({ path, className, onLoad }: { path: string; className?: string; onLoad?: (image: HTMLImageElement) => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = "";
    api.taskFileUrl(path).then((made) => setUrl((current = made)));
    return () => URL.revokeObjectURL(current);
  }, [path]);
  return url ? <img className={className} src={url} alt={path} draggable={false} onLoad={(e) => onLoad?.(e.currentTarget)} /> : null;
}

// Agent-made HTML runs in an opaque origin with no network: the frame cannot reach the page, its token or storage,
// the host, or any URL. The page's one channel to and from the host: the host tells it the theme and when the
// workspace changed; while the human uses it, it may offer them a draft with references, addressed to agents it names,
// or propose an act; it may read the workspace with workspace_sql, one query at a time, and report its uncaught errors.
// On a view's own page it may also read files and run commands as the view's sources do; a change where it read files
// tells it the workspace changed.
export function HtmlFrame({
  html,
  title,
  onDraft,
  onPropose,
  onError,
  view,
}: {
  html: string;
  title: string;
  view?: SourceView;
  onDraft?: (text: string, refs?: string[], to?: string[]) => void;
  onPropose?: (operation: unknown, params: unknown) => void;
  onError?: (message: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => frameHead() + html, [html]);
  const drafts = useRef(onDraft);
  drafts.current = onDraft;
  const proposals = useRef(onPropose);
  proposals.current = onPropose;
  const errors = useRef(onError);
  errors.current = onError;
  const views = useRef(view);
  views.current = view;
  useEffect(() => {
    const tell = (message: unknown) => frame.current?.contentWindow?.postMessage(message, "*");
    const themed = new MutationObserver(() => tell({ type: "apple-pi:scheme", scheme: scheme() }));
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const unwatch = api.onHostEvent((event) => event.type !== "partial" && tell({ type: "apple-pi:changed" }));
    let reads = Promise.resolve();
    const watching = new Map<string, () => void>();
    const readSource = async (id: string | number, source: unknown) => {
      const view = views.current;
      if (!view) return tell({ type: "apple-pi:value", id, error: "only a view's own page reads files and runs commands" });
      const at = source && typeof source === "object" ? watchedPath(source, view.dir) : null;
      const key = at && `${at.deep} ${at.path}`;
      if (at && !watching.has(key!)) watching.set(key!, api.watchPath(at.path, at.deep, () => tell({ type: "apple-pi:changed" })));
      tell({ type: "apple-pi:value", id, ...(await api.readViewSource({ path: view.path, task: view.task, source })) });
    };
    const receive = ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow) return;
      const using = document.activeElement === frame.current;
      if (data?.type === "apple-pi:draft" && drafts.current && using && typeof data.text === "string") drafts.current(data.text, strings(data.refs), strings(data.to));
      if (data?.type === "apple-pi:propose" && using) proposals.current?.(data.operation, data.params);
      if (data?.type === "apple-pi:error" && typeof data.message === "string") errors.current?.(data.message);
      const { id, sql, params } = data ?? {};
      if (data?.type === "apple-pi:sql" && typeof sql === "string" && (typeof id === "string" || typeof id === "number"))
        reads = reads
          .then(() => api.workspaceSql(sql, undefined, Array.isArray(params) ? params : []))
          .catch((error: Error) => ({ error: error.message }))
          .then((result) => tell({ type: "apple-pi:rows", id, ...result }));
      if (data?.type === "apple-pi:read" && (typeof id === "string" || typeof id === "number")) readSource(id, data.source);
    };
    addEventListener("message", receive);
    return () => {
      themed.disconnect();
      unwatch();
      watching.forEach((stop) => stop());
      removeEventListener("message", receive);
    };
  }, []);
  return <iframe ref={frame} className="html-frame" title={title} sandbox="allow-scripts" srcDoc={doc} />;
}

export function Preview({ path }: { path: string }) {
  const [file, setFile] = useState<TaskFile>();
  useEffect(() => {
    if (!isImage(path)) api.taskFile(path).then(setFile);
  }, [path]);
  if (isImage(path))
    return (
      <figure className="preview image-frame">
        <TaskImage path={path} />
      </figure>
    );
  if (!file) return null;
  if (!file.ok) return <p className="preview fail-fact">{file.text}</p>;
  return (
    <figure className="preview">
      {isHtml(path) ? (
        <div className="preview-frame">
          <HtmlFrame html={file.text} title={fileName(path)} />
        </div>
      ) : (
        <pre>{file.text}</pre>
      )}
      <figcaption title={file.revision}>{fileName(path)}</figcaption>
    </figure>
  );
}

export const evidence: Renderers<typeof schemas> = {
  Preview: ({ props }) => <Preview path={within(useView().dir, props.path)} />,
  Ref: ({ props }) => {
    const { dir } = useView();
    const t = props.target;
    const ref = t.kind === "entry" ? `entry:${t.id}` : `file:${within(dir, t.path)}${t.revision ? `@${t.revision}` : ""}`;
    return (
      <span className="ref-line">
        {props.label} <RefChip value={ref} />
      </span>
    );
  },
  Code: ({ props }) => <Code path={props.path} annotations={props.annotations} filter={props.filter} follow={props.follow} />,
};
