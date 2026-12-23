import "./session-actions.css";

export function SessionActions({
  kind,
  minimize,
  close,
  disabled,
}: {
  kind: "terminal" | "tab";
  minimize: () => void;
  close?: (() => void) | undefined;
  disabled?: boolean;
}) {
  const keep = `Only leave this view. The ${kind} stays open for everyone.`;
  const end = `Close this ${kind} for everyone after confirmation`;
  return (
    <div className="session-actions">
      <button type="button" className="btn" onClick={minimize} title={keep} aria-description={keep}>
        Minimize
      </button>
      {close && (
        <button
          type="button"
          className="btn stop"
          onClick={close}
          disabled={disabled}
          title={end}
          aria-description={end}
          aria-haspopup="dialog"
        >
          Close
        </button>
      )}
    </div>
  );
}
