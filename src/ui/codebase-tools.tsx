import { Kbd, KEYS } from "./keys.tsx";

const symbols = {
  search: "M11.5 6.75a4.75 4.75 0 1 1-9.5 0 4.75 4.75 0 1 1 9.5 0Zm-1.3 3.4L14 14",
  file: "M11 14H3V2h6l4 4v4M9 2v4h4M10 9.5a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-.5 1.4L13 14.4",
  changes: "M4 2v8m1-2c5 0 7-1 7-3M6 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8-9a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  chat: "M4 2h8q2 0 2 2v6q0 2-2 2H6l-4 2V4q0-2 2-2Z",
  ask: "M4 2h8q2 0 2 2v6q0 2-2 2H6l-4 2V4q0-2 2-2ZM6.5 5.5c0-2 3-2 3 0C9.5 7 8 6.5 8 8m0 1.6v.1",
  attach: "m13 8-5 5c-3.5 3.5-8.5-1.5-5-5l5.5-5.5c2.5-2.5 6 1 3.5 3.5l-5 5c-1.4 1.4-3.1-.4-1.8-1.8l4.4-4.4",
  split: "M2 2h12v12H2zM8 2v12m2-6h2m-1-1 1 1-1 1",
  files: "M3 2h10q1 0 1 1v10q0 1-1 1H3q-1 0-1-1V3q0-1 1-1Zm3 0v12",
  refresh: "M13 6A5.25 5.25 0 1 0 13 10m0-8v4H9",
  sessions:
    "M9 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM2 13c0-5 9-5 9 0m.5-10c2.5.5 2.5 4 0 4.5m.5 2.2c2 .5 2.5 1.7 2.5 3.3",
};

export function CodeIcon({ name }: { name: keyof typeof symbols }) {
  return (
    <svg
      aria-hidden="true"
      className="codebase-icon"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={symbols[name]} />
    </svg>
  );
}

export function SearchTools({ find }: { find: (mode: "file" | "grep") => void }) {
  return (
    <div className="codebase-toolbar-find" role="group" aria-label="Search codebase">
      <button
        type="button"
        className="codebase-find"
        aria-label="Find file"
        title="Find file"
        onClick={() => find("file")}
      >
        <CodeIcon name="file" />
        <span>Find file</span> <Kbd of={KEYS.codebase.quickFile} />
      </button>
      <button
        type="button"
        className="codebase-find"
        aria-label="Search text"
        title="Search text"
        onClick={() => find("grep")}
      >
        <CodeIcon name="search" />
        <span>Search text</span> <Kbd of={KEYS.codebase.grep} />
      </button>
    </div>
  );
}
