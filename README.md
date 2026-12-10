# Apple Pi V2

**What does the minimum low-level operating system for reasoning look like?**

Apple Pi is an experiment in that direction. Give intelligent agents the means to operate a computer, create independent peers, communicate, manage their own attention and organize their work. Leave the methods to them. Give the human a workspace in which that work is visible, inspectable and interruptible.

The result is a local, persistent environment for reasoning, not a framework for a particular way of reasoning.

[Get started](#get-started) · [Try the demo](#scripted-demo-no-credentials) · [Documentation](#documentation)

![Apple Pi's browser workspace, showing independent agents and the work they are doing](docs/screenshots/agent-workspace.webp)

*The workspace brings independent agents, their activity and the work that needs human attention into one place. Product screenshots throughout this README are from the current UI running the credential-free scripted demo.*

## 01 — Find the right primitives

![A shell gives access to general computation; common reasoning primitives make many different forms of work easy to express](docs/figures/primitives.svg)

Three ideas motivate Apple Pi:

| | The lesson |
|---|---|
| [The Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) | Bet on methods that scale with intelligence and computation, not on our ability to anticipate the right solution. |
| [Freehand](https://arxiv.org/abs/2612.02442) | Apply that lesson to the harness itself. A model with a shell and control of its context can discover how to do the work. |
| [Unix](https://www.bell-labs.com/usr/dmr/www/hist.html) | A small vocabulary of well-chosen, composable primitives can make a vast space of possible programs easier to express. |

**Why more than Bash?** A capable model with Bash can implement a mailbox, a process supervisor, a shared lock, an event queue or a task system. Any of these can emerge from general computation. But having to build them anew is rarely what the agent is trying to accomplish. Processes, files and pipes made Unix valuable not because the computation was otherwise impossible, but because they made useful compositions natural.

Apple Pi applies that distinction to reasoning. Its bet is that there is a small, broadly useful vocabulary of operations for independent and collective intelligence. The goal is not to minimize tool count at all costs, and not to encode every useful workflow. The goal is to find the right level of abstraction.

## 02 — Give reasoning a process model

![The model's working context and reasoning loop, separate from the durable history that can be inspected and forked](docs/figures/reasoning-loop.svg)

An agent is a named, addressable participant, not a function call. One host runs independent model sessions; each session uses a simple request–response loop. The agent decides what tool to call, when to settle and when to wait for another event. Waiting requires no model inference.

In particular, **history and attention are different things.** The host retains the historical record. The agent controls its working context (`context.json`), including what to summarize, trim or carry forward. There is no mandatory compaction or reflection step. Humans and agents can reconstruct the context at an earlier inference or fork an independent line of reasoning from it. Forking a conversation does not rewind the filesystem or undo external effects.

![An agent’s record with a failed shell command, its output, an independent fork and the controls to inspect context](docs/screenshots/agent-record.webp)

*The record lets you navigate from what an agent said to what actually ran, inspect its context, or branch off an independent investigation.*

The architecture is intentionally ordinary: one owning host, independent model sessions, a SQLite record, workspace files, and a shell. The browser is a projection of the host’s state; local scripts use the same host operations through HTTP. The host is responsible for durable identity, execution, admission, records and event delivery. The model is responsible for the reasoning. See [context lifecycle](docs/context-lifecycle.md) and the [Freehand design notes](docs/research/freehand.md).

## 03 — Let organization emerge

![Independent agents build a pattern of collaboration from actions, messages and event waits instead of following a fixed orchestration graph](docs/figures/organization.svg)

Imagine a design problem. One agent examines the constraints, asks a peer to check an alternative, continues its own work, and waits for an independent measurement before making a recommendation. A different problem might need no peer at all. A third might need a long-lived observer that wakes in response to new evidence.

These are not three modes of Apple Pi. They are different compositions of the same mechanisms:

| Mechanism | Primitives |
|---|---|
| Run work | `bash`, `monitor`, interactive terminals |
| Create independent reasoning | `spawn`, `fork` |
| Communicate | `send`, requests, answers, exact references |
| Wait and resume | `select`, `yield`, `exit`, run outcomes |
| Organize lasting work | Tasks, directories, participants, lifecycle |
| Synchronize | Versioned state, transactions, advisory locks |
| Inspect and verify | SQL, observations, links, formal checkers |

There is no mandatory coordinator, planner, reviewer or consensus system. Agents can construct any of those when useful. They can write ordinary scripts that invoke host operations and create services that wake them when meaningful events occur. A reusable pattern can live in a prompt or a program, not in the host's control flow.

![The Apple Pi timeline showing streams of agent activity, communication and execution](docs/screenshots/timeline.webp)

*The timeline is the resulting execution history, not a predeclared workflow graph. It lets the human see how work actually unfolded.*

See [process substrate](docs/process-substrate.md) for compositions and [operation schemas](docs/reference-schemas.md) for the vocabulary itself.

## 04 — Let the work shape the workspace

![Agents turn evidence into task-specific instruments; humans inspect and return precise feedback through host mechanisms](docs/figures/workspace.svg)

A predefined dashboard makes the same assumption as a predefined orchestration graph: that we know in advance what form the work will take. Instead, agents can create visual instruments alongside their other artifacts. A comparison of two designs, a chart of measurements, an interactive experiment: each can be expressed as its own view.

![An agent-made instrument displaying design measurements and side-by-side alternatives](docs/screenshots/task-evidence.webp)

*A task-specific instrument. The view is authored by an agent, rather than being a dedicated product feature for this type of decision.*

A view is a projection, not a new source of truth. A tool result, an agent's interpretation, a human choice and an authorized action remain different records. The human can point to precise evidence and ask a question, redirect an agent or take control of a terminal. The host's controls, including Stop, do not belong to the generated interface.

The ambition is not to remove the human from the loop, or to make the human manually manage every loop. It is to create an environment in which agents and humans can determine together how best to work, with a shared record of what happened.

See [view workflows](docs/view-workflows.md), [composable workspace](docs/composable-workspace.md) and the [Activity Factory example](examples/activity/README.md).

## Get started

The primary product is a local browser workspace built on the [Pi SDK](https://github.com/earendil-works/pi).

**Prerequisites:** Node 26 or newer, Bash, a browser and, for real agents, a configured Pi model and credentials (or the appropriate provider environment key). Tested on macOS; Linux is intended but not verified, and Windows is unsupported.

**Trust:** Apple Pi is not a sandbox. Agents run with your OS user's access to files, credentials, processes and networks. Use a disposable workspace for exploration; changing directories does not isolate access. Real model runs may cost money.

### Global CLI (Bun or npm)

With Node 26 available on PATH, choose one installer:

```sh runnable
bun install -g --trust github:z3z1ma/apple-pi
```

```sh runnable
npm install -g --allow-scripts=apple-pi,esbuild,node-pty,protobufjs https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
```

Launch in a fresh workspace:

```sh runnable
work=$(mktemp -d)
cd "$work"
apple-pi
```

The host opens a sign-in link in your browser. Type `@` in the composer, select **A new agent**, and give it a real question or task. Try asking it to investigate something with independently checkable evidence; watch what it decides to do, and examine its record. See the [first assignment](docs/workspace-guide.md#your-first-assignment) for a guided exercise.

### Scripted demo (no credentials)

From a source checkout:

```sh runnable
npm install
npm run demo
```

Open the printed sign-in link. The demo uses scripted model responses and temporary state and work directories; it does not use paid inference. Open **Choose a board layout** from the task rail, explore its agent activity and views, or follow the timeline as work unfolds. Ctrl-C stops the demo.

### Other ways to run

- [Source checkout](docs/workspace-guide.md#source-checkout), [model configuration and authentication](docs/cli-reference.md), including [Claude subscription models](docs/workspace-guide.md#claude-subscription-models).
- Experimental [standalone executable](docs/native-cli.md) and [desktop build](docs/desktop.md).
- Experimental [native Pi extension](docs/workspace-guide.md#native-pi-extension-experimental): a lighter, independent expression of the same philosophy inside Pi's terminal UI. Its capabilities and lifecycle differ from the browser host.

## Trust and limits

Apple Pi is built for trusted local work, not isolation from potentially hostile agents. Stop interrupts model work and reaches supervised and host-marked processes, but cannot undo effects or guarantee termination of work delegated to external services or processes outside its control. Displaying an agent-made file view can run owner-authorized host commands; open only views from trusted authors.

The browser host keeps its durable record in SQLite (`.apple-pi/workspace.db` by default), with workspace files for context, transcripts and artifacts. Its observations and measurements are separate from the words of agents and humans. The record survives a restart, but live commands are not resurrected. A portable checkpoint captures the database and task directories, not your entire machine or credentials.

See the [complete trust and limits](docs/workspace-guide.md#trust-and-limits) and [CLI reference](docs/cli-reference.md) for the details of local operation, state, authentication, restoration and process supervision.

## Documentation

| Subject | Guide |
|---|---|
| Installation, first assignment, workspace and tools | [Workspace guide](docs/workspace-guide.md) |
| Configuration, authentication and state | [CLI reference](docs/cli-reference.md) |
| Agents, events and coordination | [Process substrate](docs/process-substrate.md), [task execution](docs/task-execution.md) |
| Context and historical evidence | [Context lifecycle](docs/context-lifecycle.md), [coordination projections](docs/coordination-projections.md) |
| Operations, scripting and services | [Host reference](docs/host-reference.md), [operation schemas](docs/reference-schemas.md) |
| Agent-made interfaces | [View workflows](docs/view-workflows.md), [Activity Factory](examples/activity/README.md) |
| Native Pi extension | [Native reference](docs/native-reference.md), [capability map](docs/plugin-capabilities.md) |
| Development | [Repository map](docs/workspace-guide.md#repository-map), [code quality](docs/code-quality.md), [architecture map](docs/architecture-governance/map.md) |
| Design and intellectual background | [Freehand notes](docs/research/freehand.md), [design rules](docs/design.md), [historical design rationale](docs/composable-workspace.md) |

The full [documentation map](docs/workspace-guide.md#read-more) includes historical specifications and research. Current implementation and runtime-generated schemas settle exact behavior.
