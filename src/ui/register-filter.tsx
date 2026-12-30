import { useEffect, useRef } from "react";
import { Kbd, KEYS, plainFilterKey } from "./keys.tsx";

export function RegisterFilter({
  place,
  placeholder,
  maxLength,
  value,
  update,
  openFirst,
  focusResult,
}: {
  placeholder?: string;
  maxLength?: number;
  place: "tasks" | "catchUp" | "ideas" | "direction";
  value: string;
  update: (value: string) => void;
  openFirst: () => void;
  focusResult: (index: 0 | -1) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const selectQuery = place === "ideas" || place === "direction";
  const [label, clear] = {
    direction: ["Search direction", "Clear direction search"],
    ideas: ["Search ideas", "Clear idea search"],
    tasks: ["Filter tasks", "Clear task filter"],
    catchUp: ["Find in this feed", "Clear reply filter"],
  }[place];
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        !plainFilterKey(event) ||
        document.querySelector("dialog[open], [popover]:popover-open") ||
        !field.current?.getClientRects().length
      )
        return;
      event.preventDefault();
      field.current.focus();
      if (selectQuery) field.current.select();
    }
    // The agent rail also binds f. On indexes with their own search field, handle it before the rail.
    const capture = place !== "tasks";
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
        maxLength={maxLength}
        aria-keyshortcuts="f"
        value={value}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            update("");
            if (!selectQuery || !value) event.currentTarget.blur();
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            focusResult(event.key === "ArrowDown" ? 0 : -1);
          }
          if (event.key === "Enter") openFirst();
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
