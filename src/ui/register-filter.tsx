import { useEffect, useRef } from "react";
import { Kbd, KEYS, typing } from "./keys.tsx";

export function RegisterFilter({
  place,
  placeholder,
  value,
  update,
  openFirst,
  focusResult,
}: {
  placeholder?: string;
  place: "tasks" | "observations" | "catchUp";
  value: string;
  update: (value: string) => void;
  openFirst: () => void;
  focusResult: (index: 0 | -1) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [label, clear] = {
    tasks: ["Filter tasks", "Clear task filter"],
    observations: ["Filter loaded observations", "Clear observation filter"],
    catchUp: ["Find in this feed", "Clear reply filter"],
  }[place];
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "f" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target) ||
        document.querySelector("dialog[open], [popover]:popover-open") ||
        !field.current?.getClientRects().length ||
        event.defaultPrevented
      )
        return;
      event.preventDefault();
      field.current.focus();
    }
    // The agent rail also binds f. On the reply index, handle it before the rail.
    const capture = place === "catchUp";
    addEventListener("keydown", onKey, capture);
    return () => removeEventListener("keydown", onKey, capture);
  }, [place]);

  return (
    <div className="filter">
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="6.5" cy="6.5" r="4" />
        <path d="m9.5 9.5 4 4" />
      </svg>
      <input
        ref={field}
        type="search"
        placeholder={placeholder ?? label}
        aria-label={label}
        aria-keyshortcuts="f"
        value={value}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            update("");
            event.currentTarget.blur();
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            focusResult(event.key === "ArrowDown" ? 0 : -1);
          }
          if (event.key === "Enter" && !event.nativeEvent.isComposing) openFirst();
        }}
        autoComplete="off"
        spellCheck={false}
      />
      {value ? (
        <button
          type="button"
          className="filter-clear"
          aria-label={clear}
          onClick={() => (update(""), field.current?.focus())}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : (
        <Kbd of={KEYS[place].filter} />
      )}
    </div>
  );
}
