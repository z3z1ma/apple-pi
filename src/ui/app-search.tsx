import { useRef, type KeyboardEvent } from "react";
export const modified = (event: KeyboardEvent) => event.metaKey || event.ctrlKey || event.altKey;
// Keep anchors and their sibling controls native. Move real focus, not the current page.
export function move(event: KeyboardEvent, step: string) {
  const list = event.currentTarget.closest<HTMLElement>("[data-view-list]")!;
  const rows = Array.from(list.querySelectorAll<HTMLElement>("a.place, button[data-app]"));
  const target = event.target as HTMLElement;
  const focused = target.closest<HTMLElement>("button[data-app]") ?? target.closest(".place-row")?.querySelector("a");
  const index = focused ? rows.indexOf(focused) : -1;
  const search = list.querySelector<HTMLInputElement>(".places-find input");
  if (step === "ArrowUp" && index === 0 && search) return search.focus();
  const next = {
    Home: 0,
    End: -1,
    ArrowDown: Math.min(index + 1, rows.length - 1),
    ArrowUp: index < 0 ? -1 : index - 1,
  }[step];
  if (next !== undefined) rows.at(next)?.focus();
}

export function FindView({
  query,
  openFirst,
  change,
  count,
  total,
  library = false,
  placeholder,
}: {
  query: string;
  openFirst: (split: boolean) => void;
  change: (query: string) => void;
  count: number;
  total: number;
  library?: boolean;
  placeholder?: string;
}) {
  const field = useRef<HTMLInputElement>(null);
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || modified(event)) return;
    if (event.key === "Escape" && query) change("");
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") move(event, event.key);
    else if (event.key === "Enter") openFirst(event.shiftKey);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <div className="places-find">
      <input
        type="text"
        autoFocus={library && !matchMedia("(pointer: coarse)").matches}
        ref={field}
        placeholder={placeholder ?? (library ? "Name, agent, format or revision" : "Find an app")}
        aria-label={library ? "Search apps" : "Find an app"}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => change(event.currentTarget.value)}
        onKeyDown={keys}
      />
      {query && (
        <button
          className="places-clear"
          aria-label="Clear search"
          onClick={() => {
            change("");
            field.current?.focus();
          }}
        >
          ×
        </button>
      )}
      {(library || query) && (
        <span className="count" role="status">
          {count} of {total}
        </span>
      )}
    </div>
  );
}
