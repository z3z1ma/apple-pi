import { Children, createContext, useContext, useState } from "react";
import type { data as schemas } from "../../instruments/components/data.ts";
import { formatted, isRef, RefButton, rowKeys, StatusMark, useSelection, type Format } from "./display.tsx";
import { does, useAgents } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

type Column = { label: string; field?: string; format?: Format };
type Value = string | number | null;
const Columns = createContext<Column[]>([]);

function Shown({ value, format }: { value: Value | undefined; format?: Format }) {
  if (format === "status" && typeof value === "string") return <StatusMark status={value} />;
  if (format === "ref" && isRef(value)) return <RefButton value={value} />;
  const agent = useAgents()(format ? null : value);
  if (agent)
    return (
      <span className="cell-text cell-agent" style={agent.style}>
        {agent.mark}
        {value}
      </span>
    );
  return <span className="cell-text">{formatted(value, format)}</span>;
}

const Cell = ({ value, format }: { value: Value | undefined; format?: Format }) => (
  <td data-format={format} title={format === "time" && value ? String(value) : undefined}>
    <Shown value={value} format={format} />
  </td>
);

const order = (a: Value | undefined, b: Value | undefined) =>
  a == null || b == null ? Number(a == null) - Number(b == null) : typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true });

export const data: Renderers<typeof schemas> = {
  Table: (view) => {
    const { props, children } = view;
    const columns = props.columns.map((c): Column => (typeof c === "string" ? { label: c } : c));
    const rows = props.rows ?? [];
    const valueOf = (row: (typeof rows)[number], i: number): Value | undefined => (Array.isArray(row) ? row[i] : row[columns[i].field ?? columns[i].label]);
    const [sort, setSort] = useState<{ by: number; down: boolean } | null>(null);
    const [query, setQuery] = useState("");
    const selection = useSelection(view, rows);
    const words = query.trim().toLowerCase();
    const shown = rows.filter((row) => !words || columns.some((c, i) => formatted(valueOf(row, i), c.format).toLowerCase().includes(words)));
    if (sort) shown.sort((a, b) => order(valueOf(a, sort.by), valueOf(b, sort.by)) * (sort.down ? -1 : 1));
    const sortBy = (by: number) => setSort((now) => (now?.by !== by ? { by, down: false } : now.down ? null : { by, down: true }));
    const none = !shown.length && !Children.count(children);
    return (
      <div className="view-table">
        {props.filter && (
          <label className="table-filter">
            <span className="label">filter</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
            <span className="table-count">{words ? `${shown.length} of ${rows.length}` : rows.length} rows</span>
          </label>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th key={i} data-format={c.format} aria-sort={sort?.by === i ? (sort.down ? "descending" : "ascending") : undefined}>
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
            <tbody>
              {shown.map((row) => (
                <tr key={rows.indexOf(row)} tabIndex={0} aria-selected={selection.is(row)} onClick={() => selection.select(row)} onKeyDown={rowKeys((now) => selection.select(row, now))}>
                  {columns.map((c, i) => (
                    <Cell key={i} value={valueOf(row, i)} format={c.format} />
                  ))}
                </tr>
              ))}
              <Columns.Provider value={columns}>{children}</Columns.Provider>
            </tbody>
          </table>
        </div>
        {none && <p className="empty">{words ? `No row has “${query.trim()}”.` : (props.empty ?? "No rows.")}</p>}
      </div>
    );
  },
  Row: ({ props, on, element }) => {
    const columns = useContext(Columns);
    const press = on("press");
    const cells = props.cells.map((cell, i) => <Cell key={i} value={cell} format={columns[i]?.format} />);
    if (!press.bound) return <tr>{cells}</tr>;
    return (
      <tr className="pressable" tabIndex={0} title={does(element, "press")} onClick={press.emit} onKeyDown={rowKeys(() => press.emit())}>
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
