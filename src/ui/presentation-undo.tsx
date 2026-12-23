// A short grace period for presentation changes, never agent execution or coordination actions.
import { useEffect, useSyncExternalStore } from "react";
import "./presentation-undo.css";

type Undo = { label: string; undo: () => void };
let pending: Undo | null = null;
let timer: ReturnType<typeof setTimeout>;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function replace(next: Undo | null) {
  clearTimeout(timer);
  pending = next;
  for (const listener of listeners) listener();
  if (next) timer = setTimeout(() => replace(null), 10_000);
}
export function offerUndo(label: string, undo: () => void) {
  replace({ label, undo });
}
export function PresentationUndo() {
  const item = useSyncExternalStore(subscribe, () => pending);
  useEffect(() => {
    const dismiss = () => replace(null);
    addEventListener("paneactivate", dismiss);
    return () => removeEventListener("paneactivate", dismiss);
  }, []);
  if (!item) return null;
  return (
    <div className="presentation-undo">
      <span role="status">{item.label}</span>
      <button className="btn small" onClick={() => (replace(null), item.undo())}>
        Undo
      </button>
      <button className="link" aria-label="Dismiss undo" onClick={() => replace(null)}>
        ×
      </button>
    </div>
  );
}
