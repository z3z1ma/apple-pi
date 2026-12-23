// The workspace file browser's paths are slash-separated, relative to the selected project directory;
// the empty path denotes its root directory.
export type CodebaseEntry = { path: string; name: string; dir: boolean };
export type CodebaseEntries = { entries: CodebaseEntry[]; total: number };
export type CodebaseFile = {
  preview?: { project: boolean; image: string | undefined; size: number };
  identity?: string;
  path: string;
  text: string;
  revision: string;
};
// Match offsets are zero-based Unicode code point positions in the original path.
export type CodebaseSearch = { paths: string[]; matches: Record<string, number[]> };
export type CodebaseSave =
  | { ok: true; revision: string }
  | { ok: false; conflict: true; text: string; revision: string };

// One hit per matching line. Column is one-based in the original line; ranges are zero-based,
// half-open offsets into text. Both count UTF-16 code units (as JS string slicing does).
export type CodebaseGrepMatch = {
  path: string;
  line: number;
  column: number;
  text: string;
  ranges: [number, number][];
};
export type CodebaseGrep = { matches: CodebaseGrepMatch[]; truncated: boolean };
