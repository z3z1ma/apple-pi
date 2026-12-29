import { replies } from "./api.ts";
import { canvasPng } from "./canvas-art.tsx";
import { hasCanvasDraft, listCanvases, readCanvas } from "./canvas-sync.ts";
import { listIdeas, readIdea } from "./idea-api.ts";
import { localTabs } from "./workspace-buffers.ts";
import { pane } from "./pane.ts";

// A choice is private. Only the newly constructed file crosses into the draft.
// Never resolve references embedded in an answer, source file or idea.
export type Clip = { file: File; text?: string; note?: string };
export type Choice = { title: string; detail: string; open: () => Promise<Clip> };
export type Page = { items: Choice[]; next?: number | undefined };
export const sources = {
  Canvas: "Saved diagrams · PNG only",
  Codebase: "Open text tabs · select an excerpt",
  Replies: "Reply text only",
  Ideas: "Published ideas · title and Markdown only",
};
export type Source = keyof typeof sources;
export function textClip(name: string, text: string): Clip {
  if (!text.isWellFormed()) throw Error("Invalid text");
  return { text, file: new File([text], name, { type: "text/plain" }) };
}
async function diagrams(): Promise<Page> {
  const boards = await listCanvases();
  return {
    items: boards.map(({ id, title, revision, author }) => ({
      title,
      detail: `v${revision} · ${author}${hasCanvasDraft(id) ? " · Local edits not included" : ""}`,
      async open() {
        const snapshot = await readCanvas(id, revision);
        if (snapshot.revision !== revision || snapshot.id !== id) throw Error("Canvas revision changed");
        const { items } = snapshot.document;
        if (!items.length) return { file: new File([], "canvas.png"), note: "This canvas is blank." };
        let clipped = false;
        const image = await canvasPng(items, undefined, (ids) => {
          clipped = ids.length > 0;
        });
        return {
          file: new File([image], "canvas.png", { type: "image/png" }),
          note: clipped ? "Some labels are cut short in this image." : "All saved items · no editable layers",
        };
      },
    })),
  };
}
function excerpts(): Page {
  return {
    items: (pane?.localTabs ?? localTabs)().map(({ root, path, split, text, dirty }) => ({
      title: path,
      detail: `${root.split("/").at(-1)} · ${split ? "Split" : "Main"}${dirty ? " · Unsaved edits" : ""}`,
      open: async () => textClip("code-excerpt.txt", text),
    })),
  };
}
async function findings(agent: string, before?: number): Promise<Page> {
  if (!agent) return { items: [] };
  const { items, hasMore } = await replies(agent, before);
  return {
    items: items.map(({ seq, at, body }) => ({
      title: body,
      detail: `#${seq} · ${new Date(at).toLocaleString()}`,
      open: async () => textClip("agent-reply.txt", body),
    })),
    next: hasMore ? items.at(-1)?.seq : undefined,
  };
}
async function editions(query: string, offset = 0): Promise<Page> {
  const { ideas, nextOffset } = await listIdeas({ query, offset });
  return {
    items: ideas.map(({ ref, title, revision, author }) => ({
      title,
      detail: `r${revision} · ${author ?? "Human"}`,
      async open() {
        const { edition } = await readIdea(ref);
        if (edition.ref !== ref) throw Error("Idea revision changed");
        return textClip("idea.txt", `${edition.title}\n\n${edition.markdown}`);
      },
    })),
    next: nextOffset ?? undefined,
  };
}
export async function choices(source: Source, agent: string, query: string, before?: number): Promise<Page> {
  switch (source) {
    case "Canvas":
      return diagrams();
    case "Codebase":
      return excerpts();
    case "Replies":
      return findings(agent, before);
    case "Ideas":
      return editions(query, before);
  }
}
