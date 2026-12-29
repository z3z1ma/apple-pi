import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import "./tree-list.css";
import { isMenuKey, menuPoint, pointerPoint, type EvidencePoint } from "./evidence-menu.tsx";

export type TreeItem = {
  id: string;
  label: string;
  accessibleLabel?: string | undefined;
  toggleOnSelect?: boolean | undefined;
  action?: ReactNode;
  detail?: string | null | undefined;
  marker?: string | undefined;
  children?: readonly TreeItem[] | undefined;
};

export type TreeMenu = (id: string, source: HTMLElement, point: EvidencePoint) => void;

type TreeListProps = {
  onMenu?: TreeMenu | undefined;
  label: string;
  items: readonly TreeItem[];
  selected?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
  /** Parent ids that are expanded. With no value, all parents are expanded initially. */
  expanded?: readonly string[] | undefined;
  onExpandedChange?: ((ids: string[]) => void) | undefined;
  className?: string | undefined;
};

type Row = { item: TreeItem; parent: string | null; level: number; position: number; count: number };

function flatten(
  items: readonly TreeItem[],
  expanded?: ReadonlySet<string>,
  level = 1,
  parent: string | null = null,
): Row[] {
  return items.flatMap((item, i) => [
    { item, parent, level, position: i + 1, count: items.length },
    ...(item.children && (!expanded || expanded.has(item.id))
      ? flatten(item.children, expanded, level + 1, item.id)
      : []),
  ]);
}

const isParent = (item: TreeItem) => !!item.children?.length;

function activeRow(rows: Row[], all: Row[], focus: string | null | undefined, selected: string | null | undefined) {
  let id = focus ?? selected;
  while (id) {
    const row = rows.find(({ item }) => item.id === id);
    if (row) return row;
    id = all.find(({ item }) => item.id === id)?.parent;
  }
  return rows[0];
}

type KeyActions = { focus: (id: string) => void; pick: (id: string) => void; toggle: (id: string) => void };

function moveRight(row: Row, open: boolean, actions: KeyActions) {
  const { item } = row;
  if (!isParent(item)) return;
  if (open) actions.focus(item.children![0]!.id);
  else actions.toggle(item.id);
}

function moveLeft(row: Row, open: boolean, actions: KeyActions) {
  if (open) actions.toggle(row.item.id);
  else if (row.parent) actions.focus(row.parent);
}

function treeKeys(event: KeyboardEvent, row: Row, rows: Row[], expanded: ReadonlySet<string>, actions: KeyActions) {
  if (event.target !== event.currentTarget) return;
  const at = rows.indexOf(row);
  const to = {
    ArrowUp: Math.max(at - 1, 0),
    ArrowDown: Math.min(at + 1, rows.length - 1),
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (to !== undefined) actions.focus(rows[to]!.item.id);
  else if (event.key === "ArrowRight") moveRight(row, expanded.has(row.item.id), actions);
  else if (event.key === "ArrowLeft") moveLeft(row, expanded.has(row.item.id), actions);
  else if (event.key === "Enter" || event.key === " ") actions.pick(row.item.id);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

function TreeRow({
  row,
  id,
  selected,
  active,
  open,
  focus,
  pick,
  toggle,
  onMenu,
}: {
  onMenu: TreeMenu | undefined;
  row: Row;
  id: string;
  selected: boolean;
  active: boolean;
  open: boolean;
  focus: () => void;
  pick: () => void;
  toggle: () => void;
}) {
  const { item, level, position, count } = row;
  return (
    <li
      id={id}
      role="treeitem"
      aria-label={item.accessibleLabel}
      title={item.accessibleLabel}
      aria-level={level}
      aria-posinset={position}
      aria-setsize={count}
      aria-expanded={isParent(item) ? open : undefined}
      aria-selected={selected}
      data-active={active || undefined}
      className="tree-list-row"
      style={{ "--depth": level - 1 } as CSSProperties}
      onContextMenu={(event) => {
        if (!onMenu || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        focus();
        onMenu(item.id, event.currentTarget.parentElement!, pointerPoint(event));
      }}
      onClick={() => {
        focus();
        pick();
      }}
    >
      <span
        className="tree-chevron"
        data-parent={isParent(item) || undefined}
        aria-hidden="true"
        onClick={(event) => {
          if (!isParent(item)) return;
          event.stopPropagation();
          focus();
          toggle();
        }}
      />
      {item.marker && (
        <span className="tree-marker" data-marker={item.marker}>
          {item.marker}
        </span>
      )}
      <span className="tree-label" title={item.label}>
        {item.label}
      </span>
      {item.detail && (
        <span className="tree-detail" title={item.detail}>
          {item.detail}
        </span>
      )}
      {item.action}
    </li>
  );
}

export function TreeList({
  items,
  label,
  selected,
  onSelect,
  onMenu,
  expanded,
  onExpandedChange,
  className = "",
}: TreeListProps) {
  const [localSelected, setSelected] = useState(selected);
  const [localExpanded, setExpanded] = useState(expanded);
  const [focus, setFocus] = useState<string>();
  const tree = useRef<HTMLUListElement>(null);
  const id = useId();
  const all = flatten(items);
  const chosen = onSelect ? selected : localSelected;
  const open = new Set(
    (onExpandedChange ? expanded : localExpanded) ??
      all.filter(({ item }) => isParent(item)).map(({ item }) => item.id),
  );
  const rows = flatten(items, open);
  const active = activeRow(rows, all, focus, chosen);
  const rowId = (itemId: string) => `${id}-${encodeURIComponent(itemId)}`;
  const actions: KeyActions = {
    focus: (itemId) => {
      setFocus(itemId);
      document.getElementById(rowId(itemId))?.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
    pick: (itemId) => {
      if (all.find(({ item }) => item.id === itemId)?.item.toggleOnSelect) actions.toggle(itemId);
      else (onSelect ?? setSelected)(itemId);
    },
    toggle: (itemId) => {
      if (open.has(itemId)) open.delete(itemId);
      else open.add(itemId);
      (onExpandedChange ?? setExpanded)([...open]);
    },
  };
  return (
    <ul
      ref={tree}
      className={`tree-list ${className}`}
      role="tree"
      aria-label={label}
      tabIndex={0}
      aria-activedescendant={active ? rowId(active.item.id) : undefined}
      onKeyDown={(event) => {
        if (!active) return;
        if (onMenu && isMenuKey(event) && event.target === event.currentTarget) {
          event.preventDefault();
          event.stopPropagation();
          const row = document.getElementById(rowId(active.item.id))!;
          onMenu(active.item.id, event.currentTarget, menuPoint(row));
        } else treeKeys(event, active, rows, open, actions);
      }}
    >
      {rows.map((row) => (
        <TreeRow
          key={row.item.id}
          row={row}
          onMenu={onMenu}
          id={rowId(row.item.id)}
          active={row === active}
          selected={row.item.id === chosen}
          open={open.has(row.item.id)}
          focus={() => {
            tree.current?.focus({ preventScroll: true });
            actions.focus(row.item.id);
          }}
          pick={() => actions.pick(row.item.id)}
          toggle={() => actions.toggle(row.item.id)}
        />
      ))}
      {!rows.length && (
        <li className="tree-empty" role="none">
          None
        </li>
      )}
    </ul>
  );
}
