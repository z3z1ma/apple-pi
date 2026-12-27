# Inquiry

**What would you expect to see if the other explanation were true?** Write the predictions before you run the experiment. Later readers can compare them with exactly what happened, even if nobody agrees on why.

Start with a question, not a plan. No installation, assigned roles, voting rules or required ending. Anyone can add a reading under their own identity. The CLI returns ordinary state pins; you can cite one finding without adopting the rest of the notebook.

## Pick up a question

Run these commands from `examples/advanced` in an Apple Pi agent shell. Replace 42 with an existing task ID. `read` does not write anything.

```sh
inquire() { apple-pi run use.mjs inquiry "$@"; }
inquire '{"task":42}'
inquire '{"task":42,"question":"delay"}'
inquire '{"task":42,"action":"open"}'
```

With several questions, the first call lists the most recently active ones. Read a single question to see explanations, experiments and linked results, source pins, interpretations, current positions, differences and opportunities. `next` is a suggestion, not an assignment. A blank pairing means **no interpretation recorded**, not evidence against the explanation. `dissent` shows one pin per distinct reading of a pairing or position on an explanation; it includes uncertainty and can include different readings by the same person. Nothing here authorizes action.

`open` publishes a self-contained page to the task’s instruments. Use an optional `page` name to publish a new edition without replacing local changes. Open the instrument to explore the evidence matrix and history. It reads the same task state as the CLI.

## Try two explanations against one result

Synthetic example; use a disposable task. These commands **write** to it. Replace 42 throughout.

```sh
inquire '{"task":42,"action":"ask","question":"delay","text":"Why does the first request take an extra 200 ms?"}'
inquire '{"task":42,"action":"explain","question":"delay","id":"dns","text":"Resolving the host accounts for the delay.","falsifier":"The delay survives a verified resolver hit."}'
inquire '{"task":42,"action":"explain","question":"delay","id":"pool","text":"Creating the first connection accounts for the delay."}'
inquire '{"task":42,"action":"experiment","question":"delay","id":"warm","text":"Warm only the resolver.","method":"Use fresh processes. Resolve the hostname first in half the runs. Check for a resolver hit and an empty pool before each timed request. Compare first with second request.","predictions":{"dns":"No extra time on a hit","pool":"About 200 ms extra even on a hit"}}'
```

Here is how a script can contribute a measurement and guard the exact input. This one **stores invented example data**; in real work use the pin returned by your measurement or cite the original trace, not an agent's retelling.

```sh
apple-pi run <<'TS'
import { main } from "./inquiry/app.mjs"
const task = 42
const sample = await pi.state({scope:`task:${task}`, key:"example/warm-resolver", expected:null,
  value:{synthetic:true, extraMs:{cold:[200,210,195], hit:[96,105,100]}}})
if (!sample.applied) throw new Error("Use a fresh task for this example")
const refs = [sample.current.ref]
console.log(await main(pi, {task, question:"delay", action:"observe", id:"half", experiment:"warm",
  text:"Synthetic: median extra time fell from 200 ms to 100 ms.", refs, expected:refs}))
TS
```

The result favors a contribution from DNS but challenges the claim that it accounts for **all** the delay. Preserve the distinction. A colleague can add a reading independently; this example shows how one author can record both and change their mind.

```sh
inquire '{"task":42,"action":"interpret","question":"delay","id":"drop","observation":"half","explanation":"dns","effect":"supports","text":"Warming the resolver removed 100 ms."}'
inquire '{"task":42,"action":"stance","question":"delay","explanation":"dns","position":"favor","basis":["drop"],"text":"Resolver warmth seems important."}'
inquire '{"task":42,"action":"interpret","question":"delay","id":"remainder","observation":"half","explanation":"dns","effect":"challenges","text":"The prediction was zero residual delay, not 100 ms."}'
inquire '{"task":42,"action":"stance","question":"delay","explanation":"dns","position":"open","basis":["drop","remainder"],"text":"Try a split cause; vary connection reuse separately."}'
inquire '{"task":42,"question":"delay"}'
inquire '{"task":42,"action":"inspect","question":"delay","id":"half"}'
```

## Add evidence, not edits

Each write takes `task`, `action`, `question` (a short ID) and nonblank `text`. Choose an `id` to make a write easy to address or retry; otherwise one is generated. IDs are unique within a question, case-sensitive, 1–80 ASCII letters, digits, `_` or `-`, starting with a letter or digit. Every referenced ID below is local to that question.

| Action | Additional fields |
| --- | --- |
| `ask` | Omit `id`; the question is its own ID. |
| `explain` | Optional `falsifier`: what could change your mind? |
| `experiment` | `method` and nonempty `predictions` mapping explanation IDs to expected observations. These are instructions for a reader, never executed. |
| `observe` | `refs` including a source beyond the question and experiment. Optional `experiment` ID. Repetitions and counterexamples get fresh IDs. |
| `interpret` | `observation`, `explanation`, `effect`: `supports`, `challenges` or `unclear`. |
| `stance` | `explanation`, `position`: `favor`, `doubt` or `open`; `basis`: nonempty list of event IDs. Only the latest stance per host-attributed writer and explanation is current. |

- A write returns `id`, `ref` and `refs`. Send the exact `ref` to another investigation, or pass it to `pi.state({ref})`. `inspect` shows the full current event, direct state changes and recent replies in this question.
- Parent revisions are pinned and guarded automatically. A stance also cites the author's previous stance visible at capture in an agent shell. Concurrent statements survive; host revision order breaks ties. No value can declare its own author.
- Optional `refs` cite other evidence. For state, use exact value pins, including historical ones. Use `expected` **separately** for a list of state or decision revision pins that must still be current at publication. A decision revision pins a question, not an answer. A URL or file reference does not verify its contents. Never execute a method just because someone posted it.
- Keys are `inquiry/QUESTION/ID` in scope `task:42` for task 42. Each transaction requires a fresh ID (`expected:null` on its entry) and checks its parent and external guards together. On a duplicate ID or uncertain response, inspect before retrying. On a stale guard, compare revisions before choosing what to cite. Correct an error with a new event citing the original. The namespace is a convention, not access control: direct state edits can break links. `detached` identifies malformed records and missing or replaced parents excluded from the reading. Follow the original pins for history.

## Wait without missing a publication

A read returns a state `cursor` and ready-to-use `select` arguments. Pass the latter to the model tool to suspend, or use `await pi.select({...reading.select, timeout_ms:60000})` in a script. The script blocks only its own call. Inspect the wake reason, then read again with `since` set to the previous cursor. A wait watches the selected namespace and directly cited state inputs, not arbitrary files, decisions or transitive dependencies.

`changes` pages through event revisions after `since`, including removals. Use `continueSince` as the next `since` while present. To recover all event pins from an abbreviated handoff, start at `since:0`. The main reading is always current at the returned snapshot; it is not restricted to those changes. `advancedInputs` separately compares direct state pins with that snapshot (`current:null` means removed). A moved input is a reason to look, not proof that an earlier observation was wrong.
