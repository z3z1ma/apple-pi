import { useRef } from "react";

export function TaskSearch({
  value,
  change,
  decisions = false,
}: {
  value: string;
  change: (value: string) => void;
  decisions?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="mail-search" role="search" onClick={() => field.current?.focus()}>
      <svg aria-hidden="true" viewBox="0 0 20 20">
        <circle cx="8.5" cy="8.5" r="5.75" />
        <path d="m13 13 4.5 4.5" />
      </svg>
      <input
        ref={field}
        type="search"
        autoComplete="off"
        spellCheck={false}
        maxLength={512}
        value={value}
        aria-label={decisions ? "Search task decisions" : "Search task messages"}
        placeholder={decisions ? "Search questions, answers or updates" : "Search by text, author or ID"}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (value) change("");
          else e.currentTarget.blur();
        }}
      />
      {value && (
        <button
          type="button"
          aria-label={decisions ? "Clear decision search" : "Clear message search"}
          onClick={() => change("")}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20">
            <path d="m5 5 10 10M15 5 5 15" />
          </svg>
        </button>
      )}
    </div>
  );
}
