import { useContext, useId, useRef, useState, type FormEvent } from "react";
import { deadlineText } from "../time.ts";
import { operation } from "./api.ts";
import { busy, Live } from "./facts.ts";
import { useClock } from "./time.tsx";

const minute = 60_000;
const hour = 60 * minute;
const monthStart = (date: Date) => new Date(`${date.toISOString().slice(0, 7)}-01T00:00:00Z`);
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const pad = (n: number) => String(n).padStart(2, "0");

function Calendar({
  month,
  selected,
  today,
  browse,
  choose,
}: {
  month: Date;
  selected: Date;
  today: Date;
  browse: (date: Date) => void;
  choose: (date: Date) => void;
}) {
  function moveMonth(delta: number) {
    const next = new Date(month);
    next.setUTCMonth(next.getUTCMonth() + delta);
    browse(next);
  }
  const start = new Date(month);
  start.setUTCDate(0);
  const offset = start.getUTCDay(); // Monday-first calendar
  start.setUTCDate(start.getUTCDate() + 1 - offset);
  const days = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + i);
    return date;
  });
  return (
    <div className="deadline-calendar">
      <div className="deadline-month">
        <button type="button" className="btn small" aria-label="Previous month" onClick={() => moveMonth(-1)}>
          ←
        </button>
        <span aria-live="polite">{monthName.format(month)}</span>
        <button type="button" className="btn small" aria-label="Next month" onClick={() => moveMonth(1)}>
          →
        </button>
      </div>
      <div className="deadline-days">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day) => (
          <span key={day}>{day}</span>
        ))}
        {days.map((date) => (
          <button
            key={dayKey(date)}
            type="button"
            aria-label={dayKey(date)}
            aria-pressed={dayKey(date) === dayKey(selected)}
            aria-current={dayKey(date) === dayKey(today) ? "date" : undefined}
            data-adjacent={date.getUTCMonth() !== month.getUTCMonth()}
            onClick={() => choose(date)}
          >
            {date.getUTCDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

function TimeSelect({
  label,
  count,
  value,
  change,
}: {
  label: string;
  count: number;
  value: number;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => change(Number(event.target.value))}>
        {Array.from({ length: count }, (_, i) => (
          <option key={i} value={i}>
            {pad(i)}
          </option>
        ))}
      </select>
    </label>
  );
}

type DeadlineProps = {
  target: { name: string } | { task: number };
  deadline: string | null;
  closed?: boolean;
};

export function DeadlineForm(props: DeadlineProps) {
  return <DeadlinePicker key={`${JSON.stringify(props.target)}:${props.deadline}`} {...props} />;
}

function deadlineLabel({ target, deadline, closed }: DeadlineProps, now: number) {
  if (!deadline) return "Set deadline";
  if ("name" in target) return deadlineText(deadline, now);
  const date = new Date(deadline);
  const label = closed ? "Deadline" : date.getTime() < now ? "Overdue" : "Due";
  return `${label} ${date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
}
function DeadlinePicker(props: DeadlineProps) {
  const { target, deadline, closed } = props;
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const live = useContext(Live);
  const [open, setOpen] = useState(false);
  const now = useClock((time) => (open || (deadline && !closed) ? time : 0));
  const initial = () => new Date(deadline ?? Math.ceil((Date.now() + hour) / minute) * minute);
  const [selected, setSelected] = useState(initial);
  const [month, setMonth] = useState(() => monthStart(selected));
  const [saving, setSaving] = useState(false);
  function choose(date: Date) {
    setSelected(date);
    setMonth(monthStart(date));
  }
  function chooseDay(date: Date) {
    const next = new Date(selected);
    next.setUTCFullYear(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
    choose(next);
  }
  function chooseTime(part: "hour" | "minute", value: number) {
    const next = new Date(selected);
    if (part === "hour") next.setUTCHours(value, next.getUTCMinutes(), 0, 0);
    else next.setUTCMinutes(value, 0, 0);
    setSelected(next);
  }
  function preset(ms: number) {
    choose(new Date(Date.now() + ms));
  }
  async function save(value: string | null) {
    const form = ref.current?.querySelector("form");
    if (!form || saving || !live) return;
    setSaving(true);
    try {
      if (await busy(form, operation("deadline", { ...target, deadline: value }))) ref.current?.hidePopover();
    } finally {
      setSaving(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(selected.toISOString());
  }
  return (
    <>
      <button
        className="link"
        popoverTarget={id}
        disabled={!live}
        title={`${deadline ? deadline + " · " : ""}Advisory only; never stops work`}
      >
        {deadlineLabel(props, now)}
      </button>
      <div
        popover="auto"
        id={id}
        className="deadline-picker"
        ref={ref}
        onBeforeToggle={(event) => {
          if (event.newState === "open") {
            choose(initial());
            setOpen(true);
          }
        }}
        onToggle={(event) => setOpen(event.newState === "open")}
      >
        {open && (
          <form className="form" onSubmit={submit}>
            <h2>
              Deadline <span className="label">Advisory only</span>
            </h2>
            <div className="deadline-presets">
              <button type="button" className="btn small" onClick={() => preset(15 * minute)}>
                +15m
              </button>
              <button type="button" className="btn small" onClick={() => preset(hour)}>
                +1h
              </button>
              <button type="button" className="btn small" onClick={() => preset(4 * hour)}>
                +4h
              </button>
              <button type="button" className="btn small" onClick={() => preset(24 * hour)}>
                Tomorrow
              </button>
            </div>
            <Calendar month={month} selected={selected} today={new Date(now)} browse={setMonth} choose={chooseDay} />
            <div className="deadline-time">
              <TimeSelect
                label="Hour (UTC)"
                count={24}
                value={selected.getUTCHours()}
                change={(value) => chooseTime("hour", value)}
              />
              <TimeSelect
                label="Minute (UTC)"
                count={60}
                value={selected.getUTCMinutes()}
                change={(value) => chooseTime("minute", value)}
              />
            </div>
            <p className="deadline-preview">{deadlineText(selected.toISOString(), now)}</p>
            <div className="row">
              {deadline && (
                <button type="button" className="btn" disabled={saving || !live} onClick={() => void save(null)}>
                  Clear deadline
                </button>
              )}
              <button className="btn primary" disabled={saving || !live}>
                Set deadline
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
