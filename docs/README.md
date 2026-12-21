# Apple Pi field guide

[Apple Pi](../README.md) runs a host on your computer. The browser is one way to look at it. Start with [your first session](workspace-guide.md) if you haven't launched it yet.

## Find your way around

![Floor in the development workspace, with the agent list, activity strip and message composer](screenshots/live-floor.png)

**Floor** shows who’s working, who’s waiting and who needs an answer. Open an agent to read its record or send it a message. In **Time**, select an earlier point to see the context behind a response or fork from it. In **Codebase** and **Git changes**, you can work in the same files as the agents.

A few distinctions help when moving between these views:

- An **agent** (a *trajectory* in the API) has a persistent identity. A **run** is one stretch of work. Finishing a run leaves the agent available for another message.
- A **task** gives work a durable home. Agents can come and go, and the same agent can contribute to several tasks.
- A **view** is a way to look at the work. You can open several, or [make your own](view-workflows.md). Closing a view doesn’t end the work.

## Guides

| If you're asking… | Go to… |
| --- | --- |
| What else could I ask an agent to do? | Open [The Spellbook](spellbook.md). |
| What came back while I was away? | [Catch up on results](workspace-reference.md#catch-up), then follow a request through the work. |
| Could one agent coordinate my team? | Try [Studio](../examples/studio/README.md) without installing a manager. |
| Can I demonstrate a bug to an agent? | [Share a persistent browser tab](browser-tabs.md) with [an agent in Bash](browser-agent.md), or try the [disposable browser example](../examples/shared-browser/README.md). |
| How do I work alongside an agent? | [Put a diff beside its explanation, comment on lines and take over a terminal](composable-workspace.md). |
| How do I ask without interrupting? | [Side-Threads](host-reference.md#side-thread-questions) and [record navigation](workspace-reference.md#work-alongside-the-record). |
| Why is this agent waiting? | [Mail and event conditions](process-substrate.md) or [five diagnostic SQL queries](coordination-projections.md). |
| What should I leave for the next person? | [Hand off a moving target](handoff.md). |
| What can I safely cut from a long conversation? | [Working context, checkpoints and history](context-lifecycle.md). |
| How do I collect a decision rather than another opinion? | [Human decisions, contributions and dissent](elicitation.md) · [Build an interactive proposal](decision-visuals.md). |
| Can an agent build the interface I need? | [Publish a task view](view-workflows.md), then inspect [an event-driven example](../examples/activity/README.md). |

## Operating the host

**Setup.** [CLI and environment](cli-reference.md) · [Directories and workspace rules](workspace-reference.md#directories-on-one-host) · [Spellbook settings and files](workspace-reference.md#spellbook)

**Bound the work.** [Pause, cancel or close](task-execution.md) · [Usage, advisory spend targets and hard concurrency caps](task-accounting.md) · [Task working directories](task-workspaces.md) · [What Stop can reach](workspace-reference.md#trust-and-limits)

**Choose where people work.** [Named access](team-access.md) shares one host's record with trusted people. [Networking](network.md) connects separate hosts through a relay. These are alternative startup modes. For a concrete two-machine job, try [Field Lab](../examples/field-lab/README.md).

**Pick the right edition.** These guides target the Node browser host. The [compiled CLI](native-cli.md) and [desktop shell](desktop.md) use Bun instead of Node. The [native Pi extension](native-reference.md) runs inside Pi's terminal UI, with [different tools and persistence](plugin-capabilities.md). It doesn't attach to the browser host.

## Write an integration

1. Find the [operation name](tool-vocabulary.md). A model tool, an HTTP control and a local executable have different callers.
2. Look up [authentication, discovery and errors](host-reference.md) and the [generated parameter schemas](reference-schemas.md). For an installed host, use the matching `reference/host.md`, `reference/views.md` and `reference/decisions.md` in its state directory.
3. Choose the smallest surface that works. A read-only [SQL projection](coordination-projections.md) may be enough. Use a [view](view-workflows.md) for interaction, an [operation or service](host-reference.md#extension-files) for executable code. These run with real local authority.

## Design and implementation

Start with [Freehand meets Unix](../README.md#freehand-meets-unix) and the [notes on the Freehand prompt](research/freehand.md). For the mechanics, read [how reasoning processes communicate](process-substrate.md). The [Activity Factory](../examples/activity/README.md) shows how an inbox, a few executable files and two agents compose into a system that keeps accepting work.

## Read the code

Follow a single action rather than the entire tree:

| Action | Path through the implementation |
| --- | --- |
| Launch from a second directory | [Startup](../src/main.ts) → [profile owner](../src/profile.ts) → [browser access](../src/browser-access.ts) |
| Ask the model a question | [Host](../src/host.ts) · [working context](../src/context.ts) · [record](../src/store.ts) |
| Wait for a command | [Shell tools](../src/bash.ts) · [admission](../src/admission.ts) · [event selection](../src/select.ts) |
| Open a task-specific page | [View files](../src/instruments/) · [browser renderers](../src/ui/views/) · [workflow tests](../test/live-views.test.ts) |
| Reach another machine | [Peer transport](../src/network-transport.ts) · [Rust relay](../hub/src/) · [network tests](../test/network-routes.test.ts) |

[Repository map](workspace-reference.md#repository-map) · [Development checks](code-quality.md) · [Interface design](design.md) · [Architecture notes](architecture-governance/map.md)

## Design archive

These are snapshots of the project's development, **not operating instructions**. Read the [original brief](task.md) and [host specification](spec.md) for the early constraints, [multiplayer scenarios](multiplayer.md) for the collaboration model, and [architecture decisions](architecture-governance/decisions.md) for implementation tradeoffs. The [SDK notes](pi-sdk-notes.md), [rendering experiment](json-render-validation.md), [extension plan](plugin-plan.md) and [research notebooks](research/) describe particular versions or experiments.
