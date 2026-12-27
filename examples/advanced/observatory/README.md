# Observatory

Did latency improve, or did someone move the limit? Keep both the observation and the rule that classified it. Another agent can inspect the exact evidence, challenge the measurement or replay the series without rewriting it. There's no finish line and no background collector.

## Follow a signal

These synthetic readings illustrate the workflow. Substitute a **scratch task** for 42; use real evidence on a live task. Run from `examples/advanced` in an Apple Pi agent shell. The commands write shared state and `open` writes a task instrument.

```sh
observe() { apple-pi run use.mjs observatory "$1"; }
observe '{"task":42}'
observe '{"task":42,"action":"stream","stream":"p95","title":"Search latency","unit":"ms","max":100,"note":"Warm cache; 500 queries per run"}'
observe '{"task":42,"action":"sample","stream":"p95","reading":92}'
observe '{"task":42,"action":"sample","stream":"p95","reading":115,"id":"run-b"}'
observe '{"task":42,"action":"sample","stream":"p95","reading":96}'
observe '{"task":42,"action":"history","stream":"p95"}'
observe '{"task":42,"action":"replay","stream":"p95","max":120}'
observe '{"task":42,"action":"open"}'
```

The middle observation crossed the limit. The next recovered. The trial rule would have missed the excursion. To challenge that reading, replace the sample ref below with its **actual pin** from `history` or the write receipt. Add evidence in `refs`.

```sh
observe '{"task":42,"action":"investigate","sample":"state:task:42/observatory/sample/p95/run-b@18","dispute":true,"note":"Run B started with an empty cache. Repeat before changing the limit."}'
```

Open the task's Observatory instrument to explore the traces, compare from a baseline or preview different limits. “Use draft” prepares text in the composer; **choose the recipient** and review before sending, especially on an empty task where the composer may record quietly. Drafting doesn't post evidence or arm a watch. `open` embeds shared rules in a self-contained page; don't copy the raw HTML alone. Use a fresh `page` name to keep a local edit.

## Catch a brief excursion

Read, then pass that read's `cursor` as `after` (replace 31). This includes events committed between reading and waiting.

```sh
observe '{"task":42,"action":"wait","stream":"p95","after":31,"when":"exception"}'
```

Pass the returned **`select` object** as the model's `select` arguments to suspend durably, or combine its event with your own. A script's `await pi.select(args)` only waits on that connection. The query returns the first matching revision, exact ref, status and transition, even if later samples recovered. Inspect the witness and the current read separately. To drain past matches, use the witness revision as the next `after`. A query error isn't a match. Without `after`, the watch starts at preparation time, not at the last read.

| `when` | Matching events after the cursor |
| --- | --- |
| `change` (default) | Any model or investigation; any non-steady reading including the first |
| `exception` | Any high or low sample, including repeats |
| `recovery` | Return within unchanged bounds after an exception |
| `dispute` | An investigation marked `dispute:true` |
| `sample` | Every observation |

Omit `stream` to watch the task's whole Observatory. The script never starts a process or schedules measurements. Silence is not evidence of health.

## Calling the app

`use.mjs` accepts one JSON object as above or via stdin. In an `apple-pi run` program, import `main` from `./observatory/app.mjs` and call `await main(pi, input)` (all actions except `open`). Every call takes a `task` number; Observatory uses the corresponding `task:<id>` state scope. Stream names and optional sample/investigation IDs use 1–64 lowercase letters, digits or hyphens, starting with a letter or digit.

- **`read`** (default): optional `stream`. Returns the model, latest sample, last condition change, investigation and dissent pointers, plus a suggested next step. Notes are excerpts. Follow `more` as the entire next request; `at:cursor` reproduces a snapshot. `underCurrentModel` is a counterfactual when the model has advanced, not a new observation.
- **`history`**: optional `stream`. Full records with authors, refs and prior model revisions, newest first. Pass `more` back to page. For a single pin, use `pi.state({ref})`.
- **`stream`**: create with `stream`, `unit`, optional `title`, `min`, `max`, `note`. Amend with the model's integer `expected` revision. Omitted fields, including refs, are retained; `null` clears a bound, `[]` clears refs. Change units by creating a separate stream. Bounds are inclusive; equal limits are valid. No limits means `unknown`.
- **`sample`**: `stream`, finite numeric `reading`, optional `note`, `id`. Host commit order and time define the series, not measurement time. The first point is `first`; changed bounds take precedence as `model`; otherwise expect `steady`, `crossing` into high or low, or `recovery`. The previous sample and original model remain pinned.
- **`investigate`**: exact `sample` ref from this task, `note`, optional `dispute`, `id`. Add another account rather than overwriting. A dispute is an attribution, not a verdict.
- **`replay`**: `stream`, trial `min` and/or `max` (omitted sides are unbounded), optional `at`. Reclassifies **all** samples through that cursor, not just the displayed window. Returns counts and up to eight recent changes against the original classifications.

## Compose with other work

Writes return `ref`, `revision`, `value` and `refs`. Supply `refs` to cite inputs (exact pins for state). To require fresh inputs as well, pass `expected: [pin, ...]` to `sample` or `investigate`. A sample automatically guards and cites its model. An investigation cites its sample. For a `stream` edit, `expected` is the model's revision number instead.

You can cite a historical sample regardless of later activity. To publish only if both model and sample tip are still current, use the pins from the read. This example also requires the destination to be empty:

```sh
apple-pi run <<'JS'
import { main } from './observatory/app.mjs';
const { streams: [s] } = await main(pi, { task: 42, stream: "p95" });
if (s.latest && s.latest.model === s.ref) {
  const result = await pi.state({
    scope: "task:42", key: "review/latency",
    value: { reading: s.latest.reading, unit: s.unit },
    refs: [s.latest.ref],
    expected: [...s.expected, "state:task:42/review/latency@absent"],
  });
  if (!result.applied) throw new Error(`Not published: ${result.conflicts.join(", ")}`);
}
JS
```

The guard doesn't cover later commentary, transitive evidence or outside effects. On a stale guard `pi.state` returns conflicts; Observatory reports them as an error. Concurrent samples serialize via an atomic update of `observatory/head/<stream>` and a create-only `observatory/sample/<stream>/<id>`. Models use `observatory/stream/<stream>`; annotations use `observatory/investigation/<stream>/<id>`. IDs default to random UUIDs. For retryable ingestion choose a stable ID: a duplicate is refused; inspect the existing record before retrying an ambiguous failure. Don't edit those keys directly: append-only history is an app convention, not a host restriction. Use this for meaningful measurements, not high-rate telemetry; history persists in task state.
