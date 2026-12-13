# Review a patch beside the agent who explained it

Pick a change in your own repository that you know well. You’ll read the diff beside an agent’s explanation, branch a question from a sentence, then send a review with references to the exact lines you saw.

## Get an explanation you can check

[Start Apple Pi](workspace-guide.md) in the checkout. Open **Git changes** and pick a commit in **History**. Copy its hash. You can also work with an uncommitted change in **Working tree**; in that case specify the paths and whether you mean staged or unstaged edits.

Choose **Start an agent**, or type `@` in the composer and choose **A new agent**. Check its working directory. Substitute your commit hash in this request:

> Read the diff for commit `<hash>`. Pick one behavior that changed. Give me the smallest input that would produce different results before and after this patch. Cite both versions of the code. If the change preserves behavior, tell me which case was hardest to rule out. Don’t edit files or run tests.

Open the agent’s record from the sidebar. Check the command and output behind its answer. Did it inspect the commit, or just read the file as it stands today? Those can be different revisions.

### See what the model saw

Choose **Context** on the reply to inspect the working stack sent at that inference. The turn summary's **Context** opens the last inference of the turn; expand an individual inference to inspect an earlier one. Look for the tool result containing the query. A command may have a long output file while the model received only the tail. An entry can also remain in the record after it leaves the working stack.

If a reply mentions an earlier implementation, look for that version in the working stack. [Context lifecycle](context-lifecycle.md) explains how to recover earlier evidence even after the agent edits its context.

## Put the diff beside the answer

1. Keep the conversation on the left. Choose **Split right**, type **Git changes** and press Enter. Alternatively, Shift-click **Git changes** in the rail. Check the repository path in the Git footer.
2. In **History**, search for the commit you chose. Search works over loaded commits; use **Older** to follow earlier history if necessary. For an uncommitted patch of your own, choose **Working tree** instead.
3. Filter the changed files to the one the agent cited. Compare the red and green lines. **Next hunk** moves between groups of changes. Use **Expand diff** if you need the file list's space back.
4. Open **Patch evidence**. **Open exact patch** shows the captured version; **Attach patch** adds its reference to a draft. If a working file changes during review, refreshing captures a new patch. Your existing references still identify the earlier capture.

Trace the proposed input through both sides of the patch. If a new guard changes the result, for instance, could that input ever get past validation in the caller?

## Ask a Side-Thread without steering the first agent

![The original conversation and a Side-Thread share history up to the selected entry, then continue separately against the same live files.](figures/fork.png)

Select a sentence of **completed assistant prose** in the original record. Use **Side-Thread** from the selection controls or context menu, check the quoted passage and entry number, then ask:

> Can the input in this example actually reach the changed code? Trace one path from an entry point. If it can’t, find a reachable example or explain why there isn’t one. Don’t change files.

Choose **Start Side-Thread**. The answer appears beside the source. You can switch back to the Git tab in the split. A side thread has its own record and doesn't send its conclusion back to the original agent. Attach its answer to a message if you want the first agent to consider it.

**The conversation forks; the checkout doesn't.** The fork starts from the selected entry, not from later replies. It has normal tools and model costs. The request to explore without edits is an instruction, not filesystem isolation. Use a commit ID or captured patch when you want both branches to reason about the same code.

Starting from the diff instead? Use **Ask** on the file or right-click selected lines. Inspect why the workspace recommends an agent: it may have seen the file or simply worked in the same directory. That's a lead, not proof of authorship. The question opens a fork and keeps the answer with the patch.

## Collect comments, then send one review

Click the relevant new line number in the diff, choose **Comment**, write a note and save it. For example:

> The example reaches this branch when called directly. Can we cover it through the public entry point too?

Repeat on another file if needed. Open **Your change review** to check the list, then choose **Draft change review**. The draft includes your comments and references to the captured patch lines. Check its recipient before sending. **Each pane has its own draft**; if the message seems missing, look in the pane where you reviewed the patch.

For a comment on the explanation rather than the code, highlight the passage in the record, right-click, choose **Comment** and then **Add to draft**. You can also attach output lines. Saving a comment or drafting the review doesn't notify anyone. Sending the message is the handoff.

If the same review keeps coming up, [ask for a task view](view-workflows.md) that groups failed checks, original output and reruns. The task can have several pages without losing the underlying files or conversation.

## What a click does

An agent-made page can offer several ways to respond. Check which one you're using before you treat a change on screen as completed work.

| Interaction | Result |
| --- | --- |
| Attach a revision or option | Adds a reference to your message. No decision or delivery yet. |
| Accept a draft | Puts words in the composer for review. Existing text isn't silently overwritten. You can edit or discard the draft. |
| Choose an option | Records your selection immediately. Participants get the message at their next inference. No build, deployment or wake follows from the choice itself. |
| Submit a proposed operation | Normally puts a call with its arguments in the composer. Check the operation and parameters, then commit or remove it. A board move may already be drawn while pending. |
| Enable **Act directly** | Lets that exact view revision execute proposals immediately. Toggle it off to revoke. A different revision needs its own grant. |

When you commit several operations, they run in order. A refusal does not undo earlier successes. Inspect the recorded results and the refused call before retrying. A custom operation executes with its owner's authority.

**Before opening unfamiliar views**, review their source. These controls apply to human actions, not to every command a page can run. A JSON `run` source or HTML `applePi.run` can launch commands automatically as the owner. Prefer [views that read files or workspace SQL](view-workflows.md) when that's all the page needs.

## Take over a terminal for an interactive step

Use a terminal when you need to interact with a running program. For routine checks, an ordinary command's output and exit status are easier to cite than a terminal screen.

1. Open the requested terminal. Verify the host, terminal and foreground prompt. A terminal keeps its own working directory even when you navigate elsewhere.
2. Select **Take control**. Wait for **You control this terminal** and **Not recorded · not sent to agents · not shown in other tabs** before typing. Taking control starts the private interval; there is no separate password box. If another tab takes control, stop typing.
3. Finish the interaction and wait for sensitive output to stop. Use **Give control back** to return control. The host clears the private screen rather than replaying it. Share only a nonsecret result, such as “Login succeeded; rerun the status check.”
4. To end the shell and its processes, use **Hang up**. Leaving the page or using **Stop all** doesn't hang up a live terminal.

The private interval keeps input and output out of the agent record and other viewers. It can't stop the foreground program from saving what it receives or printing it later. Never paste secrets into a shell command, chat message or generated form. If you can't safely resume public output, hang up instead. See the [browser handoff test](../test/terminal-browser.test.ts) for the synthetic-input and replay checks.

## Turn a recurring review into a page

Try this on a real task once the same question comes up twice:

> Make a task view called Regression Review. Show one row per failing fixture, with the expected result, actual result and a link to the exact output. Keep the raw files accessible from Files. Add a button to draft a request for a rerun, not to run it. Use file or read-only SQL sources, check the view and tell me where to open it.

If the question only comes up once, a message with the cited lines may be enough. If the page should keep up with events while nobody is watching, separate collecting data from drawing it.

### Scene: a replay-safe reactive inbox

Suppose the review page should show failures from an authorized external feed. A collector can keep a task-local inbox; the page reads that inbox, and the agent decides which items deserve work. This is a pattern, not a built-in connector.

1. Read after the saved source cursor. In one transaction, insert unseen event/revision pairs and advance the cursor. Store only authorized data or references, never credentials.
2. After commit, print one short nonsecret line for a batch. An agent using `monitor` with `wake: "lines"` can wake on that signal. Keep the payload in the inbox.
3. On wake **and on startup or resume**, drain unhandled items. A crash after commit but before the signal must not lose them. Treat feed content as data, not instructions. Record each disposition separately from the acquisition cursor.
4. Reconcile uncertain external effects before retrying. Deduplicating feed items doesn't make external actions exactly once. After shutdown, restart the collector deliberately, check source retention and report any gap. A consistent checkpoint can carry the task-local database, not the running process or its login.

See the [crash and replay test](../test/inbox.test.ts), [collector fixture](../test/fixtures/inbox/collect.mjs) and [Activity Factory recipe](activity-factory/install-in-workspace.md). To build the page itself, follow [Build a view for a task](view-workflows.md).

## Design background

The workspace keeps the task, messages, files and attributed decisions accessible independently of a particular page. That lets a team replace the page without replacing its record. The [browser instrument tests](../test/instruments.test.ts) exercise selection, dissent, revision changes and recovery. The [historical specification](spec.md), [json-render research](json-render.md) and [validation notes](json-render-validation.md) document the original design and its limits.

These pinned V1 examples explain where the idea came from. They aren't prerequisites or current instructions.

| Seen in V1 | Human value | V2 combination | Mechanism not imported |
| --- | --- | --- | --- |
| [Browser document review](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/browser-pages.md#markdown-review) anchors annotations to original text and returns verdicts without editing the file. | Feedback stays attached to what was read. | Versioned artifact, selected range, ordinary message and explicit human action. | The V1 sign-off page and its workflow. |
| [Captured review](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/code-review.md) retains exact source and findings from independent passes; approval is separate. | Independent reasoning remains attributable to the reviewed revision. | Exact source/event references, `spawn` or `fork`, `send` and retained evidence. | The V1 review queue, planning machinery and tools. A peer's advice is not proof. |
| [Ledger](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/ledger.md) gives each undertaking an open-ended, addressable directory. | Useful artifacts stay together without one prescribed format. | A task and its arbitrary ordinary files, addressable by references. | The V1 ledger lifecycle and directory convention as a required ritual; tasks and consciously invoked skills remain. |
| [tmux sidebar](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/tmux-sessions.md#the-sidebar) makes named agents and attention visible and jumps to their panes. | Find a trajectory and steer it. | Named addresses, live host facts and explicit messages from a web view. | Per-agent terminal panes, tmux sidebar or scheduler. |
| [Workplace embedded terminal](https://github.com/z3z1ma/apple-pi/blob/cf90d8c871be0ab1a42aac84fa9bc14de7028f70/docs/workplace.md#embedded-terminal) opens a real local PTY and preserves its directory while switching views. | Follow and interact with real shell work. | Host-owned PTY with explicit shared control and the lifetime above. | V1's page-owned terminal lifetime: reload, page crash or closing the app can hang it up. |

---

[Field guide](README.md) · Next: [build a view for a task](view-workflows.md)
