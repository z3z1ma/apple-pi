# Apple Pi V2

**What does the minimum low-level operating system for reasoning look like?**

Apple Pi is an experiment in answering that question. It is a persistent, local environment in which agents can operate a computer, create independent peers, communicate, manage their own attention and organize their work. It gives the human a place to inhabit this work: to observe, understand, participate, redirect and stop it.

Rather than deciding how an intelligent agent should solve a problem, Apple Pi asks what capabilities would make it possible for the agent to discover the right approach for itself. It does not prescribe a method of coordination. It provides the means to coordinate.

[Get started](#get-started) · [Try the demo](#scripted-demo-no-credentials) · [Documentation](#documentation)

![Apple Pi's browser workspace, showing independent agents and the work they are doing](docs/screenshots/agent-workspace.webp)

*The workspace brings independent agents, their activity and the work that needs human attention into one place. Product screenshots in this README are from the credential-free scripted demo.*

## Finding the right abstractions

Three intellectual influences shape Apple Pi. The first is [the Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html): historically, general methods that leverage computation have ultimately prevailed over methods built around our own domain knowledge. Applied to agents, that suggests a harness should not tie the capabilities of future models to today's ideas about how an agent ought to think.

[Freehand](https://arxiv.org/abs/2612.02442) takes this seriously. Give a capable model a shell, an editable working context and a minimal request loop. Let the model choose its strategy instead of encoding planning, reflection and compaction into the harness. Apple Pi shares that premise, but extends it to the organization of work itself.

![Layered architecture: a real computer, Apple Pi primitives and agent-composed workflows](docs/figures/primitives.png)

*Different workflows, the same underlying host primitives. The host does not implement these workflows as separate modes.*

The third influence, [Unix](https://www.bell-labs.com/usr/dmr/www/hist.html), explains why Apple Pi goes beyond Bash. A shell provides a universal means of operating a computer. An agent with that alone could implement message delivery, process supervision, shared locks, event queues and an entire task system. In principle, any of these can emerge. But universality and convenience are different properties. Reconstructing these mechanisms is usually not the work the agent was asked to do.

Unix made a vast space of programs easier to express not by providing a prescribed solution to each problem, but by introducing a small vocabulary of useful abstractions: processes, files, pipes and signals. A program could be used in compositions its author never anticipated. We want the same property for reasoning.

**The goal is not the fewest possible tools. It is the smallest useful vocabulary for independent and collective reasoning.** Adding a primitive should unlock many new compositions, not merely automate one particular procedure. As models become more capable, the host should be an increasingly useful foundation for what they discover, rather than a constraint on what they can do.

## A process model for reasoning

Most chat interfaces treat an agent as a conversation that runs to completion. Apple Pi treats an agent as a named, independent participant with a durable address and history. It can run for a while, finish a piece of work, receive a message hours later and resume. A reasoning run need not last as long as the agent or the work it is doing.

The core loop is simple. The host constructs a request from the agent's working context. A model produces a response, choosing whether to call tools; the host executes those calls and returns recorded results into context. The model decides when to stop or suspend. The host is responsible for making that execution observable and for delivering events that may wake an idle agent. There is no inference while an agent is waiting.

![Reasoning loop showing working context, the model, host tools, durable history and historical forks](docs/figures/reasoning-loop.png)

*A working window and a permanent record are two separate objects. The window can change without rewriting the record.*

**History and attention are different things.** Freehand makes a particularly interesting choice: the model can edit its own working context. Apple Pi retains that idea. An agent can remove a long tool result after extracting its meaning, summarize several hours of investigation, or preserve a precise snapshot before trying something risky. It can decide which information belongs in its next inference. The historical record is retained independently of those decisions.

This distinction enables a different kind of exploration. If a reasoning path produces an unexpected result, another agent can inherit the historical context at that point and investigate independently. The original trajectory can continue. The history is not erased, and the fork does not roll back files or external effects. It is a branch in reasoning, not a virtual-machine snapshot.

![An agent's record with a failed shell command, its output, an independent fork and the controls to inspect context](docs/screenshots/agent-record.webp)

*An unexpected command result is a precise place from which to explore another line of reasoning. The record exposes the observed result, the fork and the context at the inference.*

The actual architecture is intentionally ordinary: one owning host process, independent model sessions, a durable SQLite record, workspace files, and access to a shell. The browser presents the host's state; local scripts call [model tools at `/api/tools` and controls or custom operations at `/api/ops`](docs/host-reference.md#script-calls). The host owns identity, execution, admission, records and event delivery. The model owns its approach to the work. See [context lifecycle](docs/context-lifecycle.md) and the [Freehand design notes](docs/research/freehand.md).

## Organization as something the agents construct

Consider a design problem. An agent can examine the requirements, ask a peer to verify a measurement, and suspend until the result arrives. It may then discover a disagreement that calls for a third perspective. A different problem may be solved entirely by a single agent. A long-lived monitoring task might instead require a script that watches for new events and wakes its owner only when something changes.

None of these is a distinct built-in Apple Pi workflow. They are patterns that can emerge from the same primitives. The agent can choose to follow a familiar plan–implement–review sequence, but it can also abandon the plan as new evidence makes that sensible. The organization itself becomes something the participants can reason about.

![Two independent agents coordinating through messages, waits and results](docs/figures/organization.png)

*One possible coordination pattern: an agent requests independent verification, suspends, and resumes on the peer’s recorded outcome.*

The mechanisms are deliberately general. For example, a message can carry a reference to evidence, an event wait can suspend an agent until several independent results have arrived, and a task provides a durable place for shared work. Agents need not keep an expensive model invocation alive while the computer or a peer is working on their behalf.

| Mechanism | Primitives |
|---|---|
| Run work | `bash`, `monitor`, interactive terminals |
| Create independent reasoning | `spawn`, `fork` |
| Communicate | `send`, requests, answers, exact references |
| Wait and resume | `select`, `yield`, `exit`, run outcomes |
| Organize lasting work | Tasks, directories, participants, lifecycle |
| Synchronize | Versioned state, transactions, advisory locks |
| Inspect and verify | SQL, observations, links, formal checkers |

Agents can also construct higher-level mechanisms with ordinary programs that invoke the host's operations. A reusable procedure can live as a prompt, a script or a service rather than a new control path in the runtime. Crucially, there is no mandatory manager, reviewer, planner or consensus protocol. Each can be useful, but none needs to be a universal rule.

![The Apple Pi timeline showing streams of agent activity, communication and execution](docs/screenshots/timeline.webp)

*The timeline reveals the organization that actually emerged. It is an execution history, not a prescribed workflow graph.*

This is also an important property for the human: work can be understood through what happened rather than through an assumption about how it was supposed to happen. See [process substrate](docs/process-substrate.md) for concrete compositions and the [operation schemas](docs/reference-schemas.md) for the vocabulary itself.

## Working together

Run `apple-pi` in another folder to open a second view of the same host. Choose a base directory when you start an agent. You can also [sign in as named people and follow a teammate](docs/team-access.md), or [connect your own machines](docs/network.md) to work with all your agents in one UI and invite other people to a conversation. Agents stay on the machine where they started. No account service or hub is required for solo use. [Ordinary Bash scripts](docs/network.md#agent-operations) use the same names, addresses and events through `curl`, including `peers`, `send` and `select`.

## A workspace that the work can shape

A fixed dashboard makes a similar assumption to a fixed orchestration graph: that we know in advance what form useful work will take. A question about a parser might benefit from a visual comparison of two byte streams; a question about a design could be better answered with renderings at several viewport sizes. Neither is necessarily best served by more prose in a chat window.

Apple Pi lets agents build their own instruments. They can write a JSON or HTML view as an ordinary file, refer to measurements and artifacts, and present it to the human beside the durable record. These views can be specific to one task and discarded or rewritten when the question changes.

![Agent, human, task-specific view, source evidence and independent host controls](docs/figures/workspace.png)

*The instrument is built for a particular comparison. It can change while the evidence underneath remains available.*

An instrument is a way of looking at the work, not a replacement for the work or its evidence. A human can inspect an actual artifact and ask about an exact reference. An agent can answer with the result of a real experiment. A recorded tool result remains different from an agent's interpretation, a human choice, or an authorized operation. The host's own controls remain independent of generated interfaces.

![An agent-made instrument displaying design measurements and side-by-side alternatives](docs/screenshots/task-evidence.webp)

*This design comparison is an agent-authored view, not a dedicated Apple Pi feature for choosing layouts.*

The human is not just an observer, nor a manager who must approve each step. Sometimes they work alongside agents, settle a question, provide expertise only they possess, or take over a terminal. Sometimes they leave a collection of agents to finish the work on their own. The environment should support all of these relationships without establishing a mandatory one.

For decisions that need explicit human input, agents can raise a structured [elicitation](docs/elicitation.md) in **Needs you**. An agent can also consult the other participants of its task before asking: independent recommendations, peer critique, and minority dissent are presented alongside the choices rather than hidden behind a majority vote. The human makes the decision; consultation is advice, not an approval gate.

The ambition is to build an environment in which both humans and intelligent agents can discover how to work together. The infrastructure is stable; the methods and forms of work are free to evolve. See [view workflows](docs/view-workflows.md), [composable workspace](docs/composable-workspace.md) and the [Activity Factory example](examples/activity/README.md).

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

Launch in a fresh working directory. This uses your existing host if one is running; choose a separate `APPLE_PI_STATE_DIR` and `PORT=0` for an isolated profile:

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

The browser host keeps its durable record in SQLite (`~/.apple-pi/workspace.db` by default, independent of launch directory), with workspace files for context, transcripts and artifacts. Its observations and measurements are separate from the words of agents and humans. The record survives a restart, but live commands are not resurrected. A portable checkpoint captures the database and task directories, not your entire machine or credentials.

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
