// Pivot: rows summed into a matrix with totals. Json: any value as a tree drawn one visible line at a time.
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { data as schemas } from "../../instruments/components/data.ts";
import { field, formatted, useSelection, type Format } from "./common.tsx";
import type { Renderers } from "./registry.tsx";
import { treeAction } from "./tree-keys.ts";
import { useBoundedRows, useWindow } from "./window.ts";
import "./parts.css";

const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
const label = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));

function gridNeighbor(cell: HTMLElement, key: string) {
  const row = cell.parentElement!;
  const at = [...row.children].indexOf(cell);
  return key === "ArrowRight"
    ? cell.nextElementSibling
    : key === "ArrowLeft"
      ? cell.previousElementSibling
      : key === "ArrowDown"
        ? row.nextElementSibling?.children[at]
        : key === "ArrowUp"
          ? row.previousElementSibling?.children[at]
          : undefined;
}

// Arrow keys move between the cells of a grid; Enter and Space act on the focused one.
const gridKeys = (act: (press: boolean) => void) => (e: KeyboardEvent<HTMLElement>) => {
  const to = gridNeighbor(e.currentTarget, e.key);
  if (to instanceof HTMLElement && to.tabIndex >= 0) {
    e.preventDefault();
    to.focus();
  }
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    act(e.key === "Enter");
  }
};

// A key containing a slash is not a nested path. Use JSON Pointer escaping for row identity.
const encodeKey = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");

type Line = { path: string; depth: number; key: string | null; value: unknown; size: number | null };

function lines(value: unknown, open: Set<string>): Line[] {
  const out: Line[] = [];
  const walk = (value: unknown, path: string, depth: number, key: string | null) => {
    const entries = value !== null && typeof value === "object" ? Object.entries(value) : null;
    out.push({ path, depth, key, value, size: entries ? entries.length : null });
    if (entries && open.has(path)) for (const [k, v] of entries) walk(v, `${path}/${encodeKey(k)}`, depth + 1, k);
  };
  walk(value, "", 0, null);
  return out;
}

function opened(value: unknown, depth: number) {
  const open = new Set<string>();
  const walk = (value: unknown, path: string, level: number) => {
    if (value === null || typeof value !== "object" || level >= depth) return;
    open.add(path);
    for (const [k, v] of Object.entries(value)) walk(v, `${path}/${encodeKey(k)}`, level + 1);
  };
  walk(value, "", 0);
  return open;
}

function Scalar({ value }: { value: unknown }) {
  const kind = value === null ? "null" : typeof value;
  return <span className={`json-${kind}`}>{typeof value === "string" ? JSON.stringify(value) : String(value)}</span>;
}

type MatrixRenderers = Renderers<Pick<typeof schemas, "Pivot" | "Json">>;
type PivotProps = Parameters<MatrixRenderers["Pivot"]>[0]["props"];

function pivotData(props: PivotProps) {
  const [rowName, columnName, valueName] = [
    nameOf(props.row),
    nameOf(props.column),
    props.value ? nameOf(props.value) : "count",
  ];
  const sums = new Map<string, Map<string, number>>();
  const [rowKeys, columnKeys] = [new Map<string, unknown>(), new Map<string, unknown>()];
  for (const r of props.rows) {
    const [a, b] = [field(r, props.row) ?? null, field(r, props.column) ?? null];
    const v = props.value ? field(r, props.value) : 1;
    if (typeof v !== "number") continue;
    rowKeys.set(String(a), a);
    columnKeys.set(String(b), b);
    const row = sums.get(String(a)) ?? sums.set(String(a), new Map()).get(String(a))!;
    row.set(String(b), (row.get(String(b)) ?? 0) + v);
  }
  const columns = [...columnKeys.keys()];
  const at = (a: string, b: string) => sums.get(a)?.get(b);
  const { rowTotal, columnTotal, most } = totals(sums, columns);
  return { rowName, columnName, valueName, rowKeys, columnKeys, columns, at, rowTotal, columnTotal, most };
}

// A sparse source need not visit every blank cell. Sum in display order as
// before, even if input rows arrive out of order (floating point cancellation).
function totals(sums: Map<string, Map<string, number>>, columns: string[]) {
  const index = new Map(columns.map((b, i) => [b, i]));
  const columnTotal = columns.map(() => 0);
  const rowTotal = new Map<string, number>();
  let most = 0;
  for (const [a, row] of sums) {
    let total = 0;
    for (const b of [...row.keys()].sort((x, y) => index.get(x)! - index.get(y)!)) {
      const value = row.get(b)!;
      total += value;
      columnTotal[index.get(b)!]! += value;
      most = Math.max(most, Math.abs(value));
    }
    rowTotal.set(a, total);
  }
  return { rowTotal, columnTotal, most: most || 1 };
}

export const matrix: MatrixRenderers = {
  Pivot: (view) => {
    const { props } = view;
    const f = (props.format ?? "number") as Format;
    const { rowName, columnName, valueName, rowKeys, columnKeys, columns, at, rowTotal, columnTotal, most } = useMemo(
      () => pivotData(props),
      [props.rows, props.row, props.column, props.value],
    );
    const [down, setDown] = useState<boolean | null>(null);
    const rows = useMemo(() => {
      const keys = [...rowKeys.keys()];
      if (down !== null) keys.sort((a, b) => (rowTotal.get(a)! - rowTotal.get(b)!) * (down ? -1 : 1));
      return keys;
    }, [rowKeys, rowTotal, down]);
    const cellOf = (a: string, b: string) => ({
      [rowName]: rowKeys.get(a),
      [columnName]: columnKeys.get(b),
      [valueName]: at(a, b) ?? null,
    });
    // Preserve the first match in sorted row order, even for empty cells.
    // Later fields win if two paths end in the same key.
    const selection = useSelection(view, (id) => {
      if (valueName === "id") {
        for (const a of rows) {
          const b = columns.find((key) => (at(a, key) ?? null) === id);
          if (b !== undefined) return cellOf(a, b);
        }
      } else if (columnName === "id") {
        const b = columns.find((key) => columnKeys.get(key) === id);
        if (b !== undefined) return cellOf(rows[0]!, b);
      } else if (rowName === "id") {
        const a = rows.find((key) => rowKeys.get(key) === id);
        if (a !== undefined) return cellOf(a, columns[0]!);
      }
      return undefined;
    });
    const drawn = useWindow<HTMLTableSectionElement>(rows.length);
    if (!rows.length) return <p className="empty">No rows.</p>;
    return (
      <div className="pivot">
        <table aria-rowcount={rows.length + 2}>
          <thead>
            <tr>
              <th scope="col">{rowName}</th>
              {columns.map((b) => (
                <th key={b} scope="col">
                  {label(columnKeys.get(b))}
                </th>
              ))}
              <th
                scope="col"
                className="pivot-total"
                aria-sort={down === null ? undefined : down ? "descending" : "ascending"}
              >
                <button type="button" onClick={() => setDown(down === null ? true : down ? false : null)}>
                  total
                </button>
              </th>
            </tr>
          </thead>
          <tbody ref={drawn.ref}>
            {drawn.before > 0 && <tr aria-hidden="true" style={{ height: drawn.before }} />}
            {rows.slice(drawn.start, drawn.end).map((a, i) => (
              <tr key={a} data-row="" aria-rowindex={drawn.start + i + 2}>
                <th scope="row" title={label(rowKeys.get(a))}>
                  {label(rowKeys.get(a))}
                </th>
                {columns.map((b) => {
                  const v = at(a, b);
                  const cell = cellOf(a, b);
                  return (
                    <td
                      key={b}
                      tabIndex={0}
                      aria-selected={selection.is(cell)}
                      style={
                        {
                          "--share": `${Math.round(((v === undefined ? 0 : Math.abs(v)) / most) * 12)}%`,
                        } as CSSProperties
                      }
                      onClick={() => selection.select(cell)}
                      onKeyDown={gridKeys((now) => selection.select(cell, now))}
                    >
                      {v === undefined ? "" : formatted(v, f)}
                    </td>
                  );
                })}
                <td className="pivot-total">{formatted(rowTotal.get(a), f)}</td>
              </tr>
            ))}
            {drawn.after > 0 && <tr aria-hidden="true" style={{ height: drawn.after }} />}
          </tbody>
          <tfoot>
            <tr aria-rowindex={rows.length + 2}>
              <th scope="row">total</th>
              {columnTotal.map((t, i) => (
                <td key={i}>{formatted(t, f)}</td>
              ))}
              <td className="pivot-total">
                {formatted(
                  columnTotal.reduce((s, t) => s + t, 0),
                  f,
                )}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  },

  Json: ({ props }) => {
    const [open, setOpen] = useState(() => opened(props.value, props.open ?? 1));
    const [focus, setFocus] = useState(0);
    const all = useMemo(() => lines(props.value, open), [props.value, open]);
    // Wrapped values and branch rows are taller. Only estimate the lines outside the window.
    const drawn = useBoundedRows<HTMLUListElement>(all.length, 20);
    const list = drawn.ref;
    const moved = useRef(false);
    useLayoutEffect(() => {
      if (!moved.current) return;
      moved.current = false;
      list.current?.querySelector<HTMLElement>(`[data-at="${focus}"]`)?.focus();
    });
    const toggle = (path: string) =>
      setOpen((now) => (now.has(path) ? new Set([...now].filter((p) => p !== path)) : new Set(now).add(path)));
    const keys = (e: KeyboardEvent, i: number) => {
      const action = treeAction(e.key, i, all, open);
      if (!action) return;
      e.preventDefault();
      if ("toggle" in action) toggle(action.toggle);
      else {
        const target = Math.max(0, Math.min(all.length - 1, action.go));
        if (target === i) return;
        moved.current = true;
        drawn.reveal(target);
        setFocus(target);
      }
    };
    return (
      <div className="json-port" ref={drawn.box}>
        <ul className="json" role="tree" ref={list}>
          {drawn.before > 0 && <li aria-hidden="true" style={{ height: drawn.before }} />}
          {all.slice(drawn.start, drawn.end).map((line, k) => {
            const i = drawn.start + k;
            const array = Array.isArray(line.value);
            return (
              <li
                key={line.path}
                data-row=""
                data-at={i}
                role="treeitem"
                aria-level={line.depth + 1}
                aria-expanded={line.size ? open.has(line.path) : undefined}
                tabIndex={i === Math.max(drawn.start, Math.min(focus, drawn.end - 1)) ? 0 : -1}
                style={{ "--depth": line.depth } as CSSProperties}
                onFocus={() => setFocus(i)}
                onClick={() => line.size && toggle(line.path)}
                onKeyDown={(e) => keys(e, i)}
              >
                {line.key !== null && (
                  <span className="json-key" title={line.key}>
                    {line.key}
                  </span>
                )}
                {line.size === null ? (
                  <Scalar value={line.value} />
                ) : (
                  <span className="json-size">
                    {array ? "[" : "{"}
                    {line.size}
                    {array ? "]" : "}"}
                  </span>
                )}
              </li>
            );
          })}
          {drawn.after > 0 && <li aria-hidden="true" style={{ height: drawn.after }} />}
        </ul>
      </div>
    );
  },
};
