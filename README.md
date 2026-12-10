# Apple Pi V2

**What does the minimum low-level operating system for reasoning look like?**

Apple Pi is an experiment in answering that question. It is a local agent harness and shared human workspace inspired by [Freehand](https://arxiv.org/abs/2612.02442), [the Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) and the Unix philosophy.

Instead of prescribing how agents should plan, reason, collaborate or remember, it gives them a small set of composable primitives, durable identities, and access to a real computer. They decide how to use them. The human works in the same environment, able to inspect evidence, participate in decisions, redirect agents and stop work.

[Get started](#get-started) · [Try the demo](#scripted-demo-no-credentials) · [Documentation](#documentation)

![The Apple Pi workspace: independent agents, live tool output, requests and an activity score](docs/screenshots/agent-workspace.webp)

*The live workspace. Six scripted agents, each with its own history, work and address.*

## Philosophy

### More intelligence, less scaffolding

[The Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html) argues that general methods which leverage computation have historically won over methods that encode our own understanding of a problem. What would it mean to apply that lesson to agent harnesses themselves?

A harness which makes planning, reflection, delegation and context management decisions on behalf of a model encodes a theory of how that model should think. As models become more capable, those decisions may become constraints rather than assistance. [Freehand](https://arxiv.org/abs/2612.02442) explores the alternative: give the model a shell, control of its own context, and a simple loop; let it figure out how to work.

Apple Pi shares that premise. Its ambition is to extend it beyond the individual agent to the organization of work itself.

### Why more than Bash?

Given Bash, a capable agent can build almost any system it needs. It can invent mailboxes, process supervisors, event queues, shared locks and its own representation of a task. Nothing prevents sophisticated patterns of collaboration from emerging from that one tool.

But universality is not the same as a good interface. Unix made an enormous space of programs easier to build by giving them a small vocabulary of processes, files, pipes and other composable mechanisms. The useful abstraction is not necessarily the lowest one possible; it is the one that makes a wide range of higher-level systems easy to express.

Apple Pi makes a similar bet about reasoning. Independent agents, messages, durable records, event waits and shared state earn their place in the core because many very different ways of working need them. Agents can compose them without repeatedly rebuilding the machinery underneath.

The goal is not the fewest possible tools, nor a tool for every conceivable workflow. It is the smallest useful vocabulary for independent and collective reasoning.

### Mechanism, not policy

Apple Pi owns execution, records, resource admission and the boundaries of the workspace. It does not appoint a planner, select a team structure, force reviews or dictate how agents reach agreement.

A planning pipeline, a group of independent researchers, a long-lived reactive inbox or a single agent with a shell are all programs one could construct on the same substrate. None is the architecture of Apple Pi itself.

![Prescribed workflows contrasted with agents that compose their own relationships using common primitives](docs/figures/organization.svg)

The wager is that the structures we need tomorrow will be different from those we imagine today. Build mechanisms that can express them, rather than baking today's favorite arrangements into the runtime.

## The reasoning loop

At its heart, Apple Pi is one host process running independent model sessions. Before an inference, it assembles the agent's working context. The model responds, the host executes its tool calls and records the results, and the loop continues until the agent settles or elects to wait. A waking event can start another run. No inference is needed while an agent is idle.

![The reasoning loop, with editable working context distinct from the durable record](docs/figures/reasoning-loop.svg)

The system prompt follows Freehand's: a minimal loop, the agent's approach is its own to manage, and its aim is to do what is asked efficiently and accurately. The host does not silently compact the working context. The agent may edit its own `context.json`, summarize a long investigation, remove irrelevant output or change model and effort. The durable history remains intact.

**Memory and attention are different things.** An agent deciding not to carry a past observation into its next inference need not erase the observation from history. Humans and peers can inspect the historical record, reconstruct the stack supplied at an inference, or fork an independent trajectory at an earlier point in the reasoning. Forking the reasoning does not roll back files or external effects.

See [the Freehand design notes](docs/research/freehand.md) and [context lifecycle](docs/context-lifecycle.md).

## Primitives for collective reasoning

An agent is a named, addressable participant, not a function call. The same agent can work, settle, receive a message and resume later. Agents can create other agents, cooperate with peers, and organize around durable tasks without a fixed chain of command.

| Mechanism | Example primitives |
|---|---|
| Execute | `bash`, `monitor`, interactive terminals |
| Create independent reasoning | `spawn`, `fork` |
| Communicate | `send`, requests, answers and exact references |
| Suspend and resume | `select`, `yield`, `exit`, run outcomes |
| Organize lasting work | Task directories, participants, task lifecycle |
| Synchronize | Versioned state, atomic transactions, advisory locks |
| Inspect and verify | Read-only SQL, observations, links, formal checkers |
| Manage attention | Editable context, checkpoints, explicit wakes |

The primitives are useful independently and in composition. A peer can run an experiment, another can inspect the evidence, both can work concurrently, and either can wait for the other's result without spending tokens polling. A script can call the host's operations, and an agent can create services that wake it when meaningful events occur. Reusable workflows can live in ordinary prompts, scripts or workspace files rather than become mandatory parts of the harness.

![An Apple Pi timeline aligning agent activity, forks, requests and command results](docs/screenshots/timeline.webp)

*The timeline reveals the organization that actually emerged: independent streams of reasoning, delegation, communication and execution. The host records what happened, not what a workflow expected to happen.*

See [process substrate](docs/process-substrate.md) for worked examples and [the operation schemas](docs/reference-schemas.md) for the precise interface.

## A workspace the work can shape

The same philosophy applies to the human interface. A fixed dashboard decides in advance how every problem should be presented. Apple Pi instead lets agents build task-specific instruments alongside their other artifacts: visual comparisons, charts, experiments, decision surfaces or live views of evidence.

![Shared artifacts and recorded evidence projected into task-specific views and human feedback](docs/figures/workspace.svg)

A view is a projection of the work, not a new source of truth. The host can still distinguish an agent's claim, a tool's recorded result, a human choice and an authorized operation. The human can point at exact evidence and send it back alongside a question; the agent can inspect or revise its work in response. The host's own controls remain available independently of generated views.

![A task-specific design instrument showing measurements, a decision and side-by-side previews](docs/screenshots/task-evidence.webp)

*An agent-made design instrument, not a hardcoded Apple Pi dashboard. All three workspace screenshots come from the credential-free scripted demo.*

There is no single required way to collaborate. A sentence, a shared terminal, a code diff or an interactive visualization might be the best interface for a particular moment. The aim is a workspace whose inhabitants can shape it as the work demands, without sacrificing the human's ability to see or intervene.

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
