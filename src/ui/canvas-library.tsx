import { useEffect, useRef, useState } from "react";
import { canvasBounds, expand } from "../core/canvas-geometry.ts";
import { parseDiagram, type CanvasSummary, type Diagram } from "../core/canvas.ts";
import { CanvasArt } from "./canvas-art.tsx";
import { createCanvas, hasCanvasDraft, listCanvases } from "./canvas-sync.ts";
import { starters } from "./canvas-starters.ts";
import { go, paths } from "./route.ts";
import { When } from "./time.tsx";

function Miniature({ diagram }: { diagram: Diagram }) {
  const { items } = diagram;
  if (!items.length)
    return (
      <span className="cv-blank" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 32 32">
          <path stroke="currentColor" strokeWidth="1.5" d="M16 4v24M4 16h24" />
        </svg>
      </span>
    );
  const { x, y, w, h } = expand(canvasBounds(items), 30);
  return (
    <svg aria-hidden="true" viewBox={`${x} ${y} ${w} ${h}`}>
      <CanvasArt items={items} zoom={1} />
    </svg>
  );
}

function emptyLibrary(query: string, archived: boolean) {
  if (query) return "No matches";
  return archived ? "Nothing archived." : "New canvases you or an agent create will appear here.";
}
function Catalog({ archived }: { archived: boolean }) {
  const [boards, set] = useState<CanvasSummary[]>();
  const [error, fail] = useState("");
  const [query, search] = useState("");
  useEffect(() => {
    let current = true,
      timer: number;
    async function read() {
      try {
        const list = await listCanvases(archived);
        if (current) {
          set(list);
          fail("");
        }
      } catch (e) {
        if (current) fail((e as Error).message);
      }
      if (current) timer = window.setTimeout(read, 3000);
    }
    void read();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [archived]);
  const shown = boards?.filter((b) => `${b.title} ${b.author}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!!boards?.length && (
        <input
          className="cv-filter"
          aria-label="Find a canvas"
          placeholder="Filter by title or author"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      {shown?.map((board) => (
        <button key={board.id} className="cv-listing" onClick={() => go(paths.canvas(board.id))}>
          <strong>{board.title}</strong>
          {hasCanvasDraft(board.id) && <span className="cv-warn">Local edits</span>}
          <span>{board.author}</span>
          <span>v{board.revision}</span>
          <When at={board.updatedAt} />
        </button>
      ))}
      {shown?.length === 0 && <p>{emptyLibrary(query, archived)}</p>}
      {!boards && !error && <p>Loading…</p>}
    </>
  );
}

export function CanvasLibrary() {
  const [archived, archive] = useState(false);
  const [error, fail] = useState("");
  const [creating, set] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function create(source: Diagram | File) {
    set(true);
    fail("");
    try {
      if (source instanceof File && source.size > 16 * 1024 * 1024) throw new Error("Choose a JSON file under 16 MiB.");
      const diagram = source instanceof File ? parseDiagram(JSON.parse(await source.text())) : source;
      const result = await createCanvas(diagram);
      if (alive.current) go(paths.canvas(result.id));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      set(false);
    }
  }
  return (
    <section className="cv-library" aria-label="Canvas library">
      <div>
        <header>
          <h1>Canvas</h1>
          <input
            hidden
            type="file"
            ref={file}
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void create(f);
              e.target.value = "";
            }}
          />
          <button className="btn" disabled={creating} onClick={() => file.current?.click()}>
            Import JSON
          </button>
        </header>
        <div className="cv-samples">
          {starters.map((diagram) => (
            <button key={diagram.title} disabled={creating} onClick={() => void create(diagram)}>
              <span>
                <Miniature diagram={diagram} />
              </span>
              {diagram.items.length ? diagram.title : "Blank canvas"}
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="cv-recents">
          <header>
            <h2>{archived ? "Archived" : "Recent canvases"}</h2>
            <button className="link" onClick={() => archive(!archived)}>
              {archived ? "Show recent" : "View archive"}
            </button>
          </header>
          <Catalog key={String(archived)} archived={archived} />
        </div>
      </div>
    </section>
  );
}
