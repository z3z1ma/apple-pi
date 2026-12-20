import { useEffect, useRef, useState } from "react";
import { roomPageSize } from "../core/code-room.ts";
import { postRoom, type RoomClient } from "./code-room-client.ts";

type Page = { query: string; offset: number };
type Catalog = { paths: string[]; total: number };

function Results({
  client,
  page,
  move,
  close,
}: {
  client: RoomClient;
  page: Page;
  move: (page: Page) => void;
  close: () => void;
}) {
  const [catalog, show] = useState<Catalog>();
  const [attempt, retry] = useState(0);
  const [error, fail] = useState("");
  const { query, offset } = page;
  useEffect(() => {
    let active = true;
    const timer = setTimeout(
      () => {
        void postRoom<Catalog>({ type: "browse", ...client.scope, query, offset }).then(
          (result) => {
            if (active) show(result);
          },
          (reason) => {
            if (active) fail(String(reason));
          },
        );
      },
      query ? 160 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, query, offset, attempt]);
  if (error)
    return (
      <footer role="alert">
        {error}{" "}
        <button
          className="btn small"
          onClick={() => {
            fail("");
            retry(attempt + 1);
          }}
        >
          Retry
        </button>
      </footer>
    );
  if (!catalog) return <footer role="status">Loading paths…</footer>;
  const end = offset + catalog.paths.length;
  return (
    <>
      <div className="room-control-body">
        {catalog.paths.map((path) => (
          <button
            key={path}
            className="room-path"
            aria-current={client.doc?.view.path === path}
            disabled={client.blocked}
            onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const row = e.currentTarget;
              const next =
                e.key === "ArrowDown"
                  ? row.nextElementSibling
                  : (row.previousElementSibling ?? row.closest(".room-browser")?.querySelector("input"));
              if (next instanceof HTMLElement) next.focus();
            }}
            onClick={() => {
              client.select(path);
              close();
            }}
          >
            <bdi>{path}</bdi>
          </button>
        ))}
      </div>
      <footer className="room-control-row">
        <span role="status" className="room-control-item">
          {catalog.total ? `${offset + 1}–${end} of ${catalog.total}` : "No matching paths"}
        </span>
        <button className="btn small" disabled={!offset} onClick={() => move({ query, offset: offset - roomPageSize })}>
          Previous
        </button>
        <button className="btn small" disabled={end >= catalog.total} onClick={() => move({ query, offset: end })}>
          Next
        </button>
      </footer>
    </>
  );
}

export function RepositoryBrowser({ client }: { client: RoomClient }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  function firstPath() {
    return search.current?.closest(".room-browser")?.querySelector<HTMLButtonElement>(".room-path:enabled");
  }
  const [open, show] = useState(false);
  const [page, move] = useState<Page>({ query: "", offset: 0 });
  const close = () => dialog.current?.close();
  const unsaved = client.doc?.view.files.filter((f) => !f.saved) ?? [];
  const inline = !client.doc?.view.path;
  const picker = (
    <>
      <section>
        <input
          ref={search}
          type="search"
          aria-label="Search paths"
          placeholder="Search shared paths…"
          maxLength={4096}
          value={page.query}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") firstPath()?.click();
            else if (e.key === "ArrowDown") firstPath()?.focus();
            else return;
            e.preventDefault();
          }}
          onChange={(e) => move({ query: e.currentTarget.value, offset: 0 })}
        />
        {unsaved.length > 0 && (
          <select
            aria-label="Unsaved drafts"
            value=""
            disabled={client.blocked}
            onChange={(e) => {
              client.select(e.currentTarget.value);
              close();
            }}
          >
            <option value="" disabled>
              Unsaved drafts ({unsaved.length})…
            </option>
            {unsaved.map((f) => (
              <option key={f.path} value={f.path}>
                {f.path}
              </option>
            ))}
          </select>
        )}
        <p>Search tracked files by name or path. Press Enter to open the first match.</p>
      </section>
      {(inline || open) && <Results key={JSON.stringify(page)} client={client} page={page} move={move} close={close} />}
    </>
  );
  if (inline)
    return (
      <div className="room-controls room-browser room-landing" role="region" aria-label="Browse repository">
        <header>
          <h2>Open a shared file</h2>
        </header>
        {picker}
      </div>
    );
  return (
    <>
      <button
        className="btn small"
        aria-haspopup="dialog"
        onClick={() => {
          show(true);
          dialog.current?.showModal();
          search.current?.focus();
          search.current?.select();
        }}
      >
        Browse repository
      </button>
      <dialog
        ref={dialog}
        aria-label="Browse repository"
        className="room-controls room-browser"
        onClose={() => show(false)}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <header>
          <h2>Browse repository</h2>
          <button className="btn small" onClick={close}>
            Close
          </button>
        </header>
        {picker}
      </dialog>
    </>
  );
}
