import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AgentPicker } from "./agent-picker.tsx";
import { localOwner } from "./identity.ts";
import { SharedHost } from "./pane.ts";
import { choices, sources, textClip, type Source, type Choice, type Clip, type Page } from "./local-clip.ts";
import "./context-finder.css";
import "./local-clip-picker.css";

type Props = { onAdd: (file: File) => void; onClose: () => void };
function empty(source: Source, query: string) {
  if (query) return "No matches.";
  if (source === "Codebase") return "Open a text file in Codebase first.";
  return `No ${source === "Canvas" ? "saved canvases" : source.toLowerCase()} yet.`;
}
function usePage(source: Source, agent: string, remoteQuery: string) {
  const [loaded, setLoaded] = useState<Page>({ items: [] });
  const [failed, fail] = useState(false);
  const [pending, wait] = useState(true);
  useEffect(() => {
    if (!pending) return;
    let current = true;
    const timer = setTimeout(
      () => {
        void choices(source, agent, remoteQuery, loaded.next).then(
          (page) => {
            if (!current) return;
            setLoaded({ items: [...loaded.items, ...page.items], next: page.next });
            wait(false);
          },
          () => {
            if (current) {
              fail(true);
              wait(false);
            }
          },
        );
      },
      remoteQuery ? 150 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [source, agent, remoteQuery, pending, loaded]);

  function more() {
    fail(false);
    wait(true);
  }
  return { loaded, pending, failed, more, canLoad: failed || loaded.next !== undefined, settled: !pending && !failed };
}
function Results({
  source,
  agent,
  query,
  choose,
}: {
  source: Source;
  agent: string;
  query: string;
  choose: (choice: Choice) => void;
}) {
  const remoteQuery = source === "Ideas" ? query : "";
  const { loaded, pending, failed, more, canLoad, settled } = usePage(source, agent, remoteQuery);
  const items = loaded.items.filter(
    (row) => remoteQuery || !query || `${row.title} ${row.detail}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <>
      {items.map((row, i) => (
        <button key={i} type="button" className="clip-row" onClick={() => choose(row)}>
          <span className="finder-snippet">{row.title}</span>
          <span className="finder-source">{row.detail}</span>
        </button>
      ))}
      {pending && <p role="status">Loading…</p>}
      {failed && <p role="alert">Could not load {source}.</p>}
      {!items.length && settled && <p>{empty(source, query)}</p>}
      {canLoad && (
        <button type="button" className="btn" disabled={pending} onClick={more}>
          {failed ? "Retry" : "Load more"}
        </button>
      )}
    </>
  );
}

function Browse({
  source,
  change,
  choose,
}: {
  source: Source;
  change: (value: Source) => void;
  choose: (value: Choice) => void;
}) {
  const host = useContext(SharedHost);
  const [state] = useState(host?.state);
  const [query, filter] = useState("");
  const [agent, pick] = useState("");
  const search = query.trim();
  const needAgent = source === "Replies" && !agent;
  return (
    <>
      <div className="clip-sources" role="group" aria-label="Workspace source">
        {(Object.keys(sources) as Source[]).map((key) => (
          <button
            className="btn"
            type="button"
            key={key}
            aria-pressed={source === key}
            onClick={() => {
              change(key);
              filter("");
            }}
          >
            {key === "Replies" ? "Agent replies" : key}
          </button>
        ))}
      </div>
      <div className="finder-meta clip-filter">
        {source === "Replies" && (
          <AgentPicker
            roster
            state={state}
            label="Choose agent"
            selected={agent}
            onSelect={(id) => {
              filter("");
              pick(id);
            }}
          />
        )}
        <input
          role="searchbox"
          type="text"
          aria-label={`Filter ${source}`}
          placeholder={source === "Ideas" ? "Search ideas or authors…" : "Filter by text…"}
          value={query}
          maxLength={256}
          autoComplete="off"
          spellCheck={false}
          disabled={needAgent}
          onChange={(e) => filter(e.target.value)}
        />
      </div>
      <div className="finder-scroll" key={source + agent}>
        {needAgent ? (
          <p>Choose an agent to see earlier replies. Only the reply text is copied.</p>
        ) : (
          <Results
            key={source === "Ideas" ? search : agent}
            source={source}
            query={search}
            agent={agent}
            choose={choose}
          />
        )}
      </div>
      <footer>{sources[source]} · No live access</footer>
    </>
  );
}

// Textarea offsets count CRLF as one character. Recover the original bytes,
// including line endings, instead of serializing the browser's normalized value.
function excerpt(text: string, start: number, end: number) {
  let from = start,
    to = end;
  for (const match of text.matchAll(/\r\n/g)) {
    if (match.index >= to) break;
    if (match.index < from) from++;
    to++;
  }
  return text.slice(from, to);
}
type Add = Props["onAdd"];
function Details({ file, note }: { file: File; note: string }) {
  return (
    <div>
      <bdi>{file.name}</bdi> · {file.size.toLocaleString()} bytes<p>{note}</p>
    </div>
  );
}
function ImageReview({ clip, onAdd }: { clip: Clip; onAdd: Add }) {
  const [image, setImage] = useState("");
  const [ready, load] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [failed, fail] = useState(false);
  useEffect(() => {
    const url = URL.createObjectURL(clip.file);
    setImage(url);
    return () => URL.revokeObjectURL(url);
  }, [clip]);
  if (failed)
    return (
      <div className="finder-preview">
        <p role="alert">Could not load the image.</p>
      </div>
    );
  return (
    <>
      <div className="finder-preview" tabIndex={0}>
        {image && (
          <button
            type="button"
            className="clip-image"
            aria-label={zoom ? "Fit image" : "View full size"}
            onClick={() => setZoom(!zoom)}
            data-zoom={zoom}
          >
            <img src={image} alt="Canvas snapshot" onLoad={() => load(true)} onError={() => fail(true)} />
          </button>
        )}
      </div>
      <footer>
        <Details file={clip.file} note={clip.note ?? ""} />
        <button type="button" className="btn primary" disabled={!ready} onClick={() => onAdd(clip.file)}>
          Add to draft
        </button>
      </footer>
    </>
  );
}
function TextReview({ clip, code, onAdd }: { clip: Clip; code: boolean; onAdd: Add }) {
  const [part, preview] = useState<Clip>();
  const [selected, select] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current!;
    el.focus();
    const update = () => select(el.selectionEnd > el.selectionStart);
    el.addEventListener("selectionchange", update);
    el.addEventListener("select", update);
    return () => {
      el.removeEventListener("selectionchange", update);
      el.removeEventListener("select", update);
    };
  }, [part]);
  const shown = part ?? clip;
  const selecting = code && !part;
  function excerptOnly() {
    const { selectionStart, selectionEnd } = field.current!;
    if (selectionEnd <= selectionStart) return;
    preview(textClip(clip.file.name, excerpt(clip.text!, selectionStart, selectionEnd)));
    select(false);
  }
  return (
    <>
      <div className="finder-preview">
        <textarea
          ref={field}
          key={String(!!part)}
          readOnly
          aria-label={selecting ? "Select code to copy" : "Text to copy"}
          defaultValue={shown.text}
          spellCheck={false}
        />
      </div>
      <footer>
        {selecting ? (
          <div>Select the code to include.</div>
        ) : (
          <Details file={shown.file} note="Check for private paths and secrets." />
        )}
        {part ? (
          <button
            className="link"
            type="button"
            onClick={() => {
              select(false);
              preview(undefined);
            }}
          >
            Reset
          </button>
        ) : (
          <button type="button" className="btn" disabled={!selected} onClick={excerptOnly}>
            Preview selection
          </button>
        )}
        {!selecting && (
          <button type="button" className="btn primary" disabled={!part && selected} onClick={() => onAdd(shown.file)}>
            {part ? "Add to draft" : "Add full text"}
          </button>
        )}
      </footer>
    </>
  );
}
function OpenChoice({ choice, code, onAdd }: { choice: Choice; code: boolean; onAdd: Props["onAdd"] }) {
  const [clip, set] = useState<Clip>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let current = true;
    void choice.open().then(
      (value) => {
        if (current) set(value);
      },
      () => {
        if (current) fail(true);
      },
    );
    return () => {
      current = false;
    };
  }, [choice]);
  if (!clip)
    return (
      <div className="finder-preview" role="status">
        {failed ? "Could not prepare this copy. Go back and try again." : "Preparing preview…"}
      </div>
    );
  if (!clip.file.size)
    return (
      <div className="finder-preview">
        <p role="alert">{clip.note ?? "No text to copy."}</p>
      </div>
    );
  return clip.text === undefined ? (
    <ImageReview clip={clip} onAdd={onAdd} />
  ) : (
    <TextReview clip={clip} code={code} onAdd={onAdd} />
  );
}
function Picker({ onClose, onAdd }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [source, change] = useState<Source>("Canvas");
  const [choice, choose] = useState<Choice>();
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);
  useLayoutEffect(() => {
    if (choice) dialog.current?.querySelector<HTMLButtonElement>(".finder-meta button.link")?.focus();
    else previous.current?.focus({ preventScroll: true });
  }, [choice]);
  return (
    <dialog
      className="context-finder local-clip"
      ref={dialog}
      aria-label="From workspace"
      onClose={onClose}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        if (choice) {
          e.preventDefault();
          choose(undefined);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <header>
        <h2>{choice ? "Review copy" : "From workspace"}</h2>
        <button type="button" className="link" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </header>
      <div className="clip-browser" hidden={!!choice}>
        <Browse
          source={source}
          change={change}
          choose={(item) => {
            previous.current = document.activeElement as HTMLElement;
            choose(item);
          }}
        />
      </div>
      {choice && (
        <>
          <div className="finder-meta">
            <button type="button" className="link" onClick={() => choose(undefined)}>
              ← Back
            </button>
            <span>
              {source === "Replies" ? "Agent reply" : choice.title} · {choice.detail}
            </span>
          </div>
          <OpenChoice
            choice={choice}
            code={source === "Codebase"}
            onAdd={(file) => {
              onAdd(file);
              dialog.current?.close();
            }}
          />
        </>
      )}
    </dialog>
  );
}
export function LocalClipPicker(props: Props) {
  return localOwner() ? createPortal(<Picker {...props} />, document.body) : null;
}
