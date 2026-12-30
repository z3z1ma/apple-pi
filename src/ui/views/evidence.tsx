import { schedulePreview } from "../app-previews.ts";
import { frameFonts } from "../fonts.ts";
import { workObject } from "../../core/work-object.ts";
import { AppSidebarHost, connectSidebar } from "../app-sidebar.tsx";
import { connectOptions } from "../app-options.ts";
import { appMemory } from "./app-memory.ts";
import { frameFetch } from "./frame-fetch.ts";
import { safeViews, ViewSource } from "./safe.tsx";
import { useContext, useEffect, useMemo, useRef, useState, type ContextType } from "react";
import type { evidence as schemas } from "../../apps/components/evidence.ts";
import * as api from "../api.ts";
import { localOwner } from "../identity.ts";
import type { TaskFile } from "../api.ts";
import { RefChip } from "../words.tsx";
import { reference } from "../../apps/catalog.ts";
import { proposal } from "../../apps/validate.ts";
import { AppSettingsHost, absolute, useView, watchedPath, within, Workspace, type SourceView } from "./host.tsx";
import { restoreAppFrame, useFramePanel } from "./app-panel.tsx";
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

// Agent-made HTML runs in an opaque origin. Only the document bootstrapped by
// this parent gets a private connection, and only an app page has an identity.
type FrameView = SourceView & { revision: string; owner: string | null; direct: boolean };

type Tell = (message: unknown) => void;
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

function openAppSettings(using: boolean, host: ContextType<typeof AppSettingsHost>, closed: () => void) {
  if (!using || !navigator.userActivation.isActive || !localOwner() || !host?.current) return closed();
  const frame = document.activeElement;
  host.current(() => {
    restoreAppFrame(frame);
    closed();
  });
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

type FrameProps = { html: string; title: string; view?: FrameView };
export function HtmlFrame(props: FrameProps) {
  const { view, html } = props;
  // Never carry ports, pending acts or a native panel across app documents.
  const name = useMemo(
    () => `app-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`,
    [html, view?.path, view?.revision, view?.task, view?.owner, view?.dir],
  );
  return safeViews ? (
    <ViewSource title={props.title} text={props.html} />
  ) : (
    <ActiveFrame key={name} name={name} {...props} />
  );
}

function ActiveFrame({ html, title, view, name }: FrameProps & { name: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const sidebarIdentity = useContext(AppSidebarHost);
  const settings = useContext(AppSettingsHost);
  const workspace = useContext(Workspace);
  const panel = useFramePanel(view?.path, workspace.captureAttachment);
  const latest = useRef({ workspace, view });
  latest.current = { workspace, view };
  const channel = useRef<MessagePort | null>(null);
  // The page's proposals waiting for the human, by act: the asks each answers.
  const waiting = useRef(new Map<string, (string | number)[]>());
  const tell: Tell = (message) => channel.current?.postMessage(message);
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
    const sendFonts = frameFonts();
    const themed = watchFrameTheme(sendTheme);
    const sidebar = sidebarIdentity ? connectSidebar(sidebarIdentity, tell, frame.current!) : undefined;
    let revision: number | undefined;
    let preferences = workspace.state?.appSettingsRevision;
    const unwatch = api.onHostEvent((event) => {
      if (event.type !== "partial") tell({ type: "apple-pi:changed" });
      if (event.type === "state" && preferences !== event.state.appSettingsRevision) {
        preferences = event.state.appSettingsRevision;
        tell({ type: "apple-pi:settings" });
      }
      if (event.type === "state" && revision !== event.state.appStateRevision) {
        revision = event.state.appStateRevision;
        tell({ type: "apple-pi:app-state" });
      }
    });
    const watching = new Map<string, () => void>();
    const lifetime = new AbortController();
    const preview = new AbortController();
    const memory = view && appMemory(workspace.state, view);
    const watch = (source: unknown, view: FrameView) => {
      const at = source && typeof source === "object" ? watchedPath(source, view.dir) : null;
      if (!at) return;
      const key = `${at.deep} ${at.path}`;
      if (!watching.has(key))
        watching.set(
          key,
          api.watchPath(at.path, at.deep, () => tell({ type: "apple-pi:changed" })),
        );
    };
    const isRequest = (id: unknown): id is string | number => typeof id === "string" || typeof id === "number";
    const receive = ({ ports, data }: MessageEvent) => {
      if (!frame.current || lifetime.signal.aborted || !data) return;
      const { workspace, view } = latest.current;
      const { type } = data;
      if (type === "apple-pi:disconnect") return close();
      if (type === "apple-pi:fetch" && ports[0]) return frameFetch(view, data, ports[0], lifetime.signal);
      if (!view) return;
      if (type === "apple-pi:watch") return watch(data.source, view);
      return dispatch(data, view, workspace);
    };
    const dispatch = async (data: Record<string, any>, view: FrameView, workspace: FrameWorkspace) => {
      if (data.type === "apple-pi:sidebar") return sidebar?.(data.spec, data.generation);
      const { id } = data;
      const using = document.activeElement === frame.current;
      if (
        data.type === "apple-pi:palette" &&
        using &&
        navigator.userActivation.isActive &&
        !document.querySelector("dialog[open]")
      )
        return void dispatchEvent(new Event("app-palette"));
      handleNotice(data, view, workspace, using);
      if (!isRequest(id)) return;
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
        case "apple-pi:open-settings":
          return openAppSettings(using, settings, () => tell({ type: "apple-pi:value", id }));
        case "apple-pi:memory":
          // Never persist restored content in the gallery thumbnail.
          preview.abort();
          return tell({
            type: "apple-pi:value",
            id,
            ...memory?.(workspace.state, Object.hasOwn(data, "value"), data.value, data.label),
          });
        case "apple-pi:panel":
          return panel.show(using, data.kind, data.request, (value) => tell({ type: "apple-pi:value", id, value }));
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
      }
    };
    // A WindowProxy survives navigation. Accept exactly one handshake from the
    // injected head and never post replies to the window itself.
    const nonce = crypto.getRandomValues(new Uint32Array(4)).join("-");
    function connect({ source, origin, data, ports }: MessageEvent) {
      if (
        source !== frame.current?.contentWindow ||
        origin !== "null" ||
        data?.type !== "apple-pi:connect" ||
        data.nonce !== nonce ||
        !ports[0]
      )
        return;
      removeEventListener("message", connect);
      channel.current = ports[0];
      channel.current.onmessage = receive;
      connectOptions(view, settings, channel.current, lifetime.signal);
      channel.current.addEventListener("close", close);
      if (view && !view.task)
        schedulePreview(workspace.state, view.path, view.revision, frame.current!, preview.signal, channel.current);
      sendFonts(channel.current);
      sendTheme();
    }
    function close() {
      removeEventListener("message", connect);
      channel.current?.removeEventListener("close", close);
      channel.current?.close();
      channel.current = null;
      preview.abort();
      lifetime.abort();
      sidebar?.(null);
      themed.disconnect();
      unwatch();
      watching.forEach((stop) => stop());
    }
    addEventListener("message", connect);
    const identity = view && {
      path: view.path,
      revision: view.revision,
      owner: view.owner,
      task: view.task ?? null,
      dir: view.dir,
    };
    postFrame(name, frameHead(identity, nonce, workspace.state?.appApi) + html);
    return close;
  }, []);
  return (
    <>
      <iframe ref={frame} name={name} className="html-frame" title={title} sandbox="allow-scripts" />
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
