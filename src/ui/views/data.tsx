import {
  Children,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { data as schemas } from "../../instruments/components/data.ts";
import {
  DataFilter,
  field,
  formatted,
  useIsRef,
  Pending,
  proposes,
  RefButton,
  rowKeys,
  StatusMark,
  useCarried,
  useSelection,
  useWidth,
  type Format,
} from "./common.tsx";
import { does, useAgents, useView, type Act } from "./host.tsx";
import { useHeld } from "./layout.tsx";
import { matrix } from "./matrix.tsx";
import { Spark } from "./plot.tsx";
import type { z } from "zod";
import type { Renderers, ViewProps } from "./registry.tsx";
import { useBoundedRows } from "./window.ts";

type Value = string | number | boolean | null;
type Editor = "text" | "number" | "check" | string[];
type Column = {
  compact?: boolean;
  typedKey?: boolean;
  label: string;
  field?: string | undefined;
  format?: Format | undefined;
  edit?: Editor | undefined;
};
type Change = { row: Value; column: string; from: Value; to: Value; act?: Act };
const Columns = createContext<Column[]>([]);

// Facts sit in columns as wide as their widest value; words take the rest of the row.
const fits = (c: Column) =>
  c.compact || (c.format && c.format !== "ref") || c.edit === "check" || Array.isArray(c.edit);
const searchable = (value: Value | undefined, c: Column) =>
  c.typedKey ? JSON.stringify(value ?? null) : formatted(value, c.format);
const printed = (value: Value | undefined, c: Column) =>
  c.edit === "check" ? (value ? "yes" : "no") : formatted(value, c.format);

// Display formats round for scanning. The review and draft must retain the actual edit.
const reviewed = (value: Value, c: Column) => {
  if (typeof value === "string" || value === null) return JSON.stringify(value);
  if (typeof value !== "number" || c.edit !== "number") return printed(value, c);
  return !c.format || c.format === "number" ? String(value) : `${value} (${printed(value, c)})`;
};

const numbers = (value: unknown): (number | null)[] => {
  const list = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(list) || list.some((v) => v !== null && typeof v !== "number"))
    throw new Error(`a spark cell holds a list of numbers, not ${JSON.stringify(value)}`);
  return list;
};

function Shown({ value, format }: { value: Value | undefined; format: Format | undefined }) {
  const isRef = useIsRef();
  const agent = useAgents()(format ? null : value);
  if (format === "status" && typeof value === "string") return <StatusMark status={value} />;
  if (format === "ref" && isRef(value)) return <RefButton value={value} />;
  if (format === "spark") return <Spark values={numbers(value)} />;
  if (agent)
    return (
      <span className="cell-text cell-agent" style={agent.style}>
        {agent.mark}
        {String(value)}
      </span>
    );
  const text = formatted(value, format);
  return (
    <span className="cell-text" title={text.length > 24 ? text : undefined}>
      {text}
    </span>
  );
}

const Cell = ({ value, column }: { value: Value | undefined; column: Column }) => (
  <td
    data-label={column.label}
    data-format={column.format}
    data-fit={fits(column) || undefined}
    title={column.format === "time" && value ? String(value) : undefined}
  >
    {column.typedKey ? (
      <span className="cell-text">{JSON.stringify(value ?? null)}</span>
    ) : (
      <Shown value={value} format={column.format} />
    )}
  </td>
);

const stop = {
  onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
  onKeyDown: (e: { stopPropagation: () => void }) => e.stopPropagation(),
};

function choiceControl(now: Value, column: Column, onChange: (to: Value) => void) {
  if (column.edit === "check")
    return (
      <input
        type="checkbox"
        aria-label={column.label}
        checked={!!now}
        onChange={(e) => onChange(e.target.checked)}
        {...stop}
      />
    );
  if (Array.isArray(column.edit)) {
    const options = now === null || column.edit.includes(String(now)) ? column.edit : [String(now), ...column.edit];
    return (
      <select
        aria-label={column.label}
        value={now === null ? "" : String(now)}
        onChange={(e) => onChange(e.target.value)}
        {...stop}
      >
        {now === null && <option value="">—</option>}
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  }
  return null;
}

function EditControl({ now, column, onChange }: { now: Value; column: Column; onChange: (to: Value) => void }) {
  const [editing, setEditing] = useState<"clean" | "dirty" | "invalid" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (editing || !restore.current) return;
    restore.current = false;
    button.current?.focus({ preventScroll: true });
  }, [editing]);
  const choice = choiceControl(now, column, onChange);
  if (choice) return choice;
  if (editing) {
    const numeric = column.edit === "number";
    const commit = (input: HTMLInputElement, refocus: boolean) => {
      // A partial number like “2e” has an empty value, just like an intentional clear.
      if (!input.validity.valid) return setEditing("invalid");
      restore.current = refocus;
      setEditing(null);
      if (editing === "clean") return;
      onChange(input.value.trim() === "" ? null : numeric ? input.valueAsNumber : input.value);
    };
    return (
      <div className="cell-field" onClick={stop.onClick}>
        <input
          autoFocus
          type={numeric ? "number" : "text"}
          step={numeric ? "any" : undefined}
          aria-label={column.label}
          aria-invalid={editing === "invalid"}
          defaultValue={now === null ? "" : String(now)}
          onInput={() => setEditing("dirty")}
          onBlur={(e) => commit(e.currentTarget, false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            e.preventDefault();
            if (e.key === "Enter") return commit(e.currentTarget, true);
            restore.current = true;
            setEditing(null);
          }}
        />
        {editing === "invalid" && <span role="alert">Invalid number</span>}
      </div>
    );
  }
  return (
    <button
      type="button"
      ref={button}
      className="cell-edit"
      aria-label={`Edit ${column.label}: ${printed(now, column)}`}
      onClick={(e) => {
        e.stopPropagation();
        setEditing("clean");
      }}
      onKeyDown={stop.onKeyDown}
    >
      {printed(now, column)}
    </button>
  );
}

function EditCell({
  value,
  column,
  change,
  editable,
  onChange,
}: {
  value: Value | undefined;
  column: Column;
  change: Change | undefined;
  editable: boolean;
  onChange: (to: Value) => void;
}) {
  if (!editable)
    return (
      <td
        data-label={column.label}
        data-format={column.format}
        data-fit={fits(column) || undefined}
        title="Read-only: editing requires a unique row key and column label."
      >
        <span className="cell-text">{printed(value ?? null, column)}</span>
      </td>
    );
  return (
    <td
      data-label={column.label}
      data-format={column.format}
      data-fit={fits(column) || undefined}
      data-edit=""
      data-pending={change ? "" : undefined}
      title={change ? `was ${printed(change.from, column)}` : undefined}
    >
      <EditControl now={change ? change.to : (value ?? null)} column={column} onChange={onChange} />
    </td>
  );
}

const natural = new Intl.Collator(undefined, { numeric: true });
const order = (a: Value | undefined, b: Value | undefined, down: boolean) =>
  a == null || b == null
    ? Number(a == null) - Number(b == null)
    : (down ? -1 : 1) *
      (typeof a === "number" && typeof b === "number" ? a - b : natural.compare(String(a), String(b)));

type TableProps = z.infer<typeof schemas.Table.props>;
type TableRow = NonNullable<TableProps["rows"]>[number];

// Drafts address a cell by its typed row key and column label. Never resolve a duplicate
// to the first record: that could send another record's refs or apply the edit to two rows.
function uniqueIndex<T, K>(items: T[], keyOf: (item: T) => K) {
  const lookup = new Map<K, T | null>();
  for (const item of items) {
    const key = keyOf(item);
    lookup.set(key, lookup.has(key) ? null : item);
  }
  return lookup;
}

// Inline editor state belongs to the record, not the position of a row in a live result.
function identities(rows: TableRow[], keyOf: (row: TableRow) => Value, byKey: Map<Value, TableRow | null>) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = keyOf(row);
    if (key !== null && byKey.get(key)) return JSON.stringify(key);
    const record = JSON.stringify(row);
    const n = seen.get(record) ?? 0;
    seen.set(record, n + 1);
    return `${record}:${n}`;
  });
}

// Size identifiers against all source keys, not just the current slice. Mixed keys such as 7
// and "7" must be as distinguishable in an editable table as they are in its change list.
function keyColumn(key: Column, columns: Column[], keys: Iterable<Value>): Column {
  if (key.edit || key.format) return key;
  const types = new Set<string>();
  let longest = 0;
  for (const value of keys) {
    types.add(typeof value);
    longest = Math.max(longest, String(value).length);
  }
  const typedKey = types.size > 1 && columns.some((c) => c.edit);
  const compact = types.size > 0 && longest <= 8 && columns.some((c) => c !== key && !fits(c));
  return { ...key, typedKey, compact };
}

// Column and key interpretation is shared by sorting, selection of pending edits, and drafts.
function tableRows(props: TableProps) {
  const columns = props.columns.map((c): Column => (typeof c === "string" ? { label: c } : c));
  const rows = props.rows ?? [];
  const valueOf = (row: TableRow, i: number): Value | undefined => {
    if (Array.isArray(row)) return row[i];
    const column = columns[i];
    return column && field(row, column.field ?? column.label);
  };
  const keyAt = Math.max(0, props.key ? columns.findIndex((c) => (c.field ?? c.label) === props.key) : 0);
  const keyOf = (row: TableRow) =>
    (props.key && !Array.isArray(row) ? field(row, props.key) : valueOf(row, keyAt)) ?? null;
  const byKey = uniqueIndex(rows, keyOf);
  const key = columns[keyAt];
  if (key && (!props.key || (key.field ?? key.label) === props.key)) {
    columns[keyAt] = keyColumn(key, columns, byKey.keys());
  }
  const byLabel = uniqueIndex(columns, (c) => c.label);
  const editable = (row: TableRow, column: Column) => !!byKey.get(keyOf(row)) && !!byLabel.get(column.label);
  return { columns, rows, valueOf, keyOf, ids: identities(rows, keyOf, byKey), byKey, byLabel, editable };
}

const sameValue = (column: Column, from: Value, to: Value) =>
  to === from || (column.edit === "check" && !!to === !!from);

function useTableEdits(
  view: ViewProps<TableProps>,
  { columns, rows, valueOf, keyOf, byKey, byLabel }: ReturnType<typeof tableRows>,
) {
  const { props } = view;
  const isRef = useIsRef();
  const { draft, actsOf, withdraw } = useView();
  const [held, setChanges] = useHeld<unknown>(props.edits ?? [], view.bindings?.edits);
  const carry = useCarried(view, "edit");
  const proposing = proposes(view, "edit");
  // An edit proposed through the composer is its act there, drawn in its cell while pending.
  const proposed = actsOf(view.element).flatMap((act): Change[] => {
    const { row, column, from, to } = (act.event ?? {}) as {
      row?: (typeof rows)[number];
      column?: string;
      from?: Value;
      to?: Value;
    };
    return act.status === "pending" && row !== undefined && column !== undefined
      ? [{ row: keyOf(row), column, from: from ?? null, to: to ?? null, act }]
      : [];
  });
  const recorded = proposing ? proposed : Array.isArray(held) ? (held as Change[]) : [];
  // A change stays pending until the row's recorded value is the one the human wrote.
  const changes = recorded.filter((c) => {
    const row = byKey.get(c.row);
    const column = byLabel.get(c.column);
    return row && column && valueOf(row, columns.indexOf(column)) !== c.to;
  });
  useEffect(() => {
    if (!proposing && changes.length !== recorded.length) setChanges(changes);
  }, [changes.length, recorded.length]);
  const changeAt = (row: (typeof rows)[number], c: Column) =>
    changes.find((x) => x.row === keyOf(row) && x.column === c.label);
  const write = (row: (typeof rows)[number], i: number, to: Value) => {
    const column = columns[i];
    if (!column) return;
    const sameCell = (x: Change) => x.row === keyOf(row) && x.column === column.label;
    const rest = changes.filter((x) => !sameCell(x));
    const from = valueOf(row, i) ?? null;
    const same = sameValue(column, from, to);
    if (!proposing) return setChanges(same ? rest : [...rest, { row: keyOf(row), column: column.label, from, to }]);
    for (const x of changes) if (x.act && sameCell(x)) withdraw(x.act.id);
    if (!same) carry!({ row, column: column.label, from, to });
  };
  const columnOf = (label: string) => byLabel.get(label)!;
  // The references in the changed rows' ref columns travel with the draft.
  const refsOf = (changed: (typeof rows)[number][]) => [
    ...new Set(
      changed.flatMap((row) =>
        columns.flatMap((c, i) => (c.format === "ref" && isRef(valueOf(row, i)) ? [valueOf(row, i) as string] : [])),
      ),
    ),
  ];
  const draftChanges = async () => {
    if (!carry)
      return draft(
        [
          "Change these cells:",
          ...changes.map(
            (x) =>
              `${JSON.stringify(x.row)} · ${x.column}: ${reviewed(x.from, columnOf(x.column))} → ${reviewed(x.to, columnOf(x.column))}`,
          ),
        ].join("\n"),
        refsOf(changes.map((x) => byKey.get(x.row)!)),
      );
    for (const x of changes) await carry({ row: byKey.get(x.row), column: x.column, from: x.from, to: x.to });
  };
  return { changes, setChanges, proposing, changeAt, write, columnOf, draftChanges };
}

// Search and sorting always operate on the recorded cells, not the uncommitted edits.
function useTableOrder({ columns, rows, valueOf }: ReturnType<typeof tableRows>) {
  const [sort, setSort] = useState<{ by: number; down: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const indices = rows.map((_, i) => i);
    const matches = words
      ? indices.filter((index) =>
          columns.some((c, i) => searchable(valueOf(rows[index]!, i), c).toLowerCase().includes(words)),
        )
      : indices;
    if (sort) {
      const values = rows.map((row) => valueOf(row, sort.by));
      matches.sort((a, b) => order(values[a], values[b], sort.down));
    }
    return matches;
  }, [rows, columns, words, sort]);
  const sortBy = (by: number) =>
    setSort((now) => (now?.by !== by ? { by, down: false } : now.down ? null : { by, down: true }));
  return { shown, query, setQuery, words, sort, setSort, sortBy };
}

// Keep the active row mounted across long scrolls. In particular, recycling a focused editor
// would discard its text; blurring it artificially could submit an edit the reader never made.
function tableSlice(start: number, end: number, count: number, focused: number, pitch: number) {
  const slice: (number | { at: number; height: number })[] = [];
  let next = 0;
  const gap = (index: number) => {
    if (index > next) slice.push({ at: next, height: (index - next) * pitch });
  };
  const add = (index: number) => {
    gap(index);
    slice.push(index);
    next = index + 1;
  };
  if (focused >= 0 && focused < start) add(focused);
  for (let index = start; index < end; index++) add(index);
  if (focused >= end && focused < count) add(focused);
  gap(count);
  return slice;
}

// Overscan and the retained editor are mounted, not destinations for Tab. Recompute at
// scroll time (even within a single window); leave the real controls on visible rows native.
function tableTabStops(port: HTMLElement, body: HTMLElement) {
  const bounds = port.getBoundingClientRect();
  const top = bounds.top + (body.closest("table")?.tHead?.offsetHeight ?? 0);
  const rows = Array.from(body.querySelectorAll<HTMLTableRowElement>(":scope > [data-row]"));
  const visible = rows.filter((row) => {
    const rect = row.getBoundingClientRect();
    return rect.bottom > top + 1 && rect.top < bounds.bottom - 1;
  });
  const current = visible.find((row) => row.contains(document.activeElement)) ?? visible[0];
  for (const row of rows) {
    row.tabIndex = row === current ? 0 : -1;
    skipControls(row, !visible.includes(row));
  }
}

function skipControls(row: HTMLElement, skip: boolean) {
  for (const control of row.querySelectorAll<HTMLElement>("button, input, select, a[href]")) {
    if (skip && control.tabIndex >= 0) {
      control.setAttribute("data-offscreen", "");
      control.tabIndex = -1;
    } else if (!skip && control.hasAttribute("data-offscreen")) {
      control.removeAttribute("data-offscreen");
      control.removeAttribute("tabindex");
    }
  }
}

function useTableNavigation(shown: number[], ids: string[], pitch: number) {
  const count = shown.length;
  const drawn = useBoundedRows<HTMLTableSectionElement>(count, pitch);
  const [active, setFocused] = useState<string | null>(null);
  const focused = useMemo(
    () => (active === null ? -1 : shown.findIndex((source) => ids[source] === active)),
    [active, shown, ids],
  );
  const requested = useRef<number | null>(null);
  const move = (index: number) => {
    if (!count) return;
    const target = Math.max(0, Math.min(count - 1, index));
    const row = drawn.ref.current?.querySelector<HTMLElement>(`[data-row="${target}"]`);
    if (row) return row.focus();
    requested.current = target;
    drawn.reveal(target);
  };
  useLayoutEffect(() => {
    const index = requested.current;
    if (index === null) return;
    requested.current = null;
    drawn.ref.current?.querySelector<HTMLElement>(`[data-row="${index}"]`)?.focus();
  });
  const navigate = (e: KeyboardEvent, index: number) => {
    const page = Math.max(1, Math.floor((drawn.box.current?.clientHeight ?? 0) / pitch) - 1);
    const keys: Record<string, number> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      Home: 0,
      End: count - 1,
      PageUp: index - page,
      PageDown: index + page,
    };
    if (e.currentTarget !== e.target || !Object.hasOwn(keys, e.key)) return false;
    if (e.key === "ArrowDown" && index === count - 1) return false;
    e.preventDefault();
    move(keys[e.key]!);
    return true;
  };
  useLayoutEffect(() => {
    const port = drawn.box.current;
    const body = drawn.ref.current;
    if (!port || !body) return;
    const update = () => tableTabStops(port, body);
    update();
    port.addEventListener("scroll", update, { passive: true });
    return () => port.removeEventListener("scroll", update);
  });
  const slice = tableSlice(drawn.start, drawn.end, count, focused, pitch);
  return { ...drawn, setFocused, move, navigate, slice };
}

type TableOrdering = Pick<ReturnType<typeof useTableOrder>, "sort" | "setSort" | "sortBy"> & { columns: Column[] };

function NarrowSort({ columns, sort, setSort }: TableOrdering) {
  return (
    <select
      className="table-sort"
      aria-label="Sort rows"
      value={sort ? (sort.by + 1) * (sort.down ? -1 : 1) : 0}
      onChange={(e) => {
        const n = Number(e.target.value);
        setSort(n ? { by: Math.abs(n) - 1, down: n < 0 } : null);
      }}
    >
      <option value={0}>Original order</option>
      {columns.map((c, i) => (
        <optgroup key={i} label={c.label}>
          <option value={i + 1}>{c.label} ↑</option>
          <option value={-i - 1}>{c.label} ↓</option>
        </optgroup>
      ))}
    </select>
  );
}

function TableHead({ columns, sort, sortBy, sortable }: TableOrdering & { sortable: boolean }) {
  return (
    <thead>
      <tr aria-rowindex={1}>
        {columns.map((c, i) => (
          <th
            key={i}
            scope="col"
            data-format={c.format}
            data-fit={fits(c) || undefined}
            aria-sort={sort?.by === i ? (sort.down ? "descending" : "ascending") : undefined}
          >
            {sortable ? (
              <button type="button" onClick={() => sortBy(i)}>
                {c.label}
              </button>
            ) : (
              c.label
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function rowPitch(width: number, columns: Column[]) {
  return width && width < 480 ? 13 + 21 * columns.length : 30;
}

export const data: Renderers<typeof schemas> = {
  ...matrix,
  Table: (view) => {
    const { props, children } = view;
    const table = useMemo(() => tableRows(props), [props.rows, props.columns, props.key]);
    const { columns, rows, valueOf } = table;
    const selection = useSelection(view, rows);
    const { changes, setChanges, proposing, changeAt, write, columnOf, draftChanges } = useTableEdits(view, table);
    const order = useTableOrder(table);
    const { shown, query, setQuery, words, sort } = order;
    const hasChildren = Children.count(children) > 0;
    const none = !shown.length && !hasChildren;
    const [frame, width] = useWidth<HTMLDivElement>();
    const drawn = useTableNavigation(shown, table.ids, rowPitch(width, columns));
    useLayoutEffect(() => {
      if (drawn.box.current) drawn.box.current.scrollTop = 0;
    }, [sort, words]);
    return (
      <div className="view-table" ref={frame}>
        {props.filter && (
          <DataFilter
            noun="row"
            query={query}
            setQuery={setQuery}
            matches={shown.length}
            total={rows.length}
            enter={() => drawn.move(0)}
          />
        )}
        {rows.length > 1 && <NarrowSort columns={columns} {...order} />}
        <div className="table-wrap" ref={drawn.box}>
          <table aria-rowcount={hasChildren ? undefined : shown.length + 1}>
            <TableHead columns={columns} sortable={rows.length > 1} {...order} />
            <tbody ref={drawn.ref}>
              {drawn.slice.map((index) => {
                if (typeof index !== "number")
                  return (
                    <tr
                      key={`gap-${index.at}`}
                      aria-hidden="true"
                      className="table-space"
                      style={{ height: index.height }}
                    />
                  );
                const source = shown[index]!;
                const row = rows[source]!;
                return (
                  <tr
                    key={table.ids[source]}
                    data-row={index}
                    data-pinned={index < drawn.start || index >= drawn.end ? "" : undefined}
                    aria-rowindex={index + 2}
                    tabIndex={-1}
                    onFocus={() => drawn.setFocused(table.ids[source]!)}
                    aria-selected={selection.is(row)}
                    onClick={() => selection.select(row)}
                    onKeyDown={(e) => {
                      if (!drawn.navigate(e, index)) rowKeys((now) => selection.select(row, now))(e);
                    }}
                  >
                    {columns.map((c, i) =>
                      c.edit ? (
                        <EditCell
                          key={JSON.stringify([i, c.field, c.label, c.edit])}
                          value={valueOf(row, i)}
                          column={c}
                          editable={table.editable(row, c)}
                          change={changeAt(row, c)}
                          onChange={(to) => write(row, i, to)}
                        />
                      ) : (
                        <Cell key={i} value={valueOf(row, i)} column={c} />
                      ),
                    )}
                  </tr>
                );
              })}
              <Columns.Provider value={columns}>{children}</Columns.Provider>
            </tbody>
          </table>
        </div>
        {none && <p className="empty">{words ? "No match." : (props.empty ?? "No rows.")}</p>}
        <Pending
          count={proposing ? 0 : changes.length}
          noun="changes"
          verb="Draft changes"
          onDraft={draftChanges}
          onUndo={() => setChanges([])}
          lines={changes.map((x) => (
            <li key={JSON.stringify([x.row, x.column])}>
              <span className="pending-what">
                {JSON.stringify(x.row)} · {x.column}
              </span>
              <span className="pending-change">
                <s>{reviewed(x.from, columnOf(x.column))}</s> → <b>{reviewed(x.to, columnOf(x.column))}</b>
              </span>
              <button
                type="button"
                className="pending-undo"
                aria-label={`Take back the change to ${x.column} of ${JSON.stringify(x.row)}`}
                onClick={() => setChanges(changes.filter((y) => y !== x))}
              >
                ×
              </button>
            </li>
          ))}
        />
      </div>
    );
  },
  Row: ({ props, on, element }) => {
    const columns = useContext(Columns);
    const press = on("press");
    const cells = props.cells.map((cell, i) => <Cell key={i} value={cell} column={columns[i] ?? { label: "" }} />);
    if (!press.bound) return <tr>{cells}</tr>;
    return (
      <tr
        className="pressable"
        tabIndex={0}
        title={does(element, "press")}
        onClick={press.emit}
        onKeyDown={rowKeys(() => press.emit())}
      >
        {cells}
      </tr>
    );
  },
  Facts: ({ props }) => (
    <dl className="view-facts">
      {props.items.map((item, i) => (
        <div key={i}>
          <dt className="label">{item.label}</dt>
          <dd>
            <Shown value={item.value} format={item.format} />
          </dd>
        </div>
      ))}
    </dl>
  ),
};
