// Pivot: rows summed into a matrix with totals. Json: any value as a tree drawn one visible line at a time.
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { data as schemas } from "../../instruments/components/data.ts";
import { field, formatted, useSelection, type Format } from "./common.tsx";
import type { Renderers } from "./registry.tsx";
import { useWindow } from "./window.ts";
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

type Line = { path: string; depth: number; key: string | null; value: unknown; size: number | null };

function lines(value: unknown, open: Set<string>): Line[] {
  const out: Line[] = [];
  const walk = (value: unknown, path: string, depth: number, key: string | null) => {
    const entries = value !== null && typeof value === "object" ? Object.entries(value) : null;
    out.push({ path, depth, key, value, size: entries ? entries.length : null });
    if (entries && open.has(path)) for (const [k, v] of entries) walk(v, `${path}/${k}`, depth + 1, k);
  };
  walk(value, "", 0, null);
  return out;
}

function opened(value: unknown, depth: number) {
  const open = new Set<string>();
  const walk = (value: unknown, path: string, level: number) => {
    if (value === null || typeof value !== "object" || level >= depth) return;
    open.add(path);
    for (const [k, v] of Object.entries(value)) walk(v, `${path}/${k}`, level + 1);
  };
  walk(value, "", 0);
  return open;
}

type TreeAction = { go: number } | { toggle: string };

// Navigation follows the visible tree rather than the complete JSON value.
function treeAction(key: string, i: number, all: Line[], open: Set<string>): TreeAction | undefined {
  const line = all[i];
  if (!line) return undefined;
  const next = new Map([
    ["ArrowDown", i + 1],
    ["ArrowUp", i - 1],
    ["Home", 0],
    ["End", all.length - 1],
  ]).get(key);
  if (next !== undefined) return { go: next };
  switch (key) {
    case "ArrowRight":
      if (!line.size) return undefined;
      return open.has(line.path) ? { go: i + 1 } : { toggle: line.path };
    case "ArrowLeft":
      return collapseOrParent(line, i, all, open);
    case "Enter":
    case " ":
      return line.size ? { toggle: line.path } : undefined;
    default:
      return undefined;
  }
}

function collapseOrParent(line: Line, i: number, all: Line[], open: Set<string>): TreeAction | undefined {
  if (line.size && open.has(line.path)) return { toggle: line.path };
  const parent = all.findLastIndex((l, j) => j < i && l.depth < line.depth);
  return parent >= 0 ? { go: parent } : undefined;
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
  const sums = new Map<string, number>();
  const [rowKeys, columnKeys] = [new Map<string, unknown>(), new Map<string, unknown>()];
  for (const r of props.rows) {
    const [a, b] = [field(r, props.row) ?? null, field(r, props.column) ?? null];
    const v = props.value ? field(r, props.value) : 1;
    if (typeof v !== "number") continue;
    rowKeys.set(String(a), a);
    columnKeys.set(String(b), b);
    sums.set(`${a}\u0000${b}`, (sums.get(`${a}\u0000${b}`) ?? 0) + v);
  }
  const columns = [...columnKeys.keys()];
  const at = (a: string, b: string) => sums.get(`${a}\u0000${b}`);
  const rowTotal = new Map([...rowKeys.keys()].map((a) => [a, columns.reduce((s, b) => s + (at(a, b) ?? 0), 0)]));
  const columnTotal = columns.map((b) => [...rowKeys.keys()].reduce((s, a) => s + (at(a, b) ?? 0), 0));
  const most = Math.max(0, ...[...sums.values()].map(Math.abs)) || 1;
  return { rowName, columnName, valueName, rowKeys, columnKeys, columns, at, rowTotal, columnTotal, most };
}

export const matrix: MatrixRenderers = {
  Pivot: (view) => {
    const { props } = view;
    const f = (props.format ?? "number") as Format;
    const { rowName, columnName, valueName, rowKeys, columnKeys, columns, at, rowTotal, columnTotal, most } =
      pivotData(props);
    const [down, setDown] = useState<boolean | null>(null);
    const rows = [...rowKeys.keys()];
    if (down !== null) rows.sort((a, b) => (rowTotal.get(a)! - rowTotal.get(b)!) * (down ? -1 : 1));
    const cellOf = (a: string, b: string) => ({
      [rowName]: rowKeys.get(a),
      [columnName]: columnKeys.get(b),
      [valueName]: at(a, b) ?? null,
    });
    const all = rows.flatMap((a) => columns.map((b) => cellOf(a, b)));
    const selection = useSelection(view, all);
    const drawn = useWindow<HTMLTableSectionElement>(rows.length);
    if (!rows.length) return <p className="empty">No rows.</p>;
    return (
      <div className="pivot">
        <table>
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
            {rows.slice(drawn.start, drawn.end).map((a) => (
              <tr key={a} data-row="">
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
            <tr>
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
    const all = lines(props.value, open);
    const drawn = useWindow<HTMLUListElement>(all.length);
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
        moved.current = true;
        setFocus(Math.max(0, Math.min(all.length - 1, action.go)));
      }
    };
    return (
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
              tabIndex={i === Math.min(focus, all.length - 1) ? 0 : -1}
              style={{ "--depth": line.depth } as CSSProperties}
              onClick={() => (setFocus(i), line.size && toggle(line.path))}
              onKeyDown={(e) => keys(e, i)}
            >
              {line.key !== null && <span className="json-key">{line.key}</span>}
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
    );
  },
};
