import type { ReactNode } from "react";

// Shared by workspace links, view-local buttons and remote citations. The caller owns navigation.
const marks = {
  decision: "M10 1.5 18.5 10 10 18.5 1.5 10Z M6.5 10 9 12.5 13.5 8",
  task: "M5 3h10q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM6.5 10l2.3 2.4 4.8-5",
  state: "M10 2 18 6 10 10 2 6ZM2 6v8l8 4 8-4V6M10 10v8",
  message: "M6 15l-3 2V6q0-3 3-3h8q3 0 3 3v6q0 3-3 3H6ZM7 8h6m-6 3h4",
  file: "M5 2h6l5 5v10q0 1-1 1H5q-1 0-1-1V3q0-1 1-1Zm6 0v5h5M7 11h6m-6 3h4",
  view: "M4 3h12q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM2 7h16M8 7v10",
  entry: "M3 5l5 5-5 5m7 0h7",
  observation: "M1.5 10Q10-3 18.5 10 10 23 1.5 10ZM13 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  run: "M6 3l11 7-11 7Z",
  web: "M11 3h6v6m0-6L9 11M7 4H5q-2 0-2 2v9q0 2 2 2h9q2 0 2-2v-2",
  link: "M8 6l2-2a4.24 4.24 0 0 1 6 6l-2 2m-2 2-2 2a4.24 4.24 0 0 1-6-6l2-2m1 5 6-6",
};

export function RefFace({ value, children }: { value: string; children: ReactNode }) {
  const scheme = value.split(":", 1)[0]!;
  const kind = /^https?:/i.test(value) ? "web" : Object.hasOwn(marks, scheme) ? (scheme as keyof typeof marks) : "link";
  return (
    <>
      <svg
        className="ref-mark"
        data-kind={kind}
        aria-hidden="true"
        width="15"
        height="15"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={marks[kind]} />
      </svg>
      <span className="ref-copy">{children}</span>
    </>
  );
}
