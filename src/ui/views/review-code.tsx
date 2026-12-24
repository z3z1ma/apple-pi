// Numbered lines the human reads, filters, picks and comments on: a file (Code) or a command's output (Output).
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { StoredEntry } from "../api.ts";
import { entryLine } from "../record-facts.ts";
import {
  useEvidenceMenu,
  menuPoint,
  isMenuKey,
  selectionContainsPoint,
  selectedLines,
  elementOf,
} from "../evidence-menu.tsx";
import type { MenuPoint } from "../context-menu.ts";
import { KEYS } from "../keys.tsx";
import { keyTitle } from "./common.tsx";
import { fileName } from "./file-facts.ts";
import { useLive, useView, useViewFile, within } from "./host.tsx";
import {
  AgentNote,
  contextPick,
  lineMenuActions,
  found,
  Hanging,
  keyOf,
  lineLabel,
  linesOf,
  paint,
  PathName,
  PickActions,
  reveal,
  sentAt,
  Segs,
  useFocus,
  useFrame,
  useReview,
  wordsOf,
  type Comment,
  type Note,
  type Seg,
  type Writing,
} from "./review-lines.tsx";

type Lined = {
  lines: string[];
  painted: Seg[][];
  // Where comments belong, and the reference before L<a>-L<b>.
  source: string;
  prefix: string;
  label: (from: number, to: number) => string;
  name: string;
  head: ReactNode;
  annotations?: Note[] | undefined;
  filter?: string | undefined;
  follow?: boolean | undefined;
};

// A regular expression, or why it is not one.
function patternOf(filter: string | undefined) {
  if (!filter) return null;
  try {
    return new RegExp(filter);
  } catch (error) {
    return (error as Error).message;
  }
}

function editingAt(writing: Writing, comments: Comment[], to: number, n: number): Writing | false {
  return !!writing && (writing.id ? comments.some((c) => c.id === writing.id) && writing : to === n && writing);
}

function SearchStatus({
  jumpTo,
  shown,
  position,
  count,
  find,
}: {
  jumpTo: number | null;
  shown: number[];
  position: number;
  count: number;
  find: (back: boolean) => void;
}) {
  if (jumpTo !== null)
    return shown.includes(jumpTo) ? (
      <button className="link" type="button" onClick={() => find(false)}>
        Go
      </button>
    ) : (
      <span className="rv-fact" role="status">
        No such line
      </span>
    );
  return (
    <>
      <span className="rv-fact" role="status">
        {!count ? "No matches" : position < 0 ? `${count} found` : `${position + 1}/${count}`}
      </span>
      {count > 0 &&
        [true, false].map((back) => {
          const text = back ? "Previous matching line" : "Next matching line";
          return (
            <button
              type="button"
              key={text}
              className="rv-step"
              aria-label={text}
              title={`${text} · ${back ? "Shift+Enter" : "Enter"}`}
              onClick={() => find(back)}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d={back ? "M3 10l5-5 5 5" : "M3 6l5 5 5-5"} />
              </svg>
            </button>
          );
        })}
    </>
  );
}

function Lines({
  lines,
  painted,
  source,
  prefix,
  label: labelOf,
  name,
  head,
  annotations = [],
  filter,
  follow,
}: Lined) {
  const { dir, attach } = useView();
  const [picked, setPicked] = useState<{ anchor: number; head: number } | null>(null);
  const [writing, setWriting] = useState<Writing>(null);
  const menu = useEvidenceMenu();
  const [wrap, setWrap] = useState(false);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState(-1);
  const [atEnd, setAtEnd] = useState(true);
  const { review, drafts, sent, save, remove } = useReview(dir);
  const root = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useFrame(root, bar);
  useEffect(() => menu.close(), [prefix]);
  useEffect(() => setPicked((p) => (p && Math.max(p.anchor, p.head) <= lines.length ? p : null)), [lines.length]);
  useLayoutEffect(() => {
    if (follow && atEnd && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [follow, lines.length]);
  useFocus(review, source, (c) => {
    setPicked({ anchor: c.from, head: c.to });
    requestAnimationFrame(() =>
      root.current?.querySelector(`[data-comment="${c.id}"]`)?.scrollIntoView({ block: "center" }),
    );
  });

  const pattern = patternOf(filter);
  const shown = useMemo(
    () =>
      pattern instanceof RegExp
        ? lines.flatMap((line, i) => (pattern.test(line) ? [i + 1] : []))
        : lines.map((_, i) => i + 1),
    [lines, filter],
  );
  const [from, to] = picked ? [Math.min(picked.anchor, picked.head), Math.max(picked.anchor, picked.head)] : [0, 0];
  const label = labelOf(from, to);
  const ref = `${prefix}L${from}-L${to}`;
  const needle = query.startsWith(":") ? "" : query.toLowerCase();
  const hits = needle ? shown.filter((n) => lines[n - 1]!.toLowerCase().includes(needle)) : [];
  const mine = drafts.filter((c) => c.source === source);
  const replies = annotations.filter((a) => a.re);
  const recorded = sentAt(sent, prefix).flatMap((s) => {
    const span = linesOf(s.fragment);
    return span
      ? [{ id: s.id, ref: s.ref, from: span[0], to: span[1], words: wordsOf(s.body, labelOf(span[0], span[1])) }]
      : [];
  });

  const go = (line: number, extend = false) => {
    setPicked(extend && picked ? { ...picked, head: line } : { anchor: line, head: line });
    setWriting(null);
    reveal(root.current, "[data-head]");
  };
  const step = (delta: number, extend: boolean) => {
    const next = picked ? shown[shown.indexOf(picked.head) + delta] : shown[0];
    if (next !== undefined) go(next, extend);
  };
  const comment = () => picked && setWriting({ text: "" });
  const openLineMenu = (next: { anchor: number; head: number }, sourceElement: HTMLElement, point: MenuPoint) => {
    const [from, to] = [Math.min(next.anchor, next.head), Math.max(next.anchor, next.head)];
    const ref = `${prefix}L${from}-L${to}`;
    setPicked(next);
    setWriting(null);
    menu.open(
      sourceElement,
      point,
      labelOf(from, to),
      lineMenuActions({
        ref,
        text: lines.slice(from - 1, to).join("\n"),
        comment: () => {
          setPicked(next);
          setWriting({ text: "" });
        },
        attach: () => attach(ref),
      }),
    );
  };
  const contextLine = (event: MouseEvent<HTMLElement>, line: number) => {
    if (event.defaultPrevented) return;
    const point = { x: event.clientX, y: event.clientY };
    const next = selectionContainsPoint(point)
      ? selectedLines((node) => {
          const row = elementOf(node)?.closest<HTMLElement>(".d-row[data-line]");
          return row && root.current?.contains(row) ? Number(row.dataset.line) : undefined;
        })
      : contextPick(picked, line);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    openLineMenu(next, event.currentTarget, point);
  };
  const onKey = (event: KeyboardEvent) => {
    if (isMenuKey(event) && picked && event.target === event.currentTarget) {
      event.preventDefault();
      event.stopPropagation();
      const source = root.current?.querySelector<HTMLElement>("[data-head]") ?? (event.currentTarget as HTMLElement);
      openLineMenu(picked, source, menuPoint(source));
      return;
    }
    const act = {
      ArrowDown: () => step(1, event.shiftKey),
      ArrowUp: () => step(-1, event.shiftKey),
      c: comment,
      a: () => picked && attach(ref),
      w: () => setWrap(!wrap),
      "/": () => search.current?.focus(),
      Escape: () => (writing ? setWriting(null) : setPicked(null)),
    }[keyOf(event)];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  };
  const jumpTo = query.startsWith(":") ? Number(query.slice(1)) : null;
  const position = hits.indexOf(hit);
  const find = (back: boolean) => {
    if (jumpTo !== null) {
      if (shown.includes(jumpTo)) {
        scroller.current?.scrollTo({ left: 0 });
        go(jumpTo);
        root.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (!hits.length) return;
    const next = ((position < 0 ? (back ? 0 : -1) : position) + (back ? -1 : 1) + hits.length) % hits.length;
    setHit(hits[next]!);
    go(hits[next]!);
    // A match may be hundreds of columns from the sticky line number.
    reveal(root.current, '.d-row[aria-selected="true"] .hit');
  };
  const onSearch = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (query) setQuery("");
      else root.current?.focus({ preventScroll: true });
    }
    if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    find(event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey));
  };
  const saveAt = (words: string) => {
    if (writing?.id) save({ ...mine.find((c) => c.id === writing.id)!, text: words });
    else save({ source, scope: "", from, to, label, ref, quote: lines.slice(from - 1, to), text: words });
    setWriting(null);
    root.current?.focus();
  };
  const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });

  const pickLine = (n: number, extend: boolean) => {
    if (extend && picked) go(n, true);
    else if (picked?.anchor === n && picked.head === n) setPicked(null);
    else go(n);
  };
  const renderRows = () => {
    const rows: ReactNode[] = [];
    shown.forEach((n, i) => {
      const gap = n - (shown[i - 1] ?? 0) - 1;
      if (gap > 0)
        rows.push(
          <p key={`gap${n}`} className="d-gap">
            {gap} hidden {gap === 1 ? "line" : "lines"}
          </p>,
        );
      const comments = mine.filter((c) => c.to === n);
      const editing = editingAt(writing, comments, to, n);
      rows.push(
        <div key={n} className="d-line">
          <div
            className="d-row"
            aria-selected={n >= from && n <= to}
            data-line={n}
            onPointerDown={(e) => {
              if (e.button === 2) e.preventDefault();
            }}
            onContextMenu={(e) => contextLine(e, n)}
          >
            <button
              className="d-ln"
              aria-label={`line ${n}`}
              aria-pressed={n >= from && n <= to}
              title={`Select line ${n} · Shift-click to extend`}
              data-head={picked?.head === n || undefined}
              onClick={(e) => pickLine(n, e.shiftKey)}
              onKeyDown={(e) => {
                if (!isMenuKey(e)) return;
                e.preventDefault();
                e.stopPropagation();
                openLineMenu(contextPick(picked, n), e.currentTarget, menuPoint(e.currentTarget));
              }}
            >
              {n}
            </button>
            <code className="d-code">
              <Segs segs={found(painted[n - 1] ?? [], lines[n - 1]!, needle)} />
            </code>
          </div>
          <Hanging
            notes={annotations.filter((a) => a.line === n)}
            replies={replies}
            sent={recorded.filter((s) => s.to === n)}
            comments={comments}
            editing={editing}
            label={label}
            onSave={saveAt}
            onCancel={() => (setWriting(null), root.current?.focus())}
            onEdit={(c) => (setPicked({ anchor: c.from, head: c.to }), setWriting({ id: c.id, text: c.text }))}
            onRemove={remove}
          />
        </div>,
      );
    });
    const tail = lines.length - (shown.at(-1) ?? 0);
    if (tail > 0 && shown.length)
      rows.push(
        <p key="tail" className="d-gap">
          {tail} hidden {tail === 1 ? "line" : "lines"}
        </p>,
      );
    return rows;
  };
  const unplaced = replies.filter((note) => !recorded.some((s) => s.ref === note.re));

  const renderBar = () => (
    <figcaption ref={bar} className="rv-bar">
      {head}
      {typeof pattern === "string" ? (
        <span className="rv-fact fail-fact" title={pattern}>
          not a regular expression: /{filter}/
        </span>
      ) : (
        pattern && (
          <span className="rv-fact" title={`filter: ${filter}`}>
            {shown.length} of {lines.length} match /{filter}/
          </span>
        )
      )}
      <span className="rv-tools">
        {follow && !atEnd && (
          <button className="link" onClick={toEnd}>
            end
          </button>
        )}
        <span className="rv-find">
          <input
            ref={search}
            type="search"
            spellCheck={false}
            autoComplete="off"
            value={query}
            placeholder="Find or :line"
            title={keyTitle(KEYS.view.find)}
            aria-label={`Find in ${name}, or :line to go to a line`}
            onChange={(e) => (setQuery(e.target.value), setHit(-1))}
            onKeyDown={onSearch}
          />
          {query && <SearchStatus jumpTo={jumpTo} shown={shown} position={position} count={hits.length} find={find} />}
        </span>
        <button
          className="rv-toggle"
          role="switch"
          aria-checked={wrap}
          title={keyTitle(KEYS.view.wrap)}
          onClick={() => setWrap(!wrap)}
        >
          Wrap
        </button>
      </span>
      {picked && (
        <PickActions
          label={`${from === to ? "Line" : "Lines"} ${lineLabel(from, to)}`}
          onComment={comment}
          onAttach={() => attach(ref)}
        />
      )}
    </figcaption>
  );

  return (
    <figure
      ref={root}
      className={`rv-code${wrap ? " wrap" : ""}${follow ? " follow" : ""}`}
      tabIndex={0}
      data-keys
      onKeyDown={onKey}
      aria-label={`${name}, ${lines.length} lines`}
    >
      {renderBar()}
      <div
        ref={scroller}
        className="d-scroll"
        onScroll={(e) =>
          follow &&
          setAtEnd(e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 1)
        }
      >
        {renderRows()}
        {!shown.length && <p className="rv-empty">{lines.length ? "No match." : "Empty."}</p>}
        {unplaced.map((note, i) => (
          <AgentNote key={i} note={note} where="reply" />
        ))}
      </div>
      {menu.menu}
    </figure>
  );
}

// ---------- a file ----------

export function Code({
  path,
  annotations,
  filter,
  follow,
}: {
  path: string;
  annotations?: Note[] | undefined;
  filter?: string | undefined;
  follow?: boolean | undefined;
}) {
  const { dir } = useView();
  const abs = within(dir, path);
  const file = useViewFile(abs);
  const text = useMemo(() => (file?.ok ? file.text.replace(/\n$/, "") : ""), [file?.text]);
  const lines = useMemo(() => text.split("\n"), [text]);
  const painted = useMemo(() => paint(text, path), [text]);
  if (!file) return null;
  if (!file.ok) return <p className="view-error">{file.text}</p>;
  return (
    <Lines
      lines={lines}
      painted={painted}
      source={abs}
      prefix={`file:${abs}@${file.revision}#`}
      label={(a, b) => `${path.startsWith("/") ? fileName(path) : path}:${lineLabel(a, b)}`}
      name={path}
      head={
        <span className="rv-file-info">
          <PathName path={path} />
          <span className="rv-fact" title={file.revision}>
            {lines.length} {lines.length === 1 ? "line" : "lines"}
          </span>
        </span>
      }
      annotations={annotations}
      filter={filter}
      follow={follow}
    />
  );
}

// ---------- a command's output ----------

type Found = { error: string } | StoredEntry[];

export function CommandOutput({
  agent,
  command,
  filter,
}: {
  agent: string;
  command: number;
  filter?: string | undefined;
}) {
  const { live } = useView();
  const entries = useLive<Found>(
    () => live.read.entries(agent).catch((error: Error) => ({ error: error.message })),
    `entries:${agent}`,
  );
  if (!entries) return null;
  if ("error" in entries) return <p className="view-error">{entries.error}</p>;
  const result = entries.find(
    (e) => (e.entry as any).message?.role === "toolResult" && (e.entry as any).message.details?.command === command,
  );
  if (!result)
    return (
      <p className="view-error">
        {agent} has no recorded command {command}.
      </p>
    );
  return <RecordedOutput entries={entries} result={result} agent={agent} command={command} filter={filter} />;
}

function RecordedOutput({
  entries,
  result,
  agent,
  command,
  filter,
}: {
  entries: StoredEntry[];
  result: StoredEntry;
  agent: string;
  command: number;
  filter: string | undefined;
}) {
  const { open } = useView();
  const message = (result.entry as any).message;
  const details = message.details as { stdout: string; stderr: string; exitCode: number | null; state: string };
  const callOf = (e: StoredEntry) =>
    [(e.entry as any).message?.content].flat().find((b) => b?.type === "toolCall" && b.id === message.toolCallId);
  const caller = entries.find(callOf);
  const call = caller && callOf(caller);
  const entry = result.entry.id;
  const end = {
    ok: details.exitCode === 0,
    label: details.exitCode === null ? details.state : `exit ${details.exitCode}`,
  };
  const stream = (kind: "stdout" | "stderr") => {
    const lines = details[kind].replace(/\n$/, "").split("\n");
    return (
      <Lines
        key={kind}
        lines={lines}
        painted={lines.map((line) => (line ? [{ text: line, cls: "" }] : []))}
        source={`entry:${agent}/${entry}#${kind}`}
        prefix={`entry:${agent}/${entry}#${kind}:`}
        label={(a, b) => `${agent} command ${command} · ${kind} ${lineLabel(a, b)}`}
        name={`${kind} of command ${command}`}
        head={<span className="rv-src">{kind}</span>}
        filter={filter}
      />
    );
  };
  const renderCaption = () => (
    <figcaption className="tool-line">
      <span className="dot" />
      <span className="verb">Ran</span>
      <code className="cmd">{call?.arguments?.command ?? `command ${command}`}</code>
      <span className={`exit${end.ok ? "" : " bad"}`}>{end.label}</span>
      {call?.arguments?.command != null && <span>command {command}</span>}
      <button
        className="link"
        title={caller && entryLine(caller)}
        onClick={() => open(`entry:${agent}/${caller?.entry.id ?? entry}`)}
      >
        {agent} #{(caller ?? result).seq}
      </button>
    </figcaption>
  );
  return (
    <figure className="rv-output">
      {renderCaption()}
      {details.stdout && stream("stdout")}
      {details.stderr && stream("stderr")}
      {!details.stdout && !details.stderr && <p className="rv-empty">No output.</p>}
    </figure>
  );
}
