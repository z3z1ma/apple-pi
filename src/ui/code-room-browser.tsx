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
  const [open, show] = useState(false);
  const [page, move] = useState<Page>({ query: "", offset: 0 });
  const close = () => dialog.current?.close();
  const unsaved = client.doc?.view.files.filter((f) => !f.saved) ?? [];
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
        <section>
          <input
            ref={search}
            type="search"
            aria-label="Search paths"
            placeholder="Search paths…"
            maxLength={4096}
            value={page.query}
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
          <p>
            Tracked paths at session start. Only text files up to 128K UTF-16 units with consistent line endings can
            open. If all 128 drafts are in use, ask the host to save an inactive one.
          </p>
        </section>
        {open && <Results key={JSON.stringify(page)} client={client} page={page} move={move} close={close} />}
      </dialog>
    </>
  );
}
