// What somebody wrote, set as words: Markdown without raw HTML or remote images, with each exact reference
// shown as a chip that names its target and previews it.
import { createContext, memo, useContext, useEffect, useMemo, type ReactNode } from "react";
import { Workspace } from "./views/host.tsx";
import { customReferencePattern, type ReferenceRule } from "../core/reference-rules.ts";
import { developerPattern } from "../core/developer-work.ts";
import { workObject } from "../core/work-object.ts";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { mathPlugins, MathCode, Raw } from "./math-prose.tsx";
import * as api from "./api.ts";
import { validateInstrument, viewBlocks } from "../instruments/validate.ts";
import { RefChip, WebLink, isRef, Saying } from "./ref-chip.tsx";
export { RefChip, RefName } from "./ref-chip.tsx";
import { ideaLabel, ideaReference, paths, canvasReferencePath, openSplit, workspaceHref } from "./route.ts";
import { RefFace } from "./ref-face.tsx";
import { InlineViewNumber } from "./reading-place.ts";
import { InlineRenderer, type Said } from "./render-context.ts";
import { Output, type Selecting } from "./output.tsx";
import { Diagram, MathBlock, Plot, Svg } from "./views/drawing.tsx";
import { splitRefs, stateToken } from "../references.ts";
import "./words.css";

// A reference ends at whitespace, a closing parenthesis or punctuation that ends a sentence.
const otherRefs =
  /(?<![\w/])git:(?:[\da-fA-F]{64}|[\da-fA-F]{40})(?:#[^\s)]*[^\s).,;:!?])?(?=$|[\s),;!?]|\.(?=\s|$))|\b(?:decision|elicitation|consultation):[1-9]\d*(?:@[1-9]\d*)?\b(?![@#])|\b(?:entry|file):[^\s)]*[^\s).,;:!?]|\b(?<!state:)(?:(?:run|observation|task):[^/\s)]+\/|(?:run|message|observation):|task:(?=\d+@))\d+(?:[@#][^\s)]*[^\s).,;:!?])?/;
export const refPattern = new RegExp(`(${stateToken}|${otherRefs.source})`, "g");

const withDeveloper = new RegExp(`${refPattern.source}|${developerPattern.source}`, "gi");
const withShorthand = new RegExp(`${withDeveloper.source}|${customReferencePattern.source}`, "gi");

// Leave ordinary words in one text node, even when looking for short names.
function linkedText(value: string, rules?: readonly ReferenceRule[]) {
  const nodes = [];
  let start = 0;
  for (const match of value.matchAll(rules?.length ? withShorthand : withDeveloper)) {
    const part = match[0];
    if (match[1] ? !isRef(part) : !workObject(part, rules)) continue;
    if (match.index > start) nodes.push({ type: "text", value: value.slice(start, match.index) });
    nodes.push({ type: "link", url: part, children: [{ type: "text", value: part }] });
    start = match.index + part.length;
  }
  if (start < value.length) nodes.push({ type: "text", value: value.slice(start) });
  return nodes;
}

function remarkRefs(rules?: readonly ReferenceRule[]) {
  const walk = (node: any) => {
    if (!node.children || node.type === "link" || node.type === "linkReference") return;
    node.children = node.children.flatMap((child: any) =>
      child.type === "text" ? linkedText(child.value, rules) : (walk(child), [child]),
    );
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
export type WordNode = {
  value?: string;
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

function workspaceLink(href: string) {
  const idea = href.includes("/ideas") && ideaReference(href);
  if (idea) return { path: paths.ideas(idea.slug, idea.revision, idea.section), label: ideaLabel(idea) };
  const canvas = href.includes("/canvas/") && canvasReferencePath(href);
  return canvas && { path: canvas, label: "Canvas region" };
}

const components: Components = {
  a: function MarkdownLink({ href = "", children }) {
    const rules = useContext(Workspace).state?.referenceRules?.rules;
    if (isRef(href) || (children === href && workObject(href, rules))) return <RefChip value={href} />;
    const target = workspaceLink(href);
    if (target)
      return (
        <a
          className="ref external-ref"
          href={workspaceHref(target.path)}
          title={target.path}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            openSplit(target.path);
          }}
        >
          <RefFace value="view:">{children === href ? target.label : children}</RefFace>
        </a>
      );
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
  code: MathCode,
};

const slice = (text: string, node: any) => text.slice(node?.position?.start.offset, node?.position?.end.offset);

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
  // Only a fence counted by the host can have a stable #view number. Markdown also accepts
  // other forms (notably ~~~view); leave those as source without shifting recorded choices.
  const checked = useMemo(
    () => (closed && index >= 0 ? validateInstrument(source, true) : null),
    [source, closed, index],
  );
  const at = said && index >= 0 ? said : null;
  const n = (at?.before ?? 0) + index + 1;
  const path = at ? `${at.ref}#view=${n}` : "";
  useEffect(() => {
    if (checked && !checked.ok && at) api.reportViewError({ path, revision: "", message: checked.errors.join("; ") });
  }, [path, checked]);
  if (!checked) return fallback;
  if (checked.ok)
    return (
      <InlineViewNumber value={n}>
        <InlineView text={source} said={at} n={n} />
      </InlineViewNumber>
    );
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

// Only text, shorthand rules and decorations affect the Markdown tree. Line selections,
// attribution and view state still reach its descendants through context.
const ParsedWords = memo(function ParsedWords({
  words,
  caret,
  decorate,
  rules,
}: {
  words: string;
  caret: boolean;
  decorate: Decoration | undefined;
  rules: readonly ReferenceRule[] | undefined;
}) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, ...mathPlugins, remarkBreaks, () => remarkRefs(rules)]}
      rehypePlugins={caret ? [rehypeTypingCaret] : decorate ? [decorate] : []}
      components={components}
      urlTransform={(url) => url}
    >
      {words}
    </Markdown>
  );
});

type Decoration = () => (root: WordNode) => void;

export function Words({
  text,
  className = "",
  source = null,
  said = null,
  typing = false,
  decorate,
  children,
}: {
  text: string;
  className?: string;
  source?: Source | null;
  said?: Said | null;
  typing?: boolean;
  decorate?: Decoration;
  children?: ReactNode;
}) {
  const rules = useContext(Workspace).state?.referenceRules?.rules;
  const { words, refs } = splitRefs(text);
  return (
    <div className={`md prose ${className}`}>
      <Written.Provider value={source}>
        <Saying.Provider value={said}>
          <Raw.Provider value={words}>
            <ParsedWords decorate={decorate} caret={typing && !refs.length} words={words} rules={rules} />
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
