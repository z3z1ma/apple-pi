import { Component, memo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MathCode, mathPlugins, Raw } from "./math-prose.tsx";

type Mode = "chat" | "remote" | "external";
type ProseNode = { type: string; value?: string; children?: ProseNode[]; align?: unknown[] };

// Share the chat dialect, including explicit line breaks in table cells. Only external
// app text suppresses PR template comments. Other raw HTML remains readable as text.
function htmlNode(node: ProseNode, mode: Mode): ProseNode {
  const html = node.value?.trim() ?? "";
  if (/^<br\s*\/?>$/i.test(html)) return { type: "break" };
  if (mode === "external" && html.startsWith("<!--") && html.indexOf("-->") === html.length - 3)
    return { type: "text", value: "" };
  return node;
}

function prepareProse(root: ProseNode, mode: Mode, file: { toString(): string }) {
  // GFM pads every row to the header width: a short, sparse table can otherwise
  // expand to millions of cells. Bound the rendered work, not only the input size.
  let cells = 0;
  function walk(node: ProseNode, depth: number): boolean {
    if (!node.children) return true;
    if (mode !== "chat") {
      if (node.align) cells += node.align.length * node.children.length;
      if (cells > 4096 || depth > 12) return false;
    }
    for (const [index, child] of node.children.entries()) {
      if (child.type === "html") node.children[index] = htmlNode(child, mode);
      else if (!walk(child, depth + 1)) return false;
    }
    return true;
  }
  if (!walk(root, 0)) root.children = [{ type: "code", value: file.toString() }];
}

export function prosePlugins(mode: Mode) {
  const prepare = () => (root: ProseNode, file: { toString(): string }) => prepareProse(root, mode, file);
  return [remarkGfm, ...(mode === "external" ? [] : mathPlugins), prepare];
}

export const MarkdownImage: NonNullable<Components["img"]> = ({ alt, src }) => (
  <span className="md-img">
    Image{alt ? `: ${alt}` : ""}
    {src && <span className="md-addr"> {src}</span>}
  </span>
);

const ExternalCode: NonNullable<Components["code"]> = ({ children, className }) => {
  const language = /language-(\S+)/.exec(className ?? "")?.[1];
  return (
    <code>
      {language && <span className="md-language">{language}</span>}
      {children}
    </code>
  );
};

// Markdown for remote replies and untrusted app data. Never resolve pointers, views, images or links in the local workspace.
class ProseBoundary extends Component<{ text: string; children: React.ReactNode }> {
  override state = { plain: false };
  static getDerivedStateFromError() {
    return { plain: true };
  }
  override render() {
    return this.state.plain ? <p style={{ whiteSpace: "pre-wrap" }}>{this.props.text}</p> : this.props.children;
  }
}

// App content is GFM only. Even fences like `math`, `view` and `svg` are plain code,
// never requests for a drawing library or another view. Links stay selectable in a sandbox.
export const InertProse = memo(function InertProse({
  text,
  external = false,
  className = "",
}: {
  text: string;
  external?: boolean;
  className?: string;
}) {
  const plain = text.length > 32768 || /(?:> *){64}/.test(text);
  return (
    <div className={external ? `md prose ${className}` : "md"} dir={external ? "auto" : undefined}>
      {plain ? (
        <p style={{ whiteSpace: "pre-wrap" }}>{text}</p>
      ) : (
        <ProseBoundary key={text} text={text}>
          <Raw value={text}>
            <Markdown
              remarkPlugins={prosePlugins(external ? "external" : "remote")}
              components={{
                code: external ? ExternalCode : MathCode,
                img: MarkdownImage,
                a: ({ children, href, node }) =>
                  node?.properties.dataFootnoteBackref ? null : (
                    <span>
                      {children}
                      {href && !node?.properties.dataFootnoteRef && String(children) !== href && (
                        <span className="md-addr"> ({href})</span>
                      )}
                    </span>
                  ),
              }}
            >
              {text}
            </Markdown>
          </Raw>
        </ProseBoundary>
      )}
    </div>
  );
});
