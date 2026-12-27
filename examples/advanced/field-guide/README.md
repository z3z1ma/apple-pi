# Field guide · five experiments you can steal

**First, try nothing elaborate.** A typo with a known fix? Fix it, verify it, finish. If you're about to spend an afternoon rediscovering something, try one distinctive term first:

```sh
apple-pi introspect '{"query":"SELECT id,body FROM observations WHERE instr(lower(body),?) ORDER BY id DESC LIMIT 3","params":["reconnect order"]}'
```

These are independent sketches, not steps. Run the examples from `examples/advanced` in an Apple Pi agent shell. The scripts **only read**. Inspect their output before acting on it. Replace sample IDs with your own. A script can wait on its connection; to sleep durably, give the printed `select` arguments to the **model tool** instead.

## Lose your favourite explanation

Every reviewer now thinks the cache did it. What would they have predicted before you mentioned the cache?

**Small.** Fork from a committed entry just before you proposed the cause (starts another agent):

```sh
apple-pi fork '{"name":"Second","from":"Ada","entry":"e5b20901",
  "message":"Based on the trace so far, predict one failing intervention and one passing control. No edits."}'
```

Or `spawn` fresh if the brief itself gave the game away. Give each the same neutral evidence, not one another's guesses. Ask for a prediction you could disprove. Shared files and history are still visible: this reduces priming, not access.

**Further.** Ask each to record one map of test → predicted outcome with the same test names and vocabulary, before reading anyone else's. Each reviewer runs this once with **their own** predictions (writes task state):

```sh
apple-pi run <<'JS'
const key = 'forecast/r7/' + process.env.APPLE_PI_TRAJECTORY
const value = { cold:'pass', retry:'fail', offline:'fail' }
const w = await pi.state({ scope:"task:42", key, expected:null, value })
if (!w.applied) throw Error('Already posted; keep the original')
console.log(w.current.ref)
JS
```

```sh
apple-pi run field-guide/cross.mjs forecast 42 r7 3
```

Wait for three distinct writers, then rerun. Only the first post per writer counts, even after removal. Which test separates the most **pairs** of accounts? Try that one first if costs are similar. If all predict the same thing, ask for a new intervention, not another vote. Skip the panel if checking directly is cheaper.

## Breed the failures

A route planner wins every benchmark except the mountain villages. A much worse planner gets **those** right.

**Small.** Give two designers different constraints; ask a third to keep one behaviour from each. Don't show a leaderboard.

**Further.** Have each evaluator publish the same map as above for one candidate, this time under `coverage/r8/<candidate>` with observed `pass` or `fail`, citing the candidate and its test evidence via `refs`. Use a fresh round for a new test suite.

```sh
apple-pi run field-guide/cross.mjs coverage 42 r8 4
```

See what each adds and where **both** fail. Pairs are compared by combined coverage, then number of differences. `gainOverBestSingle` is the extra count **if** the best of both could be combined. Zero? You may not need a hybrid. Never trade off hard requirements. Or compare reviewers by which defects each detected.

## Put an answer to sleep

The rollout plan cites a passing replay. The replay cites an ordering guarantee. Who notices when only the guarantee changes?

**Small.** For one input, `select({events:[{state:{scope:"task:17",key:"order",after:81}}]})` watches past the revision you read, including removal.

```sh
apple-pi run field-guide/tripwire.mjs 'state:task:42/rollout@105'
```

**Further.** This follows the **old citations**, even across tasks, and prints changed state or a wake condition plus a publication guard. Keep the guard from **before** the calculation. Spread it into `await pi.record({body,...guard})`; on a stale write, `applied` is false and `conflicts` gives the failed pins. On waking, inspect again. A change asks a question; it doesn't refute the conclusion.

Use this for live dependencies, not historical comparisons: even a deliberately superseded predecessor counts as changed. It guards only named state revisions, not files, decisions or external effects. For a reproduction, read `pi.state({ref})` and cite that immutable input without requiring it to remain current.

## Let the work choose a worker

New translations arrive faster than a coordinator can dispatch them. A reviewer knows Japanese, has ten minutes and wants only unclaimed pages.

**Small.** For a known ready task, `task({action:"join",id:73,pickup:true})` checks that it's still empty while joining.

```sh
apple-pi run field-guide/forage.mjs 42 ja
```

**Further.** Put a state value like `{"language":"ja"}` at key `proof` on each child task before marking it ready. The same predicate finds the oldest match, generates a wait if none exist and guards pickup. Inspect the exact offer with the printed `state` arguments. If appropriate, use the guarded `task` call; even a change back to Japanese invalidates it. On contention look again. A pickup changes focus; it doesn't lock out ordinary joins or grant authority. Prefer a direct handoff for sensitive work. Swap language for a machine capability or a dependency that just cleared.

## Send a method into the future

You just found a way to replay a month's interrupted writes in ten seconds. Leave the **experiment**, not just “all green”.

**Small.** Keep a reviewed standalone script in a durable shared location. Put the symptom in the README where someone with the same problem can find it. Include an invocation, one expected signal and one blind spot. Prefer a script that runs as its caller over an operation that runs as its owner.

**Further.** Try this on the guide itself, then substitute your standalone script:

```sh
apple-pi run field-guide/echo.mjs --file field-guide/cross.mjs
```

`origin` identifies one path and byte sequence, not dependencies. It doesn't save the file. Cite this pin from an observation describing the method, then cite **that observation** from adaptations, successes and failures. For example (writes; use real findings):

```js
await pi.record({ body: 'Replay v2 caught duplicated writes but not a reorder. Try a sequence oracle.',
  refs: [methodRef, traceRef] })
```

```sh
apple-pi run field-guide/echo.mjs 'observation:312'
```

Either starting point follows the **reverse** citations to see where a technique travelled (up to 24 edges; `more` signals truncation). The notes show up to 300 characters per observation, state value or result; follow the pins for the rest. Read a failed use before adopting it. This shows explicit citations, not endorsements, complete usage or permission to execute code. If nobody will ask this question twice, just answer it.
