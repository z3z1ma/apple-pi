import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { display as schemas } from "../../instruments/components/display.ts";
import { CommitGraph } from "../git-history.tsx";
import { KEYS } from "../keys.tsx";
import {
  formatted,
  keyTitle,
  Pending,
  proposes,
  RefButton,
  rowKeys,
  StatusMark,
  tone,
  useCarried,
  useIsRef,
  useSelection,
} from "./common.tsx";
import { treeAction } from "./tree-keys.ts";
import { useHeld } from "./layout.tsx";
import { dated } from "./dated.tsx";
import { graph } from "./graph.tsx";
import { useAgents, useView, type Act } from "./host.tsx";
import type { z } from "zod";
import type { Format } from "./common.tsx";
import type { Renderers } from "./registry.tsx";
import "./data.css";
import "./display.css";

function Trend({ values }: { values: number[] }) {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = (i: number) => (values.length < 2 ? 50 : (i / (values.length - 1)) * 100);
  const y = (v: number) => (high === low ? 12 : 21 - ((v - low) / (high - low)) * 18);
  return (
    <svg className="stat-trend" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} vectorEffect="non-scaling-stroke" />
      <circle cx="100" cy={y(values[values.length - 1]!)} r="2.25" fill="currentColor" />
    </svg>
  );
}

// A number at the display size, a size down when the frame is too narrow for it.
function useFit(text: string) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const fit = () => {
      delete el.dataset.small;
      if (el.scrollWidth > el.clientWidth) el.dataset.small = "";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, [text]);
  return ref;
}

type Card = z.infer<typeof schemas.Board.props>["items"][number];
type Move = {
  card: string | number;
  title: string;
  from: string;
  to: string;
  ref?: string | null | undefined;
  act?: Act;
};
const cardKey = (card: Card) => card.id ?? card.title;

function CardContent({ card, waiting }: { card: Card; waiting: Move | undefined }) {
  const agent = useAgents()(card.title);
  return (
    <>
      <span className="card-title" style={agent?.style}>
        {agent?.mark}
        {card.title}
      </span>
      {(card.facts || card.ref || waiting) && (
        <span className="card-foot">
          {waiting && <span className="card-moved">from {waiting.from}</span>}
          {card.facts && (
            <span className="item-facts" title={card.facts}>
              {card.facts}
            </span>
          )}
          {card.ref && <RefButton value={card.ref} />}
        </span>
      )}
    </>
  );
}

function Comparison({
  compare,
  value,
  format,
}: {
  compare: { value: number; label: string } | undefined;
  value: number | string | null;
  format: Format;
}) {
  if (!compare || typeof value !== "number") return null;
  const change = value - compare.value;
  return (
    <span className="stat-compare">
      <b>
        {change > 0 ? "▲" : change < 0 ? "▼" : "="}{" "}
        {compare.value
          ? `${Math.abs((change / compare.value) * 100).toFixed(1)}%`
          : formatted(Math.abs(change), format)}
      </b>{" "}
      · {compare.label} {formatted(compare.value, format)}
    </span>
  );
}

type TreeItem = z.infer<typeof schemas.Tree.props>["items"][number];
type TreeNode = { name: string; path: string; item?: TreeItem; children: Map<string, TreeNode> };
function buildTree(items: TreeItem[]) {
  const root: TreeNode = { name: "", path: "", children: new Map() };
  for (const item of items) {
    let node = root;
    for (const part of item.path.split("/").filter(Boolean)) {
      const path = node.path ? `${node.path}/${part}` : part;
      if (!node.children.has(part)) node.children.set(part, { name: part, path, children: new Map() });
      node = node.children.get(part)!;
    }
    node.item = item;
  }
  const compact = (node: TreeNode): TreeNode => {
    const only = node.children.size === 1 ? [...node.children.values()][0] : undefined;
    if (node !== root && !node.item && only && only.children.size)
      return compact({ ...only, name: `${node.name}/${only.name}` });
    return { ...node, children: new Map([...node.children].map(([key, child]) => [key, compact(child)])) };
  };
  return compact(root);
}

const leaves = (node: TreeNode): TreeItem[] =>
  node.children.size ? [...node.children.values()].flatMap(leaves) : node.item ? [node.item] : [];
function visibleTreeRows(tree: TreeNode, open: Set<string>) {
  const rows: { node: TreeNode; depth: number; path: string; size: number; position: number; siblings: number }[] = [];
  const walk = (node: TreeNode, depth: number) => {
    let position = 0;
    for (const child of node.children.values()) {
      rows.push({
        node: child,
        depth,
        path: child.path,
        size: child.children.size,
        position: ++position,
        siblings: node.children.size,
      });
      if (child.children.size && open.has(child.path)) walk(child, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

function treeSummary(node: TreeNode, format: Format) {
  if (!node.children.size) return { count: 0, text: formatted(node.item?.value, format) };
  const under = leaves(node);
  const sum = under.some((l) => typeof l.value === "number") ? under.reduce((s, l) => s + (l.value ?? 0), 0) : null;
  return { count: under.length, text: sum === null ? "" : formatted(sum, format) };
}

function TreeDetails({ item }: { item: TreeItem | undefined }) {
  if (!item?.status && !item?.ref) return null;
  return (
    <span className="item-end">
      {item.status && <StatusMark status={item.status} />}
      {item.ref && <RefButton value={item.ref} />}
    </span>
  );
}

export const display: Renderers<typeof schemas> = {
  ...graph,
  ...dated,

  CommitGraph: (view) => {
    const { nodes } = view.props;
    const selection = useSelection(view, nodes);
    const select = (id: string, now = false) => {
      const node = nodes.find((item) => item.id === id);
      if (node) selection.select(node, now);
    };
    return (
      <CommitGraph
        nodes={nodes}
        selected={nodes.find(selection.is)?.id}
        pressMode={view.bindings?.selected ? "repeat" : "direct"}
        onSelect={select}
        onActivate={(id) => select(id, true)}
        renderRow={(node) => (
          <span
            className="git-graph-content display-commit"
            title={[node.label, node.facts].filter(Boolean).join(" · ")}
          >
            <span className="git-subject">{node.label}</span>
            {node.facts && <span className="git-graph-name">{node.facts}</span>}
          </span>
        )}
      />
    );
  },

  Status: ({ props }) => (
    <span className="display-status">
      <StatusMark status={props.status} {...(props.label === undefined ? {} : { label: props.label })} />
    </span>
  ),

  Stat: ({ props }) => {
    const f = props.format ?? "number";
    const trend = props.trend?.map((t) => (typeof t === "number" ? t : t.value));
    const fit = useFit(formatted(props.value, f));
    return (
      <div className="stat">
        <span className="label">{props.label}</span>
        <div className="stat-reading">
          <span className="stat-value" ref={fit}>
            <span className="stat-number">{formatted(props.value, f)}</span>
            {props.unit && <small>{props.unit}</small>}
          </span>
          {trend && trend.length > 1 && <Trend values={trend} />}
        </div>
        <Comparison compare={props.compare} value={props.value} format={f} />
      </div>
    );
  },

  Meter: ({ props }) => {
    const share = (n: number) => `${Math.min(100, Math.max(0, (n / (props.total || 1)) * 100))}%`;
    const f = props.format ?? "number";
    return (
      <div
        className="meter"
        role="meter"
        aria-label={props.label}
        aria-valuenow={props.value}
        aria-valuemin={0}
        aria-valuemax={props.total}
      >
        <span className="label">{props.label}</span>
        <span className="meter-reading">
          <b>{formatted(props.value, f)}</b> / {formatted(props.total, f)}
          {props.pending ? <span className="meter-pending"> · {formatted(props.pending, f)} pending</span> : null}
        </span>
        <span className="meter-bar">
          <i className="meter-done" style={{ width: share(props.value) }} />
          {props.pending ? <i className="meter-wait" style={{ width: share(props.pending) }} /> : null}
        </span>
      </div>
    );
  },

  List: (view) => {
    const agentOf = useAgents();
    const { items } = view.props;
    const selection = useSelection(view, items);
    return (
      <ul className="view-list" role="listbox" aria-label="items">
        {items.map((item, i) => (
          <li
            key={i}
            role="option"
            tabIndex={0}
            aria-selected={selection.is(item)}
            onClick={() => selection.select(item)}
            onKeyDown={rowKeys((now) => selection.select(item, now))}
          >
            <span className="item-main">
              <span className="item-title" style={agentOf(item.title)?.style}>
                {agentOf(item.title)?.mark}
                {item.title}
              </span>
              {item.text && <span className="item-text">{item.text}</span>}
              {item.facts && (
                <span className="item-facts" title={item.facts}>
                  {item.facts}
                </span>
              )}
            </span>
            <span className="item-end">
              {item.status && <StatusMark status={item.status} />}
              {item.ref && <RefButton value={item.ref} />}
            </span>
          </li>
        ))}
        {items.length === 0 && <li className="empty">{view.props.empty ?? "Nothing here."}</li>}
      </ul>
    );
  },

  Tree: (view) => {
    const tree = buildTree(view.props.items);
    const [open, setOpen] = useState(() => new Set([...tree.children.values()].map((n) => n.path)));
    const selection = useSelection(view, view.props.items);
    const toggle = (path: string) =>
      setOpen((now) => (now.has(path) ? new Set([...now].filter((p) => p !== path)) : new Set(now).add(path)));
    const rows = visibleTreeRows(tree, open);
    const [focused, setFocused] = useState("");
    const active =
      rows.find((row) => row.path === focused) ??
      rows.find(({ node }) => selection.is(node.item ?? { path: node.path })) ??
      rows[0];
    const f = view.props.format ?? "number";
    return (
      <ul className="view-tree" role="tree" aria-label="tree">
        {rows.map(({ node, depth, position, siblings }, index) => {
          const folder = node.children.size > 0;
          const { count, text } = treeSummary(node, f);
          const target = node.item ?? { path: node.path };
          const press = (now?: boolean) => {
            if (folder && !now) toggle(node.path);
            selection.select(target, now);
          };
          return (
            <li
              key={node.path}
              role="treeitem"
              tabIndex={active?.path === node.path ? 0 : -1}
              onFocus={() => setFocused(node.path)}
              aria-posinset={position}
              aria-setsize={siblings}
              aria-level={depth + 1}
              aria-expanded={folder ? open.has(node.path) : undefined}
              aria-selected={selection.is(target)}
              style={{ "--depth": depth } as CSSProperties}
              onClick={() => press()}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") return rowKeys(press)(e);
                const action = treeAction(e.key, index, rows, open);
                if (!action) return;
                e.preventDefault();
                if ("toggle" in action) toggle(action.toggle);
                else (e.currentTarget.parentElement?.children[action.go] as HTMLElement | undefined)?.focus();
              }}
            >
              <span className="tree-summary">
                <span className="tree-name" title={node.path}>
                  {node.name}
                </span>
                {folder && <span className="tree-count">{count}</span>}
                {text && <span className="tree-value">{text}</span>}
              </span>
              <TreeDetails item={node.item} />
            </li>
          );
        })}
      </ul>
    );
  },

  Board: (view) => {
    const { items } = view.props;
    const { draft, actsOf, withdraw } = useView();
    const isRef = useIsRef();
    const agentOf = useAgents();
    const selection = useSelection(view, items);
    const carry = useCarried(view, "move");
    const proposing = proposes(view, "move");
    const movable = !!view.bindings?.moves || !!carry;
    const [held, setMoves] = useHeld<unknown>(view.props.moves, view.bindings?.moves);
    const [over, setOver] = useState<string | null>(null);
    const board = useRef<HTMLDivElement>(null);
    const recorded = Array.isArray(held) ? (held as Move[]) : [];
    // A move proposed through the composer is its act there: pending, it is drawn in place; recorded, the card stays put
    // until its status reads where the human put it.
    const proposed = actsOf(view.element).flatMap((act): Move[] => {
      const { item, column, from } = (act.event ?? {}) as { item?: Card; column?: string; from?: string };
      const card = item && items.find((c) => cardKey(c) === cardKey(item));
      const shown = act.status === "pending" || (act.status === "recorded" && card?.status === from);
      return card && column && from && shown
        ? [{ card: cardKey(card), title: card.title, from, to: column, ref: card.ref, act }]
        : [];
    });
    // A move stays pending until the card's recorded status is where the human put it.
    const moves = proposing
      ? proposed
      : recorded.filter((m) => items.some((c) => cardKey(c) === m.card && c.status !== m.to));
    useEffect(() => {
      if (!proposing && moves.length !== recorded.length) setMoves(moves);
    }, [moves.length, recorded.length]);
    const columns = [...new Set([...(view.props.columns ?? []), ...items.map((i) => i.status)])];
    const pending = (card: Card) => moves.find((m) => m.card === cardKey(card));
    const place = (card: Card) => pending(card)?.to ?? card.status;
    const move = (card: Card, to: string) => {
      const rest = moves.filter((m) => m.card !== cardKey(card));
      if (proposing) {
        for (const m of moves) if (m.card === cardKey(card) && m.act?.status === "pending") withdraw(m.act.id);
        if (to !== card.status) carry!({ item: card, column: to, from: card.status });
      } else
        setMoves(
          to === card.status
            ? rest
            : [...rest, { card: cardKey(card), title: card.title, from: card.status, to, ref: card.ref }],
        );
      following.current = { card: String(cardKey(card)), to };
    };
    // A moved card keeps focus once it is drawn in its new column, which for a proposed move is after the act arrives.
    const following = useRef<{ card: string; to: string } | null>(null);
    useLayoutEffect(() => {
      if (!following.current) return;
      const { card, to } = following.current;
      const moved = board.current?.querySelector<HTMLElement>(
        `.board-column[aria-label="${CSS.escape(to)}"] [data-card="${CSS.escape(card)}"]`,
      );
      if (moved) {
        moved.focus();
        following.current = null;
      }
    });
    return (
      <div className="board-frame">
        <div ref={board} className="board" data-movable={movable || undefined}>
          {columns.map((column) => {
            const cards = items.filter((i) => place(i) === column);
            return (
              <section
                key={column}
                className="board-column"
                aria-label={column}
                data-over={over === column || undefined}
                onDragOver={(e) => {
                  if (!movable) return;
                  e.preventDefault();
                  setOver(column);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  const card = items[Number(e.dataTransfer.getData("text/x-card"))];
                  setOver(null);
                  if (card) move(card, column);
                }}
              >
                <h4>
                  {agentOf(column) ? (
                    <span className="card-title" style={agentOf(column)!.style}>
                      {agentOf(column)!.mark}
                      {column}
                    </span>
                  ) : (
                    <StatusMark status={column} />
                  )}
                  <span className="board-count">{cards.length}</span>
                </h4>
                <div className="board-cards" role="listbox" aria-label={column}>
                  {cards.map((card) => {
                    const moved = pending(card);
                    const waiting = moved && (!moved.act || moved.act.status === "pending");
                    return (
                      <div
                        key={String(cardKey(card))}
                        className="card"
                        role="option"
                        tabIndex={0}
                        data-card={String(cardKey(card))}
                        data-pending={waiting ? "" : undefined}
                        draggable={movable}
                        aria-selected={selection.is(card)}
                        title={movable ? keyTitle(KEYS.view.card) : undefined}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/x-card", String(items.indexOf(card)));
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => selection.select(card)}
                        onKeyDown={(e) => {
                          if (movable && e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
                            e.preventDefault();
                            const to = columns[columns.indexOf(place(card)) + (e.key === "ArrowLeft" ? -1 : 1)];
                            if (to) move(card, to);
                            return;
                          }
                          if (movable && e.key === "Escape" && waiting) return move(card, card.status);
                          rowKeys((now) => selection.select(card, now))(e);
                        }}
                      >
                        <CardContent card={card} waiting={waiting ? moved : undefined} />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <Pending
          count={proposing ? 0 : moves.length}
          noun="moves"
          verb="Draft moves"
          onDraft={async () => {
            if (!carry)
              return draft(
                moves.map((m) => `Move “${m.title}” to ${m.to}`).join("\n"),
                moves.flatMap((m) => (isRef(m.ref) ? [m.ref] : [])),
              );
            for (const m of moves)
              await carry({ item: items.find((c) => cardKey(c) === m.card), column: m.to, from: m.from });
          }}
          onUndo={() => setMoves([])}
          lines={moves.map((m) => (
            <li key={String(m.card)}>
              <span className="pending-what">“{m.title}”</span>
              <span className="pending-change">
                <s>{m.from}</s> → <b>{m.to}</b>
              </span>
              <button
                type="button"
                className="pending-undo"
                aria-label={`Take back the move of ${m.title}`}
                onClick={() => setMoves(moves.filter((x) => x !== m))}
              >
                ×
              </button>
            </li>
          ))}
        />
      </div>
    );
  },

  Steps: ({ props }) => (
    <ol className="steps">
      {props.items.map((step, i) => (
        <li key={i} data-tone={tone(step.status)}>
          <span className="step-n">{String(i + 1).padStart(2, "0")}</span>
          <span className="item-main">
            <span className="item-title">{step.title}</span>
            {step.text && <span className="item-text">{step.text}</span>}
            {step.facts && (
              <span className="item-facts" title={step.facts}>
                {step.facts}
              </span>
            )}
          </span>
          <span className="item-end">
            <StatusMark status={step.status} />
            {step.ref && <RefButton value={step.ref} />}
          </span>
        </li>
      ))}
    </ol>
  ),
};
