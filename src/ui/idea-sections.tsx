import type { WordNode } from "./words.tsx";
import type { SelectionNote } from "./idea-discussion.tsx";

// Mark the rendered blocks, not lines of Markdown. References, diagrams and
// source positions still belong to the whole paper. Keep the original sN order.
function numberHeading(heading: WordNode, number: number) {
  const first = heading.children?.[0];
  // Authors often supply the same ordinal themselves ("## 1. Introduction").
  if (first?.type === "text" && first.value) {
    const ordinal = /^(\d+)[.)]\s+/.exec(first.value);
    if (ordinal?.[1] === String(number)) first.value = first.value.slice(ordinal[0].length);
  }
  heading.children = [{ type: "element", tagName: "span", properties: {}, children: heading.children ?? [] }];
  (heading.properties ??= {})["data-chapter"] = String(number);
}

function isHeading(block: WordNode, abstract: boolean) {
  return /^h[1-6]$/.test(block.tagName ?? "") && !(abstract && block.tagName === "h2");
}
function chapters(abstract: boolean) {
  return () => (root: WordNode) => {
    let number = 0;
    const blocks: WordNode[] = [];
    function finish() {
      if (number)
        blocks.push({
          type: "element",
          tagName: "div",
          properties: { "data-section-end": `s${number}` },
          children: [],
        });
    }
    for (const block of root.children ?? []) {
      if (isHeading(block, abstract && !blocks.length)) {
        finish();
        numberHeading(block, ++number);
      }
      if (abstract && !number && block.tagName === "p") (block.properties ??= {})["data-abstract"] = "";
      blocks.push(block);
    }
    finish();
    root.children = blocks;
  };
}
export const withAbstract = chapters(true);
export const withoutAbstract = chapters(false);

export type Action = "note" | "discuss" | "branch";
export type SectionDraft = { action: Action; selection: SelectionNote };
export function SectionActions({
  address,
  title,
  open,
}: {
  address: string;
  title: string;
  open: (draft: SectionDraft) => void;
}) {
  const number = address.slice(1);
  function start(action: Action) {
    open({ action, selection: { text: title.slice(0, 1600), passage: address } });
  }
  return (
    <div className="ideas-chapter-tools" role="group" aria-label={`Section ${number}: ${title}`}>
      <button className="link" onClick={() => start("note")}>
        Add a note
      </button>
      <button className="link" onClick={() => start("discuss")}>
        Discuss
      </button>
      <button className="link" onClick={() => start("branch")}>
        Branch
      </button>
    </div>
  );
}
