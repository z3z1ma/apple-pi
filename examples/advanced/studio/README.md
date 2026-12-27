# Studio · keep more than one good idea alive

One designer wants the ferry board to give an exact time. Another wants it to answer **“Can I still make it?”** Try both. Let a third person ask what happens if the display freezes. The most useful result might be a new design, not an opinion about the first two.

Studio keeps each candidate, each reading of it and each purpose-specific shortlist separately. No averages, elimination rounds or required brief. The task is the boundary of this population. Skip Studio for a settled choice.

## Try the crossing

Run from `examples/advanced` in an Apple Pi agent shell. Replace `42` throughout with an existing scratch task. The first command reads; the example then **writes** to that task. Use a fresh id for each new idea, even if it changes only one detail.

```sh
studio() { apple-pi run use.mjs studio "$1"; }
studio '{"task":42}'
studio '{"task":42,"action":"brief","title":"The last ferry","idea":"Someone glancing at a small sign should know whether to keep walking.","lenses":["Urgency","Frozen display"]}'
studio '{"task":42,"action":"candidate","id":"clock","title":"Last boarding","idea":"Print the cutoff, not the departure.","traits":{"Time":"Absolute","Update":"Once per sailing"},"sample":"Pier B · boards until 09:10"}'
studio '{"task":42,"action":"candidate","id":"walk","title":"Time to spare","idea":"Subtract the walk from the time left.","traits":{"Time":"Relative","Assumption":"Four-minute walk"},"sample":"Pier B · 2 min to spare"}'
```

For independent proposals, share the question before sharing the candidates. Separate agents can write in parallel. This is not a blind review system: task history is visible.

```sh
studio '{"task":42,"action":"critique","candidate":"clock","lens":"Urgency","stance":"risk","note":"I have to know the time and subtract the walk."}'
studio '{"task":42,"action":"critique","candidate":"walk","lens":"Urgency","stance":"strength","note":"No mental arithmetic at the turnstile."}'
studio '{"task":42,"action":"critique","candidate":"walk","lens":"Urgency","stance":"risk","note":"Two minutes to spare for whom? The lift takes three."}'
studio '{"task":42,"action":"critique","candidate":"walk","lens":"Frozen display","stance":"question","note":"How would I recognise a stale countdown?"}'
studio '{"task":42,"action":"compare","ids":["clock","walk"]}'
```

Look at `tension` on **walk**. The same shortcut that makes it fast to read hides whose pace it assumes. `borrow` connects a risk on **clock** to a strength on **walk** under the same lens. These are prompts to experiment, not evidence that the combination will work. Try taking the walk estimate out of the subtraction:

```sh
studio '{"task":42,"action":"candidate","id":"split","title":"Two clocks","idea":"Show time remaining alongside travel time, without a promise.","parents":{"clock":"Keep an absolute cutoff if updates stall.","walk":"Show the walk estimate, but separate it from time left."},"sample":"Pier B · boards until 09:10\n6 min left · 4 min walk / 7 via lift"}'
studio '{"task":42,"action":"selection","candidates":["clock","split"],"purpose":"Glance test","note":"Compare the legibility cost of the extra line. Freeze both signs halfway through."}'
studio '{"task":42,"id":"split"}'
studio '{"task":42,"action":"open"}'
```

Open the task instrument to compare specimens, trace families and draft a direction with the versions you're looking at. A shortlist is the writer's proposal for **one purpose**, not human approval. Other shortlists can coexist. Ask a human through `elicit` if a decision is actually needed.

## Read, compare, resume

All calls take a positive `task` number. Copy returned `ref` strings verbatim. `by` is the host's writer id, not a name supplied by the author. In full records this is `changed_by`.

| Input besides `task` | Result |
| --- | --- |
| Nothing, or `action:"read"` | Totals, newest two briefs, eight candidates, five critiques and three shortlists. Excerpts end in `…`. Up to four examples each of gaps, tensions and potential crosses. |
| `id` | Full entry including sample and sources. For a candidate, also its ancestry, subsequent variations, all its critiques and shortlists. |
| `action:"compare", ids:[…]` | Two to eight distinct candidates. Proposals, sample excerpts up to 500 characters, trait values by id (`null` means absent), voices by lens, missing perspectives, ancestry, variations and shortlists. `expected` contains the **candidate pins only**. |
| `after:0` or `after:<cursor>` | Up to twenty current valid entries after that state cursor, oldest first. While `more`, pass `nextAfter` as `after`. This index gives excerpts, not a change audit. |
| `at:<cursor>` | Add to any read or comparison to reconstruct that cut of task state. Keep `at` fixed while paging a changing population. |

The newest brief suggests lenses; it neither erases earlier briefs nor assigns itself retroactively. `gaps` uses those lens names. A question counts as a voice, not an answer. Matches use exact labels, including case. Tension pairs the latest strength and risk in a candidate/lens, even from one author. A borrowing suggestion pairs a risk with another candidate's strength under that lens, skipping pairs already named together as parents. The latest notes are examples; read by id to see every voice.

Use the returned `cursor` to wait for the next Studio write. For instance, if it was `81`, the **model** tool `select` can take `{"events":[{"state":{"scope":"task:42","prefix":"studio","after":81}}]}`. Read again when it wakes. Changes outside Studio need a separate watch.

## Publish and cite

All writes are single inserts. Supply `id` yourself for a candidate; for the others it's optional. Supply an id for retryable work and inspect it after a lost response. Reusing an occupied id fails and returns the existing address in the error. Never use an id as a substitute for an exact state pin outside this studio.

| Action | Required besides `task`, `action` | Optional content |
| --- | --- | --- |
| `brief` | `title`, `idea` | `lenses` (up to 16 names); add a new brief to reframe |
| `candidate` | `id`, `title`, `idea` | `traits` (up to 16 name → value pairs), `parents` (up to 8 candidate id → inheritance notes), `sample` (plain text, up to 8,000 characters) |
| `critique` | `candidate` id, `lens`, `stance` (`strength`, `risk`, `question`), `note` | Cite an earlier critique in `refs` to challenge or reconsider it. |
| `selection` | `candidates` (1–16 distinct ids), `purpose`, `note` | Cite the experiment or decision that motivated this list. |

Ids: 1–64 lowercase ASCII letters, digits, `_` or `-`, starting with a letter or digit. All text must be nonblank. Titles and purposes up to 160 characters; ideas and notes 3,000; lens and trait names 80 (one line, no outer spaces); trait values and inheritance notes 500. The whole value must fit 16 KiB. Use `refs` for larger artifacts; never put secrets in state.

**Cite** with `refs:[…]`. Parent, critique and shortlist targets are cited and guarded automatically. Other references, including the brief, are yours to choose. **Guard** with `expected:[…]` when a result depends on an inspected state or decision revision still being current. This is separate from citing. Keep each list, including automatic pins, within 128 items. An old state pin can still be cited; a stale guard rejects the whole write. A decision pin identifies the question, not an answer.

For example, use the exact comparison above as input to another proposal, even if other agents are working concurrently:

```sh
apple-pi run <<'JS'
import { main } from './studio/app.mjs'
const task = 42
const view = await main(pi, { task, action:'compare', ids:['clock','split'] })
const brief = view.latestBrief.ref
console.log(await main(pi, {
  task, action:'selection', candidates:view.candidates.map(c => c.id),
  purpose:'Offline trial', note:'Run both against a stopped feed.',
  refs:[brief], expected:[...view.expected, brief]
}))
JS
```

Guards check those revisions, **not** the absence of new proposals, critiques or briefs. `changedInputs` follows state-to-state citations at the read cursor, including across tasks. It names the direct citer, its pinned input and the replacement (`null` plus the deletion event `removedAt` on removal). This is a reason to look again, not a verdict. The handoff checks the population; detail and comparison check the requested entries and their critiques and shortlists. Up to twenty changes are shown with the remaining count; `after` pages omit this check. It does not check external files, decision answers or the truth of a claim.

## Adapt it

`app.mjs` uses `pi.state` and a read-only `pi.introspect` query. `read.mjs` validates the population for both clients. Each value at `studio/<id>` is the write payload without `task`, `refs` or `expected`; the host holds provenance and citations separately. Copy a pin into any other application's `refs` or read `pi.state({ref})` directly. Start from an earlier `at` to compare a family before and after a reframe.

Append-only is the app's convention, not a host access rule. Direct state edits can remove or replace entries. Both clients skip malformed records and broken lineage rather than attributing yesterday's critique to a different candidate. The CLI shows the first eight warnings plus the remaining count. Inspect the reported pins, open the instrument for the whole list or reconstruct an older cut. Reads materialise the task's population; for very large experiments, keep bulky specimens in files and split unrelated explorations into separate tasks.
