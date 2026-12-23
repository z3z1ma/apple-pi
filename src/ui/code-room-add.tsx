import { useEffect, useState } from "react";
import type { FilePin, RoomAction } from "../core/code-room.ts";
import { codeLimit } from "../core/shared-edit.ts";
import { codebaseFile, codebaseSearch } from "./api.ts";

async function pin(root: string, path: string, signal: AbortSignal): Promise<FilePin> {
  const file = await codebaseFile(root, path, signal);
  if (!file.identity || file.path !== path || file.text.replace(/\r\n/g, "\n").length > codeLimit)
    throw new Error("Choose a saved text file up to 128K characters.");
  return { root, path, identity: file.identity, revision: file.revision };
}

function FileReview({
  root,
  path,
  act,
  back,
}: {
  root: string;
  path: string;
  act: (action: RoomAction) => Promise<void>;
  back: () => void;
}) {
  const [file, set] = useState<FilePin>();
  const [error, fail] = useState("");
  useEffect(() => {
    const request = new AbortController();
    void pin(root, path, request.signal).then(
      (result) => {
        if (!request.signal.aborted) set(result);
      },
      (e) => {
        if (!request.signal.aborted) fail(String(e));
      },
    );
    return () => request.abort();
  }, [root, path]);
  return (
    <div className="room-disclosure">
      <code>
        <bdi>{path}</bdi>
      </code>
      <p>
        Share the saved version on disk, not unsaved local edits. Everyone in the session and their authorized agents
        can read and edit this draft.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="room-actions">
        <button className="btn small" onClick={back}>
          Choose another
        </button>
        <button className="btn primary" disabled={!file} onClick={() => file && act({ type: "add", path, file })}>
          {file || error ? "Add file" : "Checking file…"}
        </button>
      </div>
    </div>
  );
}

function useSearch(root: string, query: string, selected: string) {
  const [results, set] = useState<{ query: string; paths: string[]; error?: string }>();
  useEffect(() => {
    if (!query || selected) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void codebaseSearch(root, query, request.signal).then(
        ({ paths }) => {
          if (!request.signal.aborted) set({ query, paths });
        },
        (e) => {
          if (!request.signal.aborted) set({ query, paths: [], error: String(e) });
        },
      );
    }, 140);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [root, query, selected]);
  return results?.query === query ? results : undefined;
}

function status(query: string, paths: string[] | undefined) {
  if (!paths) return "Searching…";
  if (!paths.length) return query ? "No other files found." : "Search this project by file name or path.";
  return query ? "Select a file to review" : "Saved tabs";
}

export function AddFile({
  root,
  files,
  available,
  act,
}: {
  root: string;
  files: string[];
  available: string[];
  act: (action: RoomAction) => Promise<void>;
}) {
  const [query, search] = useState("");
  const [selection, pick] = useState("");
  const selected = files.includes(selection) ? "" : selection;
  const results = useSearch(root, query, selected);
  if (files.length >= 16) return <p>This session has reached the 16-file limit.</p>;
  if (selected) return <FileReview key={selected} root={root} path={selected} act={act} back={() => pick("")} />;
  const result = query ? results : { query, paths: available };
  const paths = result?.paths.filter((path) => !files.includes(path));
  return (
    <div className="room-disclosure">
      <input
        type="text"
        maxLength={512}
        aria-label="Find a file to share"
        placeholder="Find a file to share…"
        value={query}
        onChange={(event) => search(event.currentTarget.value)}
      />
      {result?.error ? <p role="alert">{result.error}</p> : <p role="status">{status(query, paths)}</p>}
      {!!paths?.length && (
        <div className="room-scope room-add-options">
          {paths.map((path) => (
            <button key={path} onClick={() => pick(path)}>
              <code>
                <bdi>{path}</bdi>
              </code>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
