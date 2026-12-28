import { workObject } from "../../core/work-object.ts";
import { operationPath } from "../../core/operation-names.ts";
import { safeViews, ViewSource } from "./safe.tsx";
import { useContext, useEffect, useId, useMemo, useRef, useState, type ContextType } from "react";
import type { evidence as schemas } from "../../apps/components/evidence.ts";
import * as api from "../api.ts";
import type { TaskFile } from "../api.ts";
import { RefChip } from "../words.tsx";
import { reference } from "../../apps/catalog.ts";
import { proposal } from "../../apps/validate.ts";
import { absolute, useView, watchedPath, within, Workspace, type SourceView } from "./host.tsx";
import { useFramePanel } from "./app-panel.tsx";
import { frameHead, frameTheme, postFrame, watchFrameTheme } from "./kit.ts";
import type { Renderers } from "./registry.tsx";
import { log } from "./log.tsx";
import { Code } from "./review-code.tsx";

import { isImage, isHtml, fileName } from "./file-facts.ts";
export { isImage, short, fileName } from "./file-facts.ts";
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((v) => typeof v === "string") ? value : undefined;

// A task image, fetched with the human's token, as an object URL that lives as long as the component.
export function TaskImage({
  path,
  className,
  onLoad,
}: {
  path: string;
  className?: string;
  onLoad?: (image: HTMLImageElement) => void;
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let current = "";
    api.taskFileUrl(path).then((made) => setUrl((current = made)));
    return () => URL.revokeObjectURL(current);
  }, [path]);
  return url ? (
    <img className={className} src={url} alt={path} draggable={false} onLoad={(e) => onLoad?.(e.currentTarget)} />
  ) : null;
}

// Agent-made HTML runs in an opaque origin without access to the page, its token or storage. For the network
// policy see server-assets.ts. The host tells it the theme and when the workspace
// or its acts changed; it may read the workspace with introspect, one query at a time, and the host state, and report
// its uncaught errors. On a view's own page it may also read files and run commands as the view's sources do, and, while
// the human uses it, offer a draft, propose an act, open or attach a reference. The host's components it mounts read
// through the relay below, which answers only the reads a JSON view's components make.
type FrameView = SourceView & { revision: string; owner: string | null; direct: boolean };

const readable =
  /^\/api\/(state|events|timeline|file|path|mentions|watch|entries\/[^/]+|messages\/\d+|tasks\/\d+(\/messages|\/apps)?|trajectories\/[^/]+(\/(entries|inferences|commands|script-calls))?)$/;
const writable = [operationPath("introspect"), "/api/views/errors"];

type Tell = (message: unknown, transfer?: Transferable[]) => void;

async function relayResponse(id: string | number, response: Response, tell: Tell) {
  const headers = Object.fromEntries(
    ["content-type", "x-revision"].flatMap((name) =>
      response.headers.has(name) ? [[name, response.headers.get(name)!]] : [],
    ),
  );
  if (!headers["content-type"]?.includes("ndjson")) {
    const bytes = await response.arrayBuffer();
    return tell({ type: "apple-pi:response", id, status: response.status, headers, body: bytes }, [bytes]);
  }
  tell({ type: "apple-pi:response", id, status: response.status, headers, stream: true });
  const reader = response.body!.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read())
    tell({ type: "apple-pi:chunk", id, bytes: part.value }, [part.value.buffer]);
  tell({ type: "apple-pi:end", id });
}

type FrameWorkspace = ContextType<typeof Workspace>;

function draftFrame(data: Record<string, any>, view: FrameView, workspace: FrameWorkspace) {
  if (typeof data.text !== "string") return;
  const to = strings(data.to),
    refs = strings(data.refs);
  workspace.draft({
    task: view.task ?? null,
    path: view.path,
    revision: view.revision,
    text: data.text,
    ...(to === undefined ? {} : { to }),
    ...(refs === undefined ? {} : { refs }),
  });
}

function handleNotice(data: Record<string, any>, view: FrameView, workspace: FrameWorkspace, using: boolean) {
  if (data.type === "apple-pi:error" && typeof data.message === "string")
    api.reportViewError({
      ...(view.task === undefined ? {} : { task: view.task }),
      path: view.path,
      revision: view.revision,
      message: data.message,
    });
  if (data.type === "apple-pi:withdraw" && workspace.acts.some((a) => a.id === data.act && a.path === view.path))
    workspace.withdraw(data.act);
  if (!using) return;
  if (data.type === "apple-pi:draft") draftFrame(data, view, workspace);
  if (data.type === "apple-pi:open" || data.type === "apple-pi:attach") navigateFrame(data, view, workspace);
}

function navigateFrame(data: Record<string, any>, view: FrameView, workspace: FrameWorkspace) {
  if (typeof data.ref !== "string") return;
  if (!reference.safeParse(data.ref).success) {
    // An active app may offer work to the draft, never navigate
    // the human to an external site on its own.
    if (data.type === "apple-pi:attach" && workObject(data.ref, workspace.state?.referenceRules?.rules))
      workspace.pick(data.ref.trim());
    return;
  }
  const ref = absolute(data.ref, view.dir);
  if (data.type === "apple-pi:open") workspace.open(ref, view.path);
  else workspace.pick(ref);
}

function proposeFrame(
  data: Record<string, any>,
  id: string | number,
  view: FrameView,
  workspace: FrameWorkspace,
  using: boolean,
  tell: Tell,
  waiting: Map<string, (string | number)[]>,
) {
  const act = !using
    ? { error: "a page proposes while the human uses it" }
    : typeof data.operation === "string"
      ? proposal(data.operation, data.params ?? {})
      : { error: "an act names its operation" };
  if ("error" in act) return tell({ type: "apple-pi:value", id, error: act.error });
  const made = workspace.propose({
    task: view.task ?? null,
    path: view.path,
    revision: view.revision,
    operation: data.operation,
    params: act.params,
    ...(typeof data.element === "string" ? { element: data.element } : {}),
    event: data.event,
    direct: view.direct,
  });
  if (!made) tell({ type: "apple-pi:value", id, error: "this page's composer takes no act from this view" });
  else waiting.set(made, [...(waiting.get(made) ?? []), id]);
}

async function frameKit(library: unknown) {
  if (typeof library === "string" && ["mermaid", "plot", "math"].includes(library))
    return { js: await fetch(`/frame-drawing/${library}.js`).then((r) => r.text()) };
  const [js, css] = await Promise.all([
    fetch("/frame.js").then((r) => r.text()),
    fetch("/frame.css").then((r) => r.text()),
  ]);
  return { js, css };
}

function queueSql(reads: Promise<void>, id: string | number, data: Record<string, any>, tell: Tell) {
  if (typeof data.sql !== "string") return reads;
  return reads
    .then(() => api.introspect(data.sql, undefined, Array.isArray(data.params) ? data.params : []))
    .catch((error: Error) => ({ error: error.message }))
    .then((result) => tell({ type: "apple-pi:rows", id, ...result }));
}

type FrameProps = { html: string; title: string; view?: FrameView };
export function HtmlFrame(props: FrameProps) {
  return safeViews ? <ViewSource title={props.title} text={props.html} /> : <ActiveFrame {...props} />;
}

function ActiveFrame({ html, title, view }: FrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useFramePanel();
  const workspace = useContext(Workspace);
  const doc =
    useMemo(
      () =>
        frameHead(
          view && {
            path: view.path,
            revision: view.revision,
            owner: view.owner,
            task: view.task ?? null,
            dir: view.dir,
          },
        ),
      [html],
    ) + html;
  const latest = useRef({ workspace, view });
  latest.current = { workspace, view };
  const name = useId();
  useEffect(() => {
    postFrame(name, doc);
  }, [doc]);
  // The page's proposals waiting for the human, by act: the asks each answers.
  const waiting = useRef(new Map<string, (string | number)[]>());
  const tell = (message: unknown, transfer: Transferable[] = []) =>
    frame.current?.contentWindow?.postMessage(message, "*", transfer);
  const sendTheme = () => tell({ type: "apple-pi:scheme", ...frameTheme() });
  const mine = view ? workspace.acts.filter((a) => a.path === view.path) : [];
  const told = JSON.stringify(mine);
  const first = useRef(told);
  useEffect(() => {
    if (told === first.current) return;
    first.current = "";
    for (const [id, asks] of waiting.current) {
      const act = mine.find((a) => a.id === id);
      if (act?.status === "pending") continue;
      const answer = !act
        ? { error: "removed by the human" }
        : act.status === "refused"
          ? { error: act.refusal }
          : { value: act.record ?? null };
      asks.forEach((ask) => tell({ type: "apple-pi:value", id: ask, ...answer }));
      waiting.current.delete(id);
    }
    tell({ type: "apple-pi:changed" });
  }, [told]);
  useEffect(() => {
    const themed = watchFrameTheme(sendTheme);
    const unwatch = api.onHostEvent((event) => event.type !== "partial" && tell({ type: "apple-pi:changed" }));
    let reads = Promise.resolve();
    const watching = new Map<string, () => void>();
    const relays = new Map<string | number, AbortController>();
    const readSource = async (id: string | number, source: unknown) => {
      const view = latest.current.view;
      if (!view)
        return tell({ type: "apple-pi:value", id, error: "only a view's own page reads files and runs commands" });
      const at = source && typeof source === "object" ? watchedPath(source, view.dir) : null;
      const key = at && `${at.deep} ${at.path}`;
      if (at && !watching.has(key!))
        watching.set(
          key!,
          api.watchPath(at.path, at.deep, () => tell({ type: "apple-pi:changed" })),
        );
      const gone = new AbortController();
      relays.set(id, gone);
      const result = await api.readViewSource(
        {
          path: view.path,
          revision: view.revision,
          ...(view.task === undefined ? {} : { task: view.task }),
          source,
        },
        gone.signal,
      );
      relays.delete(id);
      if (!gone.signal.aborted) tell({ type: "apple-pi:value", id, ...result });
    };
    // A read of the host's components in the page, made with the human's token and answered with its status, two headers
    // and its bytes, or line by line for a stream. Errors are reported as the page's own; nothing else is written.
    const relay = async (id: string | number, path: unknown, method: unknown, body: unknown) => {
      const view = latest.current.view!;
      const url = new URL(String(path), location.origin);
      const post = method === "POST" && writable.includes(url.pathname) && typeof body === "string";
      if (url.origin !== location.origin || !(post || (method === "GET" && readable.test(url.pathname))))
        return tell({
          type: "apple-pi:response",
          id,
          error: `the page reads only what the host's components read, not ${method} ${url.pathname}`,
        });
      const sent =
        url.pathname === "/api/views/errors"
          ? JSON.stringify({ ...JSON.parse(body as string), task: view.task, path: view.path, revision: view.revision })
          : (body as string);
      const gone = new AbortController();
      relays.set(id, gone);
      try {
        const response = await api.request(
          url.pathname + url.search,
          post
            ? {
                method: "POST",
                headers: { "content-type": "application/json", accept: "application/json" },
                body: sent,
                signal: gone.signal,
              }
            : { signal: gone.signal },
        );
        await relayResponse(id, response, tell);
      } catch (error) {
        tell({ type: "apple-pi:response", id, error: (error as Error).message });
      } finally {
        relays.delete(id);
      }
    };
    const isRequest = (id: unknown): id is string | number => typeof id === "string" || typeof id === "number";
    const receive = async ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || !data || typeof data !== "object") return;
      const { workspace, view } = latest.current;
      if (!view) return;
      const using = document.activeElement === frame.current;
      const { type, id } = data;
      if (type === "apple-pi:abort") return relays.get(id)?.abort();
      handleNotice(data, view, workspace, using);
      if (!isRequest(id)) return;
      if (type === "apple-pi:panel")
        return panel.show(using, data.kind, data.request, (value) => tell({ type: "apple-pi:value", id, value }));
      await answer(data, id, view, workspace, using);
    };
    const answer = async (
      data: Record<string, any>,
      id: string | number,
      view: FrameView,
      workspace: ContextType<typeof Workspace>,
      using: boolean,
    ) => {
      switch (data.type) {
        case "apple-pi:propose": {
          proposeFrame(data, id, view, workspace, using, tell, waiting.current);
          break;
        }
        case "apple-pi:state":
          tell({ type: "apple-pi:value", id, value: workspace.state ?? null });
          break;
        case "apple-pi:acts":
          tell({ type: "apple-pi:value", id, value: workspace.acts.filter((a) => a.path === view.path) });
          break;
        case "apple-pi:kit":
          tell({ type: "apple-pi:value", id, value: await frameKit(data.library) });
          break;
        case "apple-pi:fetch":
          relay(id, data.path, data.method, data.body);
          break;
        case "apple-pi:sql":
          reads = queueSql(reads, id, data, tell);
          break;
        case "apple-pi:read":
          readSource(id, data.source);
          break;
      }
    };
    addEventListener("message", receive);
    return () => {
      themed.disconnect();
      unwatch();
      watching.forEach((stop) => stop());
      relays.forEach((gone) => gone.abort());
      removeEventListener("message", receive);
    };
  }, []);
  return (
    <>
      <iframe ref={frame} onLoad={sendTheme} name={name} className="html-frame" title={title} sandbox="allow-scripts" />
      {panel.surface}
    </>
  );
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
  ...log,
  Preview: ({ props }) => <Preview path={within(useView().dir, props.path)} />,
  Ref: ({ props }) => {
    const { dir } = useView();
    const t = props.target;
    const ref =
      t.kind !== "file" ? `${t.kind}:${t.id}` : `file:${within(dir, t.path)}${t.revision ? `@${t.revision}` : ""}`;
    return (
      <span className="ref-line">
        {props.label} <RefChip value={ref} />
      </span>
    );
  },
  Code: ({ props }) => (
    <Code
      path={props.path}
      {...(props.annotations === undefined ? {} : { annotations: props.annotations })}
      {...(props.filter === undefined ? {} : { filter: props.filter })}
      {...(props.follow === undefined ? {} : { follow: props.follow })}
    />
  ),
};
