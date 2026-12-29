import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { HostState, SupervisorSettings } from "../browser-contract.ts";
import { useModelCatalog } from "./model-catalog.ts";
import { saveSupervisorSettings } from "./api.ts";
import { Live } from "./facts.ts";
import { EFFORTS } from "./model-efforts.ts";

type Props = { state: HostState; settings: SupervisorSettings };

function choices(current: string, values: string[]) {
  return current && !values.includes(current) ? [current, ...values] : values;
}

function ReviewModel({ settings, state }: Props) {
  const [model, setModel] = useState(settings.model);
  const catalog = useModelCatalog(true, state.modelRevision);
  return (
    <>
      <div className="sv-model">
        <label>
          Model
          <select name="model" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">Host default · {state.model || "Not set"}</option>
            {model && !catalog?.some((row) => row.model === model) && (
              <option hidden value={model}>
                {model}
              </option>
            )}
            {catalog?.map(({ model: id }) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        <label>
          Effort
          <select name="effort" defaultValue={settings.effort}>
            <option value="">Default · {state.defaultEffort}</option>
            {choices(settings.effort, EFFORTS).map((level) => (
              <option key={level} value={level}>
                {level[0]!.toUpperCase() + level.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>Model and effort apply from the next inference.</p>
      {!catalog?.length && (
        <p role="status">{catalog ? "Model list unavailable. Reopen settings to retry." : "Loading models…"}</p>
      )}
    </>
  );
}

function ReviewTriggers({ settings, state }: Props) {
  const [enabled, enable] = useState(settings.enabled);
  const [interval, minutes] = useState(String(settings.intervalMinutes));
  const [output, tokens] = useState(String(settings.outputTokens));
  const [settled, settle] = useState(settings.settled);
  const inactive = enabled && !settled && interval === "0" && output === "0";
  return (
    <>
      <div className="sv-automation">
        <label className="sv-switch">
          Automatic reviews
          <input
            type="checkbox"
            role="switch"
            name="enabled"
            checked={enabled}
            onChange={(e) => enable(e.target.checked)}
          />
        </label>
        <p>
          {enabled
            ? "Supervisor can run commands, wake agents and start billable work."
            : "Current reviews continue. You can still request reviews. Work done while off won’t trigger a review later."}
        </p>
        {state.supervisorPaused && <p className="attn-fact">Supervisor is paused. Saving won’t resume reviews.</p>}
      </div>
      <div className="sv-thresholds">
        <label>
          Review interval (minutes)
          <input
            name="intervalMinutes"
            type="number"
            inputMode="numeric"
            required
            min={0}
            max={1440}
            value={interval}
            onChange={(e) => minutes(e.target.value)}
          />
        </label>
        <label>
          Worker output (tokens)
          <input
            name="outputTokens"
            type="number"
            inputMode="numeric"
            required
            min={0}
            max={100000000}
            value={output}
            onChange={(e) => tokens(e.target.value)}
          />
        </label>
      </div>
      <p>
        Review periodically while workers run or after this many output tokens. Set either value to 0 to disable that
        trigger.
      </p>
      <label className="sv-switch">
        Review when human-directed work settles
        <input
          type="checkbox"
          role="switch"
          name="settled"
          checked={settled}
          onChange={(e) => settle(e.target.checked)}
        />
      </label>
      {inactive && (
        <p className="attn-fact" role="status">
          All triggers are off. Only manual reviews will run.
        </p>
      )}
    </>
  );
}

function ReviewTiming({ settings }: { settings: SupervisorSettings }) {
  const [limit, setLimit] = useState(String(settings.limitMinutes));
  return (
    <>
      <div className="sv-thresholds">
        <label>
          Warn after (minutes)
          <input
            name="warningMinutes"
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={Number(limit) >= 2 ? Math.min(29, Number(limit) - 1) : 29}
            defaultValue={settings.warningMinutes}
          />
        </label>
        <label>
          Stop after (minutes)
          <input
            name="limitMinutes"
            type="number"
            inputMode="numeric"
            required
            min={2}
            max={30}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </label>
      </div>
      <p>
        Starting with the next review, Supervisor gets a warning to report before the hard stop (2–30 minutes). Both
        times count from the start of each review, including waits.
      </p>
    </>
  );
}

function SettingsDialog({ settings, state, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useContext(Live);
  // Live updates must not replace either the draft or the snapshot it was edited against.
  const [expected] = useState(settings);
  const [pending, wait] = useState(false);
  const [error, fail] = useState("");
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    wait(true);
    fail("");
    try {
      await saveSupervisorSettings(expected, {
        enabled: data.has("enabled"),
        settled: data.has("settled"),
        intervalMinutes: Number(data.get("intervalMinutes")),
        outputTokens: Number(data.get("outputTokens")),
        warningMinutes: Number(data.get("warningMinutes")),
        limitMinutes: Number(data.get("limitMinutes")),
        model: String(data.get("model")),
        effort: String(data.get("effort")),
      });
      dialog.current?.close();
    } catch (cause) {
      fail(String(cause));
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="sv-settings"
      aria-label="Supervisor settings"
      onClose={close}
      onCancel={(e) => {
        if (pending) e.preventDefault();
      }}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (live && !pending) void save(e.currentTarget);
        }}
      >
        <h2>Supervisor settings</h2>
        <fieldset disabled={pending}>
          <ReviewTriggers settings={expected} state={state} />
          <ReviewTiming settings={expected} />
          <ReviewModel settings={expected} state={state} />
        </fieldset>
        {error && (
          <p className="fail-fact" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button className="btn" type="button" disabled={pending} onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="btn primary" disabled={!live || pending}>
            {pending ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ReviewSettings(props: Props) {
  const [open, show] = useState(false);
  return (
    <>
      <button className="btn" aria-haspopup="dialog" onClick={() => show(true)}>
        Settings
      </button>
      {open && <SettingsDialog {...props} close={() => show(false)} />}
    </>
  );
}
