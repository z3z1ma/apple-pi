// What somebody wrote, set as words: Markdown without raw HTML or remote images, with each exact reference
// shown as a chip that names its target and previews it.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import * as api from "./api.ts";
import { validateInstrument, viewBlocks } from "../instruments/validate.ts";
import { Workspace } from "./views/host.tsx";
import { InlineRenderer, type Said } from "./render-context.ts";
import { Output, type Selecting } from "./output.tsx";
import { Diagram, InlineMath, MathBlock, Plot, Svg } from "./views/drawing.tsx";
import { Citation } from "./citation.tsx";
import { parseReference, splitRefs } from "../references.ts";
import { isSideThreadName } from "../core/trajectory-name.ts";
import "./words.css";

// A reference ends at whitespace, a closing parenthesis or punctuation that ends a sentence.
export const refPattern =
  /(\b(?:entry|file):[^\s)]*[^\s).,;:!?]|\b(?:(?:run|observation|task):[^/\s)]+\/|(?:run|message|observation):|task:(?=\d+@))\d+(?:[@#][^\s)]*[^\s).,;:!?])?)/g;

const portable = (value: string) =>
  /^(?:run:|task:(?:\d+@|[^/]+\/)|observation:[^/]+\/|entry:[^/]+\/[^/]+\/|file:[^/]+\/.+@sha256:)/.test(value);
const isRef = (value: string) => /^(entry|file|message|observation):/.test(value) || portable(value);

type Parsed =
  | {
      kind: "entry";
      trajectory: string;
      id: string;
      stream: string;
      lines: [number, number] | null;
      view: string | null;
      image: string | null;
      revision: string | null;
      fragment: string | null;
    }
  | { kind: "file"; path: string; revision: string | null; lines: [number, number] | null; fragment: string | null }
  | { kind: "message" | "observation"; id: number; fragment: string | null; revision: string | null }
  | { kind: "other" };

function entrySelection(fragment: string | null) {
  const [, stream = "", from, to, view = null, image = null] =
    /^(?:(?:(stdout|stderr):)?L(\d+)-L(\d+)|view=(\d+)|(image=\d+(?:&rect=\d+,\d+,\d+,\d+)?))$/.exec(fragment ?? "") ??
    [];
  return {
    stream,
    lines: from ? ([Number(from), Number(to)] as [number, number]) : null,
    view,
    image,
    fragment: from || view || image ? null : fragment,
  };
}

function parseEntry(value: string): Parsed | null {
  if (!value.startsWith("entry:") || value.length === 6) return null;
  const { key, revision, fragment } = parseReference(value);
  const [, trajectory, id] = /^(.+)\/([^/]+)$/.exec(key) ?? [];
  if (trajectory === undefined || id === undefined) return null;
  return { kind: "entry", trajectory, id, revision, ...entrySelection(fragment) };
}

function parseFile(value: string): Parsed | null {
  if (!value.startsWith("file:") || value.length === 5) return null;
  const { key: path, revision, fragment } = parseReference(value);
  const lines = /^L(\d+)-L(\d+)$/.exec(fragment ?? "");
  return {
    kind: "file",
    path,
    revision,
    lines: lines ? [Number(lines[1]), Number(lines[2])] : null,
    fragment: lines ? null : fragment,
  };
}

function parse(value: string): Parsed {
  if (portable(value)) return { kind: "other" };
  const location = parseEntry(value) ?? parseFile(value);
  if (location) return location;
  if (/^(message|observation):\d/.test(value)) {
    const { kind, key, revision, fragment } = parseReference(value);
    if (/^\d+$/.test(key)) return { kind: kind as "message" | "observation", id: Number(key), revision, fragment };
  }
  return { kind: "other" };
}

// A file directly in a task's instruments/ folder is a view: it opens as the view, not as its source.
const viewOf = (parsed: Parsed) =>
  parsed.kind === "file" && /\/instruments\/[^/]+\.(json|html)$/.test(parsed.path) ? parsed.path : null;

const span = ([from, to]: [number, number]) => (from === to ? `${from}` : `${from}-${to}`);

// Reads shared by every chip and preview of the same target.
const reads = new Map<string, Promise<any>>();
const once = <T,>(key: string, read: () => Promise<T>): Promise<T & { error?: string }> => {
  if (!reads.has(key))
    reads.set(
      key,
      read().catch((error: Error) => ({ error: error.message })),
    );
  return reads.get(key)!;
};
const ownerOf = (trajectory: string, id: string) =>
  once(`owner:${trajectory}/${id}`, () => api.entryOwner(`${trajectory}/${id}`));

// Use the resolving owner's name (including for immutable agent ids), without briefly showing
// the previous target's entry number if a chip is reused.
function useOwner(parsed: Parsed) {
  const key = parsed.kind === "entry" ? `${parsed.trajectory}/${parsed.id}` : "";
  const [resolved, setResolved] = useState<{ key: string; owner: Awaited<ReturnType<typeof ownerOf>> }>();
  useEffect(() => {
    if (parsed.kind !== "entry") return;
    let current = true;
    ownerOf(parsed.trajectory, parsed.id).then((owner) => {
      if (current) setResolved({ key, owner });
    });
    return () => {
      current = false;
    };
  }, [key]);
  return resolved?.key === key ? resolved?.owner : undefined;
}

// Shorten in the middle, never at the end where file names, record ids and extensions live.
function compact(value: string, limit: number) {
  if (value.length <= limit) return value;
  const head = Math.floor((limit - 1) / 3);
  return `${value.slice(0, head)}…${value.slice(-(limit - head - 1))}`;
}

function pathTail(path: string) {
  const parts = path.split("/").filter(Boolean);
  return `${parts.length > 3 ? "…/" : path.startsWith("/") ? "/" : ""}${compact(parts.slice(-3).join("/"), 54)}`;
}

function revisionLabel(revision: string | null) {
  return revision ? ` · @${compact(revision.replace(/^sha256:/, ""), 15)}` : "";
}

// The short face keeps the domain and destination; the original URL remains the href and title.
function externalLabel(value: string) {
  try {
    const url = new URL(value);
    return `${url.host}${url.pathname === "/" ? "" : compact(url.pathname, 48)}${compact(url.search, 32)}${compact(url.hash, 24)}`;
  } catch {
    return value;
  }
}

function entryLabel(
  parsed: Extract<Parsed, { kind: "entry" }>,
  owner: Awaited<ReturnType<typeof ownerOf>> | undefined,
) {
  const name =
    (owner?.seq != null
      ? `${isSideThreadName(owner.trajectory) ? "Side-Thread" : owner.trajectory} #${owner.seq}`
      : `${compact(parsed.trajectory, 20)} · entry ${compact(parsed.id, 14)}`) + revisionLabel(parsed.revision);
  if (parsed.lines) return `${name} · ${parsed.stream || "lines"} ${span(parsed.lines)}`;
  if (parsed.image) return `${name} · ${parsed.image.replace("=", " ")}`;
  if (parsed.view) return `${name} · view ${parsed.view}`;
  return parsed.fragment ? `${name} · ${parsed.fragment}` : name;
}

function fileLabel(parsed: Extract<Parsed, { kind: "file" }>) {
  const name = `${viewOf(parsed) ? "view " : ""}${pathTail(parsed.path)}${revisionLabel(parsed.revision)}`;
  if (parsed.lines) return `${name} · lines ${span(parsed.lines)}`;
  return parsed.fragment ? `${name} · ${parsed.fragment.replace("=", " ")}` : name;
}

function recordLabel(parsed: Extract<Parsed, { kind: "message" | "observation" }>) {
  const name = `${parsed.kind} ${parsed.id}${revisionLabel(parsed.revision)}`;
  const attachment = parsed.kind === "message" && /^attachment=([^&]+)(?:&rect=(.*))?$/.exec(parsed.fragment ?? "");
  if (attachment)
    return `${name} · attachment ${compact(attachment[1]!, 15)}${attachment[2] ? ` · rect ${attachment[2]}` : ""}`;
  return parsed.fragment ? `${name} · ${parsed.fragment}` : name;
}

function label(parsed: Parsed, owner: Awaited<ReturnType<typeof ownerOf>> | undefined, value: string) {
  if (parsed.kind === "entry") return entryLabel(parsed, owner);
  if (parsed.kind === "file") return fileLabel(parsed);
  if (parsed.kind === "message" || parsed.kind === "observation") return recordLabel(parsed);
  return /^https?:\/\//i.test(value) ? externalLabel(value) : value;
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b: any) => (b.type === "text" ? b.text : "")).join("\n")
      : "";

type PreviewResult = { lines: string[]; from: number } | { error: string };

function cut(text: string, lines: [number, number] | null): PreviewResult {
  const all = text.replace(/\n$/, "").split("\n");
  return lines ? { lines: all.slice(lines[0] - 1, lines[1]), from: lines[0] } : { lines: all, from: 1 };
}

function entryMessage(entries: api.StoredEntry[], id: string) {
  return (entries.find?.((e) => e.entry.id === id)?.entry as any)?.message;
}

async function entryPreview(parsed: Extract<Parsed, { kind: "entry" }>): Promise<PreviewResult> {
  const owner = await ownerOf(parsed.trajectory, parsed.id);
  if (!owner || owner.error) return { error: owner?.error ?? "No such entry." };
  const entries = await once(`entries:${owner.trajectory}:${owner.seq}`, () =>
    api.entriesWindow(owner.trajectory, { around: parsed.id }),
  );
  const message = entryMessage(entries, parsed.id);
  if (!message) return { error: "This entry has no message." };
  const text = parsed.stream ? (message.details?.[parsed.stream] ?? "") : textOf(message.content);
  return cut(text, parsed.lines);
}

async function recordPreview(parsed: Extract<Parsed, { kind: "message" | "observation" }>): Promise<PreviewResult> {
  if (parsed.kind === "observation") {
    const observation = await once(`observation:${parsed.id}`, () => api.observation(parsed.id));
    return observation.error ? { error: observation.error } : cut(observation.body, null);
  }
  const message = await once(`message:${parsed.id}`, () => api.message(parsed.id));
  return message.error ? { error: message.error } : cut(message.body, null);
}

// The lines a reference points to, or the head of its target.
async function previewOf(parsed: Parsed): Promise<PreviewResult> {
  if (parsed.kind === "entry")
    return parsed.image ? { lines: ["Open this image in the evidence panel."], from: 1 } : entryPreview(parsed);
  if (parsed.kind === "file") {
    const file = await once(`file:${parsed.path}`, () => api.taskFile(parsed.path));
    return file.ok ? cut(file.text, parsed.lines) : { error: file.text };
  }
  return parsed.kind === "other" ? { error: "No preview." } : recordPreview(parsed);
}

function Preview({ parsed }: { parsed: Parsed }) {
  const [shown, setShown] = useState<Awaited<ReturnType<typeof previewOf>> | null>(null);
  useEffect(() => {
    previewOf(parsed).then(setShown);
  }, []);
  if (!shown) return <p className="ref-wait">reading</p>;
  if ("error" in shown) return <p className="fail-fact">{shown.error}</p>;
  return (
    <div className="output">
      <pre>
        {shown.lines.map((line, i) => (
          <span key={i} className="ln" data-n={shown.from + i}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
    </div>
  );
}

// A reference by what it points to, as plain text where a chip cannot go.
export function RefName({ value }: { value: string }) {
  const parsed = parse(value);
  return (
    <span className="ref-name" title={value}>
      {label(parsed, useOwner(parsed), value)}
    </span>
  );
}

// Keep the real destination on the anchor. In particular, let the browser or
// webview offer its native link menu instead of the enclosing entry/agent menu.
function WebLink({ href, children }: { href: string; children?: ReactNode }) {
  return (
    <a
      className={children == null ? "ref external-ref" : undefined}
      href={href}
      title={href}
      target="_blank"
      rel="noopener noreferrer"
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children ?? externalLabel(href)}
    </a>
  );
}

export function RefChip({ value }: { value: string }) {
  if (portable(value)) return <Citation key={value} value={value} inline />;
  return /^https?:\/\//i.test(value) ? <WebLink href={value} /> : <WorkspaceChip value={value} />;
}

function WorkspaceChip({ value }: { value: string }) {
  const { open } = useContext(Workspace);
  const said = useContext(Saying);
  const parsed = parse(value);
  const owner = useOwner(parsed);
  const [previewing, setPreviewing] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (previewing && layer.current && !layer.current.matches(":popover-open"))
      (layer.current.showPopover as (options: { source: HTMLElement }) => void)({ source: chip.current! });
  }, [previewing]);
  const view = viewOf(parsed);
  const show = () => setPreviewing(true);
  const hide = () => setPreviewing(false);
  return (
    <>
      <button
        type="button"
        ref={chip}
        className="ref ref-chip"
        data-ref={value}
        title={value}
        onClick={() => open(view ? `view:${view}` : value, said?.ref)}
        onPointerEnter={show}
        onPointerLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {label(parsed, owner, value)}
      </button>
      {previewing && (
        <div ref={layer} popover="manual" className="ref-preview" role="tooltip">
          <p className="ref-target">{value}</p>
          {parsed.kind !== "other" && !view && <Preview key={value} parsed={parsed} />}
        </div>
      )}
    </>
  );
}

// Splits each text node at exact references, so they become links the renderer draws as chips.
function remarkRefs() {
  const walk = (node: any) => {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child: any) => {
      if (child.type !== "text") return (walk(child), [child]);
      return child.value
        .split(refPattern)
        .filter(Boolean)
        .map((part: string) =>
          isRef(part)
            ? { type: "link", url: part, children: [{ type: "text", value: part }] }
            : { type: "text", value: part },
        );
    });
  };
  return walk;
}

// A line break written as a tag, as models write them in table cells; all other raw HTML stays text.
function remarkBreaks() {
  const walk = (node: any) =>
    node.children?.forEach((child: any, index: number) => {
      if (child.type === "html" && /^<br\s*\/?>$/i.test(child.value)) node.children[index] = { type: "break" };
      else walk(child);
    });
  return walk;
}

// Put the caret inside the final text block, without changing how the Markdown parses.
type WordNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: WordNode[];
};

const caretClass = "typing-caret";
const TypingCaret = () => <span className={caretClass} aria-hidden="true" />;

function caretBlock(node: WordNode): WordNode | undefined {
  const last = node.children?.findLast((child) => child.type === "element");
  if (last && /^(blockquote|ul|ol|li|table|thead|tbody|tr|p|h[1-6]|td|th|pre)$/.test(last.tagName ?? ""))
    return caretBlock(last);
  return /^(li|p|h[1-6]|td|th|pre)$/.test(node.tagName ?? "") ? node : undefined;
}

function rehypeTypingCaret() {
  return (root: WordNode) => {
    const block = caretBlock(root);
    if (block?.tagName === "pre") {
      (block.properties ??= {}).dataTypingCaret = true;
      return;
    }
    (block ?? root).children?.push({
      type: "element",
      tagName: "span",
      properties: { className: [caretClass], ariaHidden: "true" },
      children: [],
    });
  };
}

const components: Components = {
  a: ({ href = "", children }) => {
    if (isRef(href)) return <RefChip value={href} />;
    if (/^https?:\/\//i.test(href)) return <WebLink href={href}>{children}</WebLink>;
    return (
      <span>
        {children} <span className="md-addr">{href}</span>
      </span>
    );
  },
  img: ({ alt, src }) => (
    <span className="md-img">
      image{alt ? `: ${alt}` : ""} <span className="md-addr">{String(src ?? "")}</span>
    </span>
  ),
  pre: ({ node, children }) => <Code node={node} children={children} />,
  code: ({ node, className, children }) =>
    className?.includes("math-inline") ? (
      <Dollars node={node} value={String(children)} />
    ) : (
      <code className={className}>{children}</code>
    ),
};

// The Markdown as written, for what its tree does not keep: whether a fence is closed yet, what follows a $.
const Raw = createContext("");
const slice = (text: string, node: any) => text.slice(node?.position?.start.offset, node?.position?.end.offset);

// $…$ is math only as Pandoc reads it: no space inside either $ and no digit after the closing one, so prices stay words.
function Dollars({ node, value }: { node?: any; value: string }) {
  const text = useContext(Raw);
  const written = slice(text, node);
  if (/^\s|\s$/.test(value) || /^\d/.test(text.slice(node?.position?.end.offset))) return <>{written}</>;
  return <InlineMath source={value} />;
}

// The entry a text was written in, the line it starts at in that entry's text, and the record's line picking.
export type Source = { entry: string; line: number; selecting: Selecting };
const Written = createContext<Source | null>(null);

// A fenced block drawn as output: numbered lines that can be picked, copy, wrap and the language its fence names; a
// language the host draws is drawn once its fence closes.
function Code({ node, children }: { node?: any; children: ReactNode }) {
  const source = useContext(Written);
  const { value, language } = codeContent(children);
  const fence = node?.position?.start.line;
  const closed = fenceClosed(slice(useContext(Raw), node));
  const typing = node?.properties?.dataTypingCaret === true;
  const output = <CodeOutput {...{ value, language, source, fence, typing }} />;
  return renderFence(language, value, closed, output, fence);
}

function codeContent(children: ReactNode) {
  const code = (Array.isArray(children) ? children[0] : children) as any;
  return {
    value: String(code?.props?.children ?? ""),
    language: /language-(\S+)/.exec(code?.props?.className ?? "")?.[1],
  };
}

function fenceClosed(text: string) {
  const lines = text.trimEnd().split("\n");
  const opening = /^\s*(`{3,}|~{3,}|\${2,})/.exec(lines[0] ?? "")?.[1];
  return (
    lines.length > 1 &&
    lines
      .at(-1)!
      .trim()
      .startsWith(opening ?? "\n")
  );
}

function CodeOutput({
  value,
  language,
  source,
  fence,
  typing,
}: {
  value: string;
  language: string | undefined;
  source: Source | null;
  fence: number | undefined;
  typing: boolean;
}) {
  const picked = source && fence ? source : null;
  return (
    <Output
      value={value}
      label={language}
      head={!typing}
      tail={typing ? <TypingCaret /> : undefined}
      entry={picked?.entry}
      selecting={picked?.selecting}
      start={picked && fence ? picked.line + fence : 1}
    />
  );
}

function renderFence(
  language: string | undefined,
  value: string,
  closed: boolean,
  output: ReactNode,
  fence: number | undefined,
) {
  if (language === "mermaid") return <Diagram source={value} closed={closed} fallback={output} />;
  if (language === "vega-lite") return <Plot spec={value} closed={closed} fallback={output} />;
  if (language === "math") return <MathBlock source={value} closed={closed} fallback={output} />;
  if (language === "svg") return <Svg source={value} closed={closed} fallback={output} />;
  if (language === "view") return <ViewBlock source={value} closed={closed} fallback={output} fence={fence} />;
  return output;
}

const Saying = createContext<Said | null>(null);

// A view an agent wrote, drawn in place once its fence closes. One the checker refuses stays the code it is, with the
// errors, which its author gets at its next inference.
function ViewBlock({
  source,
  closed,
  fallback,
  fence,
}: {
  source: string;
  closed: boolean;
  fallback: ReactNode;
  fence?: number | undefined;
}) {
  const InlineView = useContext(InlineRenderer);
  const said = useContext(Saying);
  const raw = useContext(Raw);
  const index = useMemo(() => viewBlocks(raw).findIndex((block) => block.line === fence), [raw, fence]);
  const checked = useMemo(() => (closed ? validateInstrument(source, true) : null), [source, closed]);
  const at = said && index >= 0 ? said : null;
  const n = (at?.before ?? 0) + index + 1;
  const path = at ? `${at.ref}#view=${n}` : "";
  useEffect(() => {
    if (checked && !checked.ok && at) api.reportViewError({ path, revision: "", message: checked.errors.join("; ") });
  }, [path, checked]);
  if (!checked) return fallback;
  if (checked.ok) return <InlineView text={source} said={at} n={n} />;
  return (
    <>
      {fallback}
      {checked.errors.map((error) => (
        <p key={error} className="view-error" role="alert">
          {error}
        </p>
      ))}
    </>
  );
}

export function Words({
  text,
  className = "",
  source = null,
  said = null,
  typing = false,
  children,
}: {
  text: string;
  className?: string;
  source?: Source | null;
  said?: Said | null;
  typing?: boolean;
  children?: ReactNode;
}) {
  const { words, refs } = splitRefs(text);
  return (
    <div className={`md prose ${className}`}>
      <Written.Provider value={source}>
        <Saying.Provider value={said}>
          <Raw.Provider value={words}>
            <Markdown
              remarkPlugins={[remarkGfm, remarkMath, remarkBreaks, remarkRefs]}
              rehypePlugins={typing && refs.length === 0 ? [rehypeTypingCaret] : []}
              components={components}
              urlTransform={(url) => url}
            >
              {words}
            </Markdown>
          </Raw.Provider>
        </Saying.Provider>
      </Written.Provider>
      {refs.length > 0 && (
        <p className="refs">
          {refs.map((ref) => (
            <RefChip key={ref} value={ref} />
          ))}
          {typing && <TypingCaret />}
        </p>
      )}
      {children}
    </div>
  );
}
