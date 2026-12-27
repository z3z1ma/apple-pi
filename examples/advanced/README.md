# Advanced · what can we make from these pieces?

Start with a question you actually have. Each of these is independent software, not a stage of a process. A text file or one conversation is often enough.

| When… | Try | First useful thing |
| --- | --- | --- |
| You suspect everyone has copied the same wrong assumption | [Field guide](field-guide/) | Find the experiment that separates independent predictions. |
| You're picking up work midstream | [Undertaking](undertaking/) | See which conclusions have changed inputs, which are disputed and which investigation you could take over. |
| There are competing explanations | [Inquiry](inquiry/) | Record a prediction before the test, then compare conflicting readings of the **same** observation. |
| Two discarded designs each got something right | [Studio](studio/) | Put their specimens side by side, critique through different lenses and trace a hybrid back to both. |
| The answer is going to keep changing | [Observatory](observatory/) | Try different limits on actual history. Get a `select` condition for just the next change of interest. |

## Try one on an existing task

Run from `examples/advanced` in an Apple Pi agent shell. Nothing to install. Read an existing task without joining it, then optionally **write** a self-contained instrument into the task's `instruments/` directory. Substitute your task number:

```sh
apple-pi run use.mjs inquiry '{"task":42}'
apple-pi run use.mjs inquiry '{"task":42,"action":"open"}'
```

The first command reads `inquiry/` in state scope `task:42`. The second publishes a page with a fixed copy of the code and **live** data. Open it from the task. Repeating `open` with identical bytes is safe. If the file differs, choose another `page` name, not a path. You can also supply the JSON on stdin. No page needs to stay open for state or waits to work.

Review scripts and HTML before running them: scripts run as you, and instruments can request commands as their owner. These four pages don't use shell commands. Drafting a request isn't sending it; only a submitted human answer settles a decision.

## Carry one idea all the way through

A ferry operator has **16 bytes** for a display packet. Will the proposed sign fit? [Run the experiment](ferry.mjs) to **create a new draft task**, write attributed results about two example signs and publish all four pages there. No other agents, external services or ferry systems involved. If interrupted, inspect the partial work; the sequence isn't a transaction.

```sh
apple-pi run ferry.mjs
```

Open the printed task. In **Studio**, compare the two specimens. In **Inquiry**, see what each explanation predicted. The arrow sign uses 17 bytes and the plain sign 15. In **Observatory**, try a 14-byte ceiling. Why haven't the earlier readings been relabelled? In **Undertaking**, the plan cites only the observation, yet a reader can find the changed assumption *through* both measurements. The dissent is a separate reason to revisit the plan.

## Make a different instrument

The examples use ordinary files, state and read-only SQL. None imports another; the ferry script passes exact references between them. To borrow just one, copy its directory alongside `use.mjs` and `page.mjs`, or call its `main(pi, input)` directly:

```sh
apple-pi run <<'JS'
import { main } from './studio/app.mjs'
console.log((await main(pi, {task:42})).candidates)
JS
```

Keep the `studio/` key prefix for a new reading of the same records, or change it consistently for a different population. `page.mjs` replaces comments like `/*embed:read.mjs*/` in `Page.html` with sibling source at publication time. That's a local convention, not a host feature. You can share a reader between a script and an instrument without asking the page to import mutable files.

Leave a concrete outcome, an instructive failure and an exact reference to the method. [Follow the citations](field-guide/README.md#send-a-method-into-the-future) to see how the next reader adapted it. A file digest doesn't preserve the bytes; keep the implementation too.
