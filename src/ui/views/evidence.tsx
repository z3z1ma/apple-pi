import { useEffect, useMemo, useRef, useState } from "react";
import type { evidence as schemas } from "../../instruments/components/evidence.ts";
import * as api from "../api.ts";
import type { TaskFile } from "../api.ts";
import { RefChip } from "../words.tsx";
import { useView, useViewFile } from "./host.tsx";
import { frameHead, scheme } from "./kit.ts";
import type { Renderers } from "./registry.tsx";

export const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
const isHtml = (path: string) => /\.html$/i.test(path);
export const short = (revision: string) => revision.slice(7, 15);
export const fileName = (path: string) => path.split("/").pop()!;

// A task image, fetched with the human's token, as an object URL that lives as long as the component.
export function TaskImage({ path, className }: { path: string; className?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = "";
    api.taskFileUrl(path).then((made) => setUrl((current = made)));
    return () => URL.revokeObjectURL(current);
  }, [path]);
  return url ? <img className={className} src={url} alt={path} /> : null;
}

// Agent-made HTML runs in an opaque origin with no network: the frame cannot reach the page, its token or storage,
// the host, or any URL. The page's one channel to and from the host: the host tells it the theme and when the
// workspace changed; it may offer the human a draft while the human uses it, and read the workspace with
// workspace_sql, one query at a time.
export function HtmlFrame({ html, title, onDraft }: { html: string; title: string; onDraft?: (text: string) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(() => frameHead() + html, [html]);
  const drafts = useRef(onDraft);
  drafts.current = onDraft;
  useEffect(() => {
    const tell = (message: unknown) => frame.current?.contentWindow?.postMessage(message, "*");
    const themed = new MutationObserver(() => tell({ type: "apple-pi:scheme", scheme: scheme() }));
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const unwatch = api.onHostEvent((event) => event.type !== "partial" && tell({ type: "apple-pi:changed" }));
    let reads = Promise.resolve();
    const receive = ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow) return;
      if (data?.type === "apple-pi:draft" && drafts.current && document.activeElement === frame.current && typeof data.text === "string") drafts.current(data.text);
      const { id, sql } = data ?? {};
      if (data?.type === "apple-pi:sql" && typeof sql === "string" && (typeof id === "string" || typeof id === "number"))
        reads = reads
          .then(() => api.workspaceSql(sql))
          .catch((error: Error) => ({ error: error.message }))
          .then((result) => tell({ type: "apple-pi:rows", id, ...result }));
    };
    addEventListener("message", receive);
    return () => {
      themed.disconnect();
      unwatch();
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
      <figcaption title={file.revision}>
        <span className="tag">agent-made</span> {fileName(path)} @ {short(file.revision)}
      </figcaption>
    </figure>
  );
}

type Span = [number, number];

// Numbered lines of a live file. A click on a number picks that line, shift extends; the pick is attached as the
// exact reference to the revision shown, and a new revision clears it.
function Code({ path }: { path: string }) {
  const { attach } = useView();
  const file = useViewFile(path);
  const [picked, setPicked] = useState<Span | null>(null);
  useEffect(() => setPicked(null), [file?.revision]);
  if (!file) return null;
  if (!file.ok) return <p className="view-error">{file.text}</p>;
  const pick = (line: number, extend: boolean) =>
    setPicked(extend && picked ? [Math.min(picked[0], line), Math.max(picked[1], line)] : picked?.[0] === line && picked[1] === line ? null : [line, line]);
  const [from, to] = picked ?? [0, 0];
  return (
    <figure className="code">
      <figcaption>
        <span title={file.revision}>
          {fileName(path)} @ {short(file.revision)}
        </span>
        {picked ? (
          <>
            <span>{from === to ? `line ${from}` : `lines ${from}–${to}`}</span>
            <button className="btn small" onClick={() => attach(`file:${path}@${file.revision}#L${from}-L${to}`)}>
              Attach to my message
            </button>
          </>
        ) : (
          <span>pick a line number · ⇧ extends</span>
        )}
      </figcaption>
      <pre>
        {file.text
          .replace(/\n$/, "")
          .split("\n")
          .map((line, i) => (
            <span key={i} className="code-line" aria-selected={i + 1 >= from && i + 1 <= to}>
              <button className="ln" aria-label={`line ${i + 1}`} onClick={(e) => pick(i + 1, e.shiftKey)}>
                {i + 1}
              </button>
              {line}
              {"\n"}
            </span>
          ))}
      </pre>
    </figure>
  );
}

export const evidence: Renderers<typeof schemas> = {
  Preview: ({ props }) => <Preview path={`${useView().dir}/${props.path}`} />,
  Ref: ({ props }) => {
    const { dir } = useView();
    const t = props.target;
    const ref = t.kind === "entry" ? `entry:${t.id}` : `file:${dir}/${t.path}${t.revision ? `@${t.revision}` : ""}`;
    return (
      <span className="ref-line">
        {props.label} <RefChip value={ref} />
      </span>
    );
  },
  Code: ({ props }) => <Code path={`${useView().dir}/${props.path}`} />,
};
