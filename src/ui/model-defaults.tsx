import { useEffect, useState } from "react";
import type { ModelSettings } from "../browser-contract.ts";
import { modelSettings } from "./api.ts";
import { ModelAllowlist } from "./model-allowlist.tsx";
import { EFFORTS } from "./model-efforts.ts";

type Defaults = Pick<ModelSettings, "model" | "effort" | "allowed">;
function same(a: Defaults, b: Defaults) {
  return a.model === b.model && a.effort === b.effort && JSON.stringify(a.allowed) === JSON.stringify(b.allowed);
}

function ModelChoices({
  settings,
  value,
  edit,
}: {
  settings: ModelSettings;
  value: Defaults;
  edit: (change: Partial<Defaults>) => void;
}) {
  const { model, effort, allowed } = value;
  const included = new Set(allowed);
  const ids = settings.models.filter((id) => !included.size || included.has(id));
  return (
    <>
      <p className="provider-note">Model, effort and model list are shared with Pi. Saving here updates both apps.</p>
      <div className="provider-defaults">
        <label>
          Default model
          <select required value={model} onChange={(event) => edit({ model: event.target.value })}>
            <option value="">Choose a model…</option>
            {model && !ids.includes(model) && (
              <option disabled value={model}>
                {model} · Unavailable
              </option>
            )}
            {ids.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Default effort
          <select value={effort} onChange={(event) => edit({ effort: event.target.value })}>
            {EFFORTS.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
      </div>
      {model && (
        <p className="provider-note">
          {same(value, settings) ? "Default for new agents" : "Unsaved default for new agents"}: <bdi>{model}</bdi>
        </p>
      )}
      <ModelAllowlist models={settings.models} value={allowed} onChange={(next) => edit({ allowed: next })} />
    </>
  );
}

type Draft = { base: Defaults; value: Defaults };
function validate(settings: ModelSettings, draft: Draft | undefined) {
  const value = draft?.value ?? settings;
  const { model, allowed } = value;
  const changed = !same(value, settings);
  const conflict = changed && draft && !same(draft.base, settings);
  const valid = settings.models.includes(model) && (!allowed.length || allowed.includes(model));
  return { value, conflict, valid, changed };
}

function DefaultsForm({ settings, saved }: { settings: ModelSettings; saved: (next: ModelSettings) => void }) {
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [receipt, setReceipt] = useState<number>();
  const { value, conflict, valid, changed } = validate(settings, draft);
  const { model, effort, allowed } = value;
  const canSave = !busy && !conflict && valid && changed;
  function edit(change: Partial<Defaults>) {
    setError(undefined);
    setReceipt(undefined);
    const next = { ...value, ...change };
    setDraft(same(next, settings) ? undefined : { base: draft?.base ?? settings, value: next });
  }
  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await modelSettings({ model, effort, allowed, revision: settings.revision });
      saved(next);
      setDraft(undefined);
      setReceipt(next.revision);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save defaults. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="provider-flow"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <fieldset className="provider-flow" disabled={busy}>
        <ModelChoices settings={settings} value={value} edit={edit} />
        {model && !valid && <p role="alert">Include the default in the models shown or choose another default.</p>}
        {conflict && (
          <p role="alert">
            Defaults changed elsewhere.{" "}
            <button
              type="button"
              className="link"
              onClick={() => {
                setDraft(undefined);
                setError(undefined);
              }}
            >
              Load current defaults
            </button>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="provider-actions">
          <button type="submit" className="btn primary" disabled={!canSave}>
            {busy ? "Saving…" : "Save defaults"}
          </button>
          {receipt === settings.revision && (
            <p role="status" className="provider-result">
              Defaults saved.
            </p>
          )}
        </div>
      </fieldset>
    </form>
  );
}

export function ModelDefaults({ revision }: { revision: number }) {
  const [settings, setSettings] = useState<ModelSettings>();
  const [retry, setRetry] = useState(0);
  const [failed, fail] = useState(false);
  function accept(next: ModelSettings) {
    setSettings((current) => (current && current.revision > next.revision ? current : next));
  }
  useEffect(() => {
    let current = true;
    fail(false);
    void modelSettings().then(
      (next) => {
        if (current) accept(next);
      },
      () => {
        if (current) fail(true);
      },
    );
    return () => {
      current = false;
    };
  }, [revision, retry]);
  return (
    <>
      {failed && (
        <p role="alert">
          Could not load model settings.{" "}
          <button className="link" type="button" onClick={() => setRetry(retry + 1)}>
            Retry
          </button>
        </p>
      )}
      {!settings && !failed && <p role="status">Loading models…</p>}
      {settings &&
        (settings.models.length ? (
          <DefaultsForm settings={settings} saved={accept} />
        ) : (
          <p role="status">Sign in to a provider, then choose a default model to start agents.</p>
        ))}
    </>
  );
}
