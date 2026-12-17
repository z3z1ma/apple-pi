import { Component, memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Markdown for remote replies and agent briefings. Never resolve pointers, views, images or links in the local workspace.
class ProseBoundary extends Component<{ text: string; children: React.ReactNode }> {
  override state = { plain: false };
  static getDerivedStateFromError() {
    return { plain: true };
  }
  override render() {
    return this.state.plain ? <p style={{ whiteSpace: "pre-wrap" }}>{this.props.text}</p> : this.props.children;
  }
}
export const InertProse = memo(function InertProse({ text }: { text: string }) {
  if (text.length > 32768 || /(?:> *){64}/.test(text)) return <p style={{ whiteSpace: "pre-wrap" }}>{text}</p>;
  return (
    <ProseBoundary key={text} text={text}>
      <div className="md">
        <Markdown
          remarkPlugins={[remarkGfm]}
          components={{
            input: ({ checked }) => <span>{checked ? "☑" : "☐"}</span>,
            img: ({ alt }) => <span>{alt || "[image]"}</span>,
            a: ({ children, href }) => (
              <span>
                {children}
                {href && String(children) !== href ? ` (${href})` : ""}
              </span>
            ),
          }}
        >
          {text}
        </Markdown>
      </div>
    </ProseBoundary>
  );
});
