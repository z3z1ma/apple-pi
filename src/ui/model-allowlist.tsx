import { useState } from "react";
import "./model-allowlist.css";

type Props = { models: string[]; value: string[]; onChange: (ids: string[]) => void };

export function ModelAllowlist(props: Props) {
  const [open, setOpen] = useState(false);
  const count = props.value.length;
  return (
    <details
      className="model-allowlist"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        setOpen(false);
        event.currentTarget.querySelector("summary")?.focus();
      }}
    >
      <summary>
        Models shown · <span aria-live="polite">{count ? `${count} selected` : "All models"}</span>
      </summary>
      {open && <ModelChoices {...props} />}
    </details>
  );
}

function ModelChoices({ models, value, onChange }: Props) {
  const [query, setQuery] = useState("");
  const [filterSelected, setSelectedOnly] = useState(false);
  const selectedOnly = filterSelected && value.length > 0;
  const selected = new Set(value);
  const available = new Set(models);
  const missing = value.filter((id) => !available.has(id));
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = [...missing, ...models].filter(
    (id) => (!selectedOnly || selected.has(id)) && terms.every((term) => id.toLowerCase().includes(term)),
  );
  const additions = matches.filter((id) => !selected.has(id));
  function change(next: string[]) {
    if (!next.length || !value.length) setSelectedOnly(false);
    onChange(next);
  }
  return (
    <div className="provider-flow">
      <p className="provider-note">
        Select models to limit pickers and <code>models.tsv</code>. Leave all unchecked to show every available model.
      </p>
      <input
        type="text"
        aria-label="Filter by provider or model"
        placeholder="Filter by provider or model"
        spellCheck={false}
        autoCapitalize="none"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      <div className="provider-actions">
        <button
          type="button"
          className="btn"
          disabled={!additions.length}
          onClick={() => change([...value, ...additions])}
        >
          {additions.length ? `Add ${additions.length} ${additions.length === 1 ? "model" : "models"}` : "Add matches"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!value.length}
          aria-pressed={selectedOnly}
          onClick={() => setSelectedOnly(!selectedOnly)}
        >
          Selected only
        </button>
        <button type="button" className="btn" disabled={!value.length} onClick={() => change([])}>
          Clear selection
        </button>
      </div>
      <div className="model-choices" key={`${selectedOnly}:${query}`}>
        {!matches.length && (
          <p className="provider-note">
            {models.length || missing.length ? "No matching models." : "No models available."}
          </p>
        )}
        {matches.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={selected.has(id)}
              onChange={(event) => change(event.target.checked ? [...value, id] : value.filter((item) => item !== id))}
            />
            <span>
              <bdi>{id}</bdi>
              {!available.has(id) && " (unavailable)"}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
