import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { AppField, AppSettings, WorkerTarget } from "../core/page-api.d.ts";
import { loadOptions, useOptions } from "./app-options.ts";

type Field = Extract<AppField, { type: "picker" }>;
type Values = AppSettings["values"];
type Options = Awaited<ReturnType<typeof loadOptions>>;
export type Props = {
  field: Field;
  target: WorkerTarget;
  values: Values;
  change: (value: string) => void;
  pending: Dispatch<SetStateAction<number>>;
};

// Reset all downstream choices in the same edit, not in a later effect.
export function patchSettings(fields: AppField[], before: Values, key: string, value: Values[string]) {
  if (before[key] === value) return before;
  const next = { ...before, [key]: value };
  const changed = new Set([key]);
  for (const field of fields) {
    if (field.type !== "picker" || !field.dependsOn?.some((k) => changed.has(k))) continue;
    next[field.key] = field.default;
    changed.add(field.key);
  }
  return next;
}
function Matches({
  rows,
  select,
  field,
  value,
}: {
  rows: Options;
  select: (value: string) => void;
  field: Field;
  value: string;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = rows.filter((o) => (o.label + " " + o.value).toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    (search.current ?? list.current?.querySelector("button"))?.focus();
  }, []);
  if (!rows.length) return <span role="status">No matches</span>;
  return (
    <div
      className="setting-matches"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const buttons = Array.from(list.current!.querySelectorAll("button"));
        const index = buttons.indexOf(e.target as HTMLButtonElement);
        if (e.key === "Enter" && e.target === search.current) {
          e.preventDefault();
          buttons[0]?.click();
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const next = index + (e.key === "ArrowDown" ? 1 : -1);
        (next < 0 ? search.current : buttons[next])?.focus();
      }}
    >
      {rows.length > 6 && (
        <input
          ref={search}
          type="search"
          aria-label={"Filter " + field.label}
          placeholder={"Filter " + rows.length + " options"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div ref={list} className="setting-results" role="group" aria-label={field.label}>
        {matches.map((o) => (
          <button
            type="button"
            key={o.value}
            title={o.value}
            aria-pressed={value === o.value}
            onClick={() => select(o.value)}
          >
            <bdi>{o.label}</bdi>
          </button>
        ))}
        {!matches.length && <span role="status">No matches</span>}
      </div>
    </div>
  );
}
function usePicker({ field, target, values, change, pending }: Props) {
  const label = useId();
  const page = useOptions(target);
  const value = String(values[field.key]);
  const dependencies = Object.fromEntries((field.dependsOn ?? []).map((key) => [key, String(values[key])]));
  const blocked = Object.values(dependencies).includes("");
  const action = useRef<HTMLButtonElement>(null);
  const [manual, edit] = useState(false);
  const [error, fail] = useState("");
  const [rows, show] = useState<Options>();
  const [request, setRequest] = useState<AbortController>();
  useEffect(() => () => request?.abort(), [request]);
  function select(next: string) {
    change(next);
    show(undefined);
    fail("");
    action.current?.focus({ preventScroll: true });
  }
  async function load() {
    if (!page || request) return;
    const controller = new AbortController();
    pending((n) => n + 1);
    setRequest(controller);
    fail("");
    edit(false);
    try {
      const options = await loadOptions(page, field.key, dependencies, controller.signal);
      if (controller.signal.aborted) return;
      if (options.length === 1 && !value) select(options[0]!.value);
      else show(options);
    } catch (e) {
      if (!controller.signal.aborted) fail((e as Error).message);
    } finally {
      pending((n) => n - 1);
      setRequest(undefined);
    }
  }
  const canEdit = field.manual && !blocked && !manual && !request;
  return { canEdit, blocked, label, page, value, action, manual, edit, error, fail, rows, show, request, select, load };
}
function PickerActions({ field, picker }: { field: Field; picker: ReturnType<typeof usePicker> }) {
  const { blocked, page, action, value, request, rows, show, load, canEdit, edit, fail, select } = picker;
  const toggle = () => {
    if (request) request.abort();
    else if (rows) show(undefined);
    else void load();
  };
  return (
    <div>
      {page && (
        <button
          type="button"
          ref={action}
          disabled={blocked}
          className={value ? "link" : "btn"}
          aria-expanded={!!rows}
          onClick={toggle}
        >
          {request ? "Cancel lookup" : rows ? "Close list" : field.action}
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          className="link"
          onClick={() => {
            show(undefined);
            fail("");
            edit(true);
          }}
        >
          Enter manually
        </button>
      )}
      {value && !request && (
        <button
          type="button"
          className="link"
          aria-label={"Clear " + field.label}
          onClick={() => {
            edit(false);
            select("");
          }}
        >
          Clear
        </button>
      )}
    </div>
  );
}
export function Picker(props: Props) {
  const { field, change } = props;
  const picker = usePicker(props);
  const { label, value, manual, rows, error, select } = picker;
  return (
    <div
      role="group"
      className="setting-picker"
      aria-labelledby={label}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing || !rows) return;
        e.preventDefault();
        e.stopPropagation();
        picker.show(undefined);
        picker.action.current?.focus();
      }}
    >
      <div className="app-setting-row">
        <span>
          <bdi id={label}>{field.label}</bdi>
          {field.description && (
            <small>
              <bdi>{field.description}</bdi>
            </small>
          )}
        </span>
        <div className="setting-choice">
          {manual ? (
            <input
              type="text"
              autoFocus
              maxLength={512}
              aria-labelledby={label}
              value={value}
              onChange={(e) => change(e.target.value)}
            />
          ) : (
            value && <bdi>{value}</bdi>
          )}
          <PickerActions field={field} picker={picker} />
        </div>
      </div>
      {error && (
        <div role="alert">
          <bdi>{error}</bdi>
        </div>
      )}
      {rows && <Matches {...{ rows, select, field, value }} />}
    </div>
  );
}
