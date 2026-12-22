type Line = { path: string; depth: number; size: number | null };
type TreeAction = { go: number } | { toggle: string };

// Navigation follows the visible rows, including compacted paths and virtualized JSON.
export function treeAction(key: string, i: number, all: Line[], open: Set<string>): TreeAction | undefined {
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
