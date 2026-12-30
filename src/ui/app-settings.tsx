import { useOptions } from "./app-options.ts";
import { Workspace } from "./views/host.tsx";
import { Picker, patchSettings, type Props as PropsOfPicker } from "./app-picker.tsx";
import { useContext, useEffect, useLayoutEffect, useState } from "react";
import type { AppField, AppSchedule, AppSettings, DayPlan, WorkerInfo, WorkerTarget } from "../core/page-api.d.ts";
import { interval, intervalLabel } from "../core/app-schedule.ts";
import { appSettings, type App } from "./api.ts";
import { Live } from "./time.tsx";
import "./app-settings.css";

const intervals = [15, 30, 60, 120, 240, 360];

function Times({ label, times, change }: { label: string; times: string[]; change: (times: string[]) => void }) {
  return (
    <div className="app-plan-times">
      {times.map((time, i) => (
        <span key={i}>
          <input
            type="time"
            required
            aria-label={`${label} time ${i + 1}`}
            value={time}
            ref={(input) => {
              input?.setCustomValidity(time && times.indexOf(time) !== i ? "Choose a different time." : "");
            }}
            onChange={(e) => change(times.with(i, e.target.value))}
          />
          {times.length > 1 && (
            <button
              type="button"
              aria-label={`Remove ${label.toLowerCase()} time ${i + 1}`}
              onClick={() => change(times.toSpliced(i, 1))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {times.length < 24 && (
        <button
          type="button"
          className="link"
          onClick={(e) => {
            const row = e.currentTarget.parentElement!;
            change([...times, ""]);
            requestAnimationFrame(() => row.querySelector<HTMLInputElement>("span:last-of-type input")?.focus());
          }}
        >
          Add time
        </button>
      )}
    </div>
  );
}
function planMode(plan: DayPlan) {
  if (!plan) return "off";
  if ("from" in plan) return "hours";
  if ("every" in plan) return intervals.includes(plan.every) ? String(plan.every) : "interval";
  return plan.times.length === 1 ? "daily" : plan.times.length === 2 ? "twice" : "times";
}
function newPlan(mode: string): DayPlan {
  switch (mode) {
    case "off":
      return null;
    case "hours":
      return { every: 15, from: "09:00", to: "17:00", outside: null };
    case "daily":
      return { times: ["09:00"] };
    case "twice":
      return { times: ["09:00", "17:00"] };
    case "times":
      return { times: ["09:00", "13:00", "17:00"] };
    case "interval":
      return { every: 45 };
    default:
      return { every: Number(mode) };
  }
}
type Hours = Extract<DayPlan, { from: string }>;
function WorkHours({ label, plan, change }: { label: string; plan: Hours; change: (plan: Hours) => void }) {
  return (
    <div className="app-plan-hours" role="group" aria-label={`${label} work hours`}>
      <label>
        From
        <input type="time" required value={plan.from} onChange={(e) => change({ ...plan, from: e.target.value })} />
      </label>
      <label>
        Until
        <input
          type="time"
          required
          value={plan.to}
          ref={(input) => {
            input?.setCustomValidity(
              plan.from && plan.to && plan.from >= plan.to ? "Choose a later time on the same day." : "",
            );
          }}
          onChange={(e) => change({ ...plan, to: e.target.value })}
        />
      </label>
      <label>
        Every (minutes)
        <input
          type="number"
          required
          min={1}
          max={1440}
          value={plan.every || ""}
          onChange={(e) => change({ ...plan, every: Number(e.target.value) })}
        />
      </label>
      <label>
        Outside (minutes)
        <input
          type="number"
          placeholder="Off"
          min={1}
          max={1440}
          value={plan.outside ?? ""}
          onChange={(e) => change({ ...plan, outside: e.target.value === "" ? null : Number(e.target.value) })}
        />
      </label>
    </div>
  );
}
function Day({ label, plan, change }: { label: string; plan: DayPlan; change: (plan: DayPlan) => void }) {
  // Keep the custom input mounted even while typing a number that matches a preset.
  const [custom, setCustom] = useState(planMode(plan) === "interval");
  const mode = custom ? "interval" : planMode(plan);
  return (
    <div className="app-plan-day">
      <label className="app-setting-row">
        <span>{label}</span>
        <select
          value={mode}
          onChange={(e) => {
            const value = e.target.value;
            setCustom(value === "interval");
            change(newPlan(value));
          }}
        >
          <option value="off">Off</option>
          <option value="hours">Work hours</option>
          <option value="daily">Once daily</option>
          <option value="twice">Twice daily</option>
          {intervals.map((n) => (
            <option key={n} value={n}>
              {intervalLabel(n)}
            </option>
          ))}
          <option value="times">Specific times</option>
          <option value="interval">Custom interval</option>
        </select>
      </label>
      {plan && "from" in plan && <WorkHours label={label} plan={plan} change={change} />}
      {plan && "times" in plan && <Times label={label} times={plan.times} change={(times) => change({ times })} />}
      {plan && "every" in plan && mode === "interval" && (
        <label className="app-plan-interval">
          Every{" "}
          <input
            aria-label={`${label} interval in minutes`}
            type="number"
            required
            min={1}
            max={1440}
            value={plan.every || ""}
            onChange={(e) => change({ every: Number(e.target.value) })}
          />{" "}
          minutes
        </label>
      )}
    </div>
  );
}
type Draft = { values: AppSettings["values"]; schedule: AppSchedule | undefined };
type Props = {
  target: WorkerTarget;
  setup?: boolean;
  done?: (() => void) | undefined;
  title?: string;
  active?: WorkerInfo | undefined;
  onDirty: (value: boolean) => void;
  onSettings: (settings: AppSettings | undefined) => void;
};
function scheduleNote(schedule: AppSchedule | undefined, active: WorkerInfo | undefined) {
  if (schedule && !schedule.weekdays && !schedule.weekends) return "No scheduled runs. Other triggers still apply.";
  const plans = schedule ? [schedule.weekdays, schedule.weekends] : [];
  const start = plans.some((p) => p && "from" in p)
    ? "Intervals restart at midnight and when work hours start or end. Leave Outside blank to skip scheduled runs outside work hours. "
    : plans.some((p) => p && "every" in p)
      ? "Intervals start at midnight. "
      : "";
  if (!active) return `${start}Enable the background worker to run on schedule.`;
  return active.paused ? `${start}Resume the background worker to run on schedule.` : start;
}
function Schedule({
  settings,
  schedule,
  active,
  change,
}: {
  settings: AppSettings;
  schedule: AppSchedule | undefined;
  active: WorkerInfo | undefined;
  change: (schedule: AppSchedule | undefined) => void;
}) {
  const every = settings.spec.every;
  if (!schedule && !every) return null;
  return (
    <section>
      <div className="app-plan-heading">
        <h4>Schedule</h4>
        <span>Host time · {settings.timeZone}</span>
      </div>
      {every && (
        <label className="app-setting-row">
          <span>
            Use app interval <small>{interval(every)}</small>
          </span>
          <input
            type="checkbox"
            checked={!schedule}
            onChange={(e) => change(e.target.checked ? undefined : { weekdays: { every: 60 }, weekends: null })}
          />
        </label>
      )}
      {schedule && (
        <>
          <Day label="Weekdays" plan={schedule.weekdays} change={(weekdays) => change({ ...schedule, weekdays })} />
          <Day label="Weekends" plan={schedule.weekends} change={(weekends) => change({ ...schedule, weekends })} />
        </>
      )}
      <div className="app-plan-note">{scheduleNote(schedule, active)}</div>
    </section>
  );
}
function Field({
  field,
  value,
  change,
}: {
  field: Exclude<AppField, { type: "picker" }>;
  value: AppSettings["values"][string];
  change: (value: AppSettings["values"][string]) => void;
}) {
  switch (field.type) {
    case "boolean":
      return <input type="checkbox" checked={!!value} onChange={(e) => change(e.target.checked)} />;
    case "choice":
      return (
        <select value={String(value)} onChange={(e) => change(e.target.value)}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "number":
      return (
        <input
          type="number"
          required
          min={field.min}
          max={field.max}
          value={String(value)}
          onChange={(e) => change(e.target.value === "" ? "" : e.target.valueAsNumber)}
        />
      );
    case "text":
      return <input type="text" maxLength={512} value={String(value)} onChange={(e) => change(e.target.value)} />;
  }
}
function draftOf(settings: AppSettings): Draft {
  return { values: settings.values, schedule: settings.schedule };
}
function defaults({ spec }: AppSettings): Draft {
  return { values: Object.fromEntries(spec.fields.map((f) => [f.key, f.default])), schedule: spec.schedule };
}
function same(a: Draft, b: Draft) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// This editor belongs to a single app revision. Host updates may change worker status,
// never the draft or the settings revision against which the user is saving.
export function AppPreferences(props: Props) {
  return <Editor key={props.target.appId + props.target.revision} {...props} />;
}
const ignore = () => {};
function needsSetup({ spec, values }: AppSettings) {
  return spec.fields.some((f) => f.type === "picker" && f.setup && !values[f.key]);
}
// Only an admitted app gets an inline editor. Keep the frame mounted for
// discovery, but never hide an editor containing unsaved work on a remote save.
export function AppSetup({ app, task }: { app: Omit<App, "name">; task: number | undefined }) {
  const { path, revision, appId, settings } = app;
  const source = { path, revision, ...(task && { task }) };
  const page = useOptions(source);
  if (!page || !appId || !settings?.fields.some((f) => f.type === "picker" && f.setup)) return null;
  return <Setup target={{ ...source, appId }} />;
}
function Setup({ target }: { target: WorkerTarget }) {
  const state = usePreferences({ target, setup: true, onDirty: ignore, onSettings: ignore });
  const { settings, draft } = state;
  if (!settings || !draft || !needsSetup(settings)) return null;
  return (
    <section className="app-setup" aria-label="App settings">
      <div>
        <h2>App settings</h2>
        <SettingsForm edits={{ ...state, settings, draft }} setup />
      </div>
    </section>
  );
}
function usePreferences({ target, onDirty, onSettings, done, setup }: Props) {
  const live = useContext(Live);
  const epoch = useContext(Workspace).state?.appSettingsRevision;
  const [settings, setSettings] = useState<AppSettings>();
  const [draft, setDraft] = useState<Draft>();
  const [seen, setSeen] = useState(epoch);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [version, reset] = useState(0);
  const dirty = !!settings && !!draft && !same(draft, draftOf(settings));
  useLayoutEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    onSettings(error ? undefined : settings);
  }, [settings, error, onSettings]);
  async function request(save?: Draft) {
    setBusy(true);
    setSeen(epoch);
    try {
      const result = await appSettings(target, save && settings ? { ...save, expected: settings.revision } : undefined);
      setSettings(result);
      setError("");
      replace(draftOf(result));
      setSaved(!!save);
      if (save) done?.();
    } catch (e) {
      setError(`${save ? "Save not confirmed." : "Couldn’t load settings."} ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (live && !settings && !busy) void request();
  }, [live]);
  useEffect(() => {
    if (!setup || !live || seen === epoch || busy || dirty || !settings) return;
    let current = true;
    void appSettings(target).then(
      (next) => {
        if (!current) return;
        setSeen(epoch);
        if (next.revision === settings.revision) return;
        setSettings(next);
        replace(draftOf(next));
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [live, setup, epoch, seen, busy, dirty, settings]);
  function replace(next: Draft) {
    setDraft(next);
    reset((n) => n + 1);
    setSaved(false);
  }
  return { target, live, settings, draft, setDraft, busy, error, saved, version, dirty, request, replace };
}
function Editor(props: Props) {
  const state = usePreferences(props);
  const { live, settings, draft, error, busy, request } = state;
  if (!settings || !draft)
    return (
      <p role="status">
        {error || (live ? "Loading settings…" : "Disconnected.")}{" "}
        {error && (
          <button type="button" className="link" disabled={!live || busy} onClick={() => request()}>
            Retry
          </button>
        )}
      </p>
    );
  if (settings.spec.error) return <p role="alert">{settings.spec.error}</p>;
  return <SettingsForm edits={{ ...state, settings, draft }} active={props.active} title={props.title} />;
}
type Editing = ReturnType<typeof usePreferences> & { settings: AppSettings; draft: Draft };
function Fields({ edits, lookup }: { edits: Editing; lookup: PropsOfPicker["pending"] }) {
  const { settings, draft, setDraft, version } = edits;
  const change = (field: AppField, value: AppSettings["values"][string]) =>
    setDraft((d) => d && { ...d, values: patchSettings(settings.spec.fields, d.values, field.key, value) });
  return !settings.spec.fields.length ? null : (
    <section>
      {(draft.schedule || settings.spec.every) && <h4>App options</h4>}
      {settings.spec.fields.map((field) =>
        field.type === "picker" ? (
          <Picker
            key={JSON.stringify([version, field.key, field.dependsOn?.map((key) => draft.values[key])])}
            field={field}
            values={draft.values}
            target={edits.target}
            pending={lookup}
            change={(value) => change(field, value)}
          />
        ) : (
          <label className="app-setting-row" key={field.key}>
            <span>
              <bdi>{field.label}</bdi>
              {field.description && (
                <small>
                  <bdi>{field.description}</bdi>
                </small>
              )}
            </span>
            <Field field={field} value={draft.values[field.key]!} change={(value) => change(field, value)} />
          </label>
        ),
      )}
    </section>
  );
}
function allowSave({ live, dirty, busy, settings, draft }: Editing, pending: number, setup: boolean | undefined) {
  return live && dirty && !busy && !pending && !(setup && needsSetup({ ...settings, values: draft.values }));
}
function SettingsForm({
  edits,
  title,
  active,
  setup,
}: {
  setup?: boolean;
  edits: Editing;
  title?: string | undefined;
  active?: WorkerInfo | undefined;
}) {
  const { live, settings, draft, setDraft, busy, error, saved, version, dirty, request, replace } = edits;
  const initial = defaults(settings);
  const [pending, lookup] = useState(0);
  const canSave = allowSave(edits, pending, setup);
  return (
    <form
      className="app-preferences"
      aria-label={title ? `${title} preferences` : "App preferences"}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void request(draft);
      }}
    >
      <fieldset disabled={busy}>
        <div className="app-preference-fields">
          <Schedule
            key={version}
            settings={settings}
            schedule={draft.schedule}
            active={active}
            change={(schedule) => setDraft({ ...draft, schedule })}
          />
          <Fields edits={edits} lookup={lookup} />
        </div>
        <div className="app-save-area">
          {error && (
            <div role="alert">
              {error}{" "}
              <button className="link" type="button" disabled={!live} onClick={() => request()}>
                Discard and reload
              </button>
            </div>
          )}
          <div className="app-preference-actions">
            {!setup && (
              <button className="link" type="button" disabled={same(initial, draft)} onClick={() => replace(initial)}>
                Restore defaults
              </button>
            )}
            {dirty && !error && (
              <button className="btn" type="button" onClick={() => replace(draftOf(settings))}>
                Discard
              </button>
            )}
            <button className="btn primary" disabled={!canSave}>
              Save settings
            </button>
          </div>
          <div role="status">{status(busy, saved && !dirty)}</div>
        </div>
      </fieldset>
    </form>
  );
}

function status(busy: boolean, saved: boolean) {
  return busy ? "Working…" : saved ? "Saved for this workspace." : "Changes apply to everyone in this workspace.";
}
