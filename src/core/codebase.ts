export type {
  CodebaseEntry,
  CodebaseEntries,
  CodebaseFile,
  CodebaseSearch,
  CodebaseGrepMatch,
  CodebaseGrep,
} from "./api-results.d.ts";

export type CodebaseSave =
  | { ok: true; revision: string }
  | { ok: false; conflict: true; text: string; revision: string };
