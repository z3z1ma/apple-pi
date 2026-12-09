import { Children, createContext, useContext, useEffect, useState } from "react";
import type { data as schemas } from "../../instruments/components/data.ts";
import {
  field,
  formatted,
  isRef,
  Pending,
  proposes,
  RefButton,
  rowKeys,
  StatusMark,
  useCarried,
  useSelection,
  type Format,
} from "./common.tsx";
import { does, useAgents, useView, type Act } from "./host.tsx";
import { useHeld } from "./layout.tsx";
import { matrix } from "./matrix.tsx";
import { Spark } from "./plot.tsx";
import type { z } from "zod";
import type { Renderers, ViewProps } from "./registry.tsx";
import { useWindow } from "./window.ts";

type Value = string | number | boolean | null;
type Editor = "text" | "number" | "check" | string[];
type Column = { label: string; field?: string | undefined; format?: Format | undefined; edit?: Editor | undefined };
type Change = { row: Value; column: string; from: Value; to: Value; act?: Act };
const Columns = createContext<Column[]>([]);

// Facts sit in columns as wide as their widest value; words take the rest of the row.
const fits = (c: Column) => (c.format && c.format !== "ref" ? true : c.edit === "check" || Array.isArray(c.edit));
const printed = (value: Value | undefined, c: Column) =>
  c.edit === "check" ? (value ? "yes" : "no") : formatted(value, c.format);

const numbers = (value: unknown): (number | null)[] => {
  const list = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(list) || list.some((v) => v !== null && typeof v !== "number"))
    throw new Error(`a spark cell holds a list of numbers, not ${JSON.stringify(value)}`);
  return list;
};

function Shown({ value, format }: { value: Value | undefined; format: Format | undefined }) {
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
    <Shown value={value} format={column.format} />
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
  const [editing, setEditing] = useState(false);
  const choice = choiceControl(now, column, onChange);
  if (choice) return choice;
  if (editing) {
    const commit = (text: string) => {
      setEditing(false);
      onChange(text.trim() === "" ? null : column.edit === "number" ? Number(text) : text);
    };
    return (
      <input
        autoFocus
        type={column.edit === "number" ? "number" : "text"}
        aria-label={column.label}
        defaultValue={now === null ? "" : String(now)}
        onBlur={(e) => commit(e.target.value)}
        onClick={stop.onClick}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit(e.currentTarget.value);
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }
  return (
    <button
      type="button"
      className="cell-edit"
      aria-label={`Edit ${column.label}: ${printed(now, column)}`}
      onClick={(e) => {
        e.stopPropagation();
        setEditing(true);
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
  onChange,
}: {
  value: Value | undefined;
  column: Column;
  change: Change | undefined;
  onChange: (to: Value) => void;
}) {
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

const order = (a: Value | undefined, b: Value | undefined) =>
  a == null || b == null
    ? Number(a == null) - Number(b == null)
    : typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true });

type TableProps = z.infer<typeof schemas.Table.props>;
type TableRow = NonNullable<TableProps["rows"]>[number];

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
  return { columns, rows, valueOf, keyOf };
}

const sameValue = (column: Column, from: Value, to: Value) =>
  to === from || (column.edit === "check" && !!to === !!from);

function useTableEdits(view: ViewProps<TableProps>, { columns, rows, valueOf, keyOf }: ReturnType<typeof tableRows>) {
  const { props } = view;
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
    const row = rows.find((r) => keyOf(r) === c.row);
    const i = columns.findIndex((col) => col.label === c.column);
    return row !== undefined && i >= 0 && valueOf(row, i) !== c.to;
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
  const columnOf = (label: string) => columns.find((c) => c.label === label)!;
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
              `${formatted(x.row)} · ${x.column}: ${printed(x.from, columnOf(x.column))} → ${printed(x.to, columnOf(x.column))}`,
          ),
        ].join("\n"),
        refsOf(changes.map((x) => rows.find((r) => keyOf(r) === x.row)!)),
      );
    for (const x of changes)
      await carry({ row: rows.find((r) => keyOf(r) === x.row), column: x.column, from: x.from, to: x.to });
  };
  return { changes, setChanges, proposing, changeAt, write, columnOf, draftChanges };
}

// Search and sorting always operate on the recorded cells, not the uncommitted edits.
function useTableOrder({ columns, rows, valueOf }: ReturnType<typeof tableRows>) {
  const [sort, setSort] = useState<{ by: number; down: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const shown = rows.filter(
    (row) => !words || columns.some((c, i) => formatted(valueOf(row, i), c.format).toLowerCase().includes(words)),
  );
  if (sort) shown.sort((a, b) => order(valueOf(a, sort.by), valueOf(b, sort.by)) * (sort.down ? -1 : 1));
  const sortBy = (by: number) =>
    setSort((now) => (now?.by !== by ? { by, down: false } : now.down ? null : { by, down: true }));
  return { shown, query, setQuery, words, sort, sortBy };
}

export const data: Renderers<typeof schemas> = {
  ...matrix,
  Table: (view) => {
    const { props, children } = view;
    const table = tableRows(props);
    const { columns, rows, valueOf } = table;
    const selection = useSelection(view, rows);
    const { changes, setChanges, proposing, changeAt, write, columnOf, draftChanges } = useTableEdits(view, table);
    const { shown, query, setQuery, words, sort, sortBy } = useTableOrder(table);
    const none = !shown.length && !Children.count(children);
    const drawn = useWindow<HTMLTableSectionElement>(shown.length);
    return (
      <div className="view-table">
        {props.filter && (
          <label className="table-filter">
            <input
              type="search"
              placeholder="Filter"
              aria-label="Filter rows"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <span className="table-count">{words ? `${shown.length} of ${rows.length}` : rows.length} rows</span>
          </label>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th
                    key={i}
                    data-format={c.format}
                    data-fit={fits(c) || undefined}
                    aria-sort={sort?.by === i ? (sort.down ? "descending" : "ascending") : undefined}
                  >
                    {rows.length > 1 ? (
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
            <tbody ref={drawn.ref}>
              {drawn.before > 0 && <tr aria-hidden="true" className="table-space" style={{ height: drawn.before }} />}
              {shown.slice(drawn.start, drawn.end).map((row) => (
                <tr
                  key={rows.indexOf(row)}
                  data-row=""
                  tabIndex={0}
                  aria-selected={selection.is(row)}
                  onClick={() => selection.select(row)}
                  onKeyDown={rowKeys((now) => selection.select(row, now))}
                >
                  {columns.map((c, i) =>
                    c.edit ? (
                      <EditCell
                        key={i}
                        value={valueOf(row, i)}
                        column={c}
                        change={changeAt(row, c)}
                        onChange={(to) => write(row, i, to)}
                      />
                    ) : (
                      <Cell key={i} value={valueOf(row, i)} column={c} />
                    ),
                  )}
                </tr>
              ))}
              {drawn.after > 0 && <tr aria-hidden="true" className="table-space" style={{ height: drawn.after }} />}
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
            <li key={`${x.row}\u0000${x.column}`}>
              <span className="pending-what">
                {formatted(x.row)} · {x.column}
              </span>
              <span className="pending-change">
                <s>{printed(x.from, columnOf(x.column))}</s> → <b>{printed(x.to, columnOf(x.column))}</b>
              </span>
              <button
                type="button"
                className="pending-undo"
                aria-label={`Take back the change to ${x.column} of ${formatted(x.row)}`}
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
