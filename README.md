# Apple Pi

**What does the minimum low-level operating system for reasoning look like?**

Apple Pi is a coding harness built on [Pi](https://github.com/earendil-works/pi). It gives language models a computer, control over their own context, and a few ways to create and communicate with other reasoning processes. You work alongside them in a local browser workspace.

The experiment is to see how much of the harness can be left unwritten. If a model discovers a better way to work, can it put that idea into practice without waiting for us to ship a new version?

![Apple Pi in dark mode: trace Kit’s failing test in Time, open Mira’s notification, compare usage by agent and review the Git diff.](docs/screenshots/coding-harness.gif)

*Scripted demo: Kit reproduces a $5 shipping charge on a $50 order. Follow the failed test in Time, see Mira’s fix pass all three tests, then compare token usage and review the diff.*

## Get started

Pick one way to install `apple-pi`. You’ll need Bash and a browser. Apple Pi uses [Pi’s model catalog, custom models and provider credentials](docs/cli-reference.md#startup-configuration).

**Homebrew · Mac desktop app + CLI** (Apple silicon or Intel). Choose the cask if you want Apple Pi.app. It includes `apple-pi`, so skip the other installs.

```sh runnable
brew install --cask z3z1ma/tap/apple-pi
```

**Homebrew · CLI + browser workspace** (macOS or Linux, ARM64 or x86-64). On WSL2, run this inside your Linux distribution.

```sh runnable
brew install z3z1ma/tap/apple-pi
```

Both Homebrew packages follow [GitHub prereleases](https://github.com/z3z1ma/apple-pi/releases). On macOS, the [CLI formula](docs/releases.md#homebrew) works without Developer ID signing. Gatekeeper may block the desktop cask if the app isn’t notarized.

**npm** · Install from `main` with Node.js 26+.

```sh runnable
pkg=https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
npm install -g --allow-scripts="$pkg" --allow-scripts=esbuild \
  --allow-scripts=node-pty --allow-scripts=protobufjs "$pkg"
```

**Bun** · Same source, installed with Bun. The build and CLI use Node.js 26+ by default.

```sh runnable
bun add -g --trust https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
```

Already using Pi? Run `apple-pi` in a project you trust. Otherwise, [choose a model and provider](docs/workspace-guide.md#choose-a-model-and-start) first. Open the private sign-in link and choose **Start an agent**. Agents run with your OS permissions, and model requests may cost money. [First session](docs/workspace-guide.md) · [More install options](#more-ways-to-run-apple-pi) · [Documentation](docs/README.md)

<!-- markdownlint-disable MD033 -->
<p align="center">
  <a href="docs/screenshots/engineering-portfolio.png"><img src="docs/screenshots/engineering-portfolio.png" width="49%" alt="A deployment dashboard an agent built inside a conversation"></a>
  <a href="docs/screenshots/live-host.png"><img src="docs/screenshots/live-host.png" width="49%" alt="The workspace with the agent rail, activity strip, code editor and a draft message"></a>
</p>
<p align="center">
  <a href="docs/screenshots/activity-diagram.png"><img src="docs/screenshots/activity-diagram.png" width="49%" alt="Ori diagramming the architecture of the activity feed"></a>
  <a href="docs/screenshots/git-terminal.png"><img src="docs/screenshots/git-terminal.png" width="49%" alt="Git history beside a live terminal handed over by an agent"></a>
</p>
<!-- markdownlint-enable MD033 -->

*An agent-built dashboard, the code editor, an architecture sketch and a terminal beside Git. Open any screenshot for a closer look.*

## Freehand meets Unix

[Freehand](https://arxiv.org/abs/2612.02442) asks how far you can get by taking things away. Give the model Bash, make its working context a file it can edit, and put it in a loop. How to explore a codebase, when to make a plan, what to remember, even how to deal with a filling context window: these are problems a model can reason about.

Behind this is [Rich Sutton’s Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html): general methods that can take advantage of more computation tend to win out over the knowledge we painstakingly build in. We can spend a great deal of ingenuity encoding what we know about solving a problem today, only to find that a more capable model has to work around our solution tomorrow.

So why give it anything more than Bash?

Consider what [Unix](https://www.bell-labs.com/usr/dmr/www/hist.html) got out of a pipe. You could already write a program that did everything on both sides of the pipe. What changed was that two programs, written years apart by people who had never met, could become parts of a third program neither author had imagined.

**Bash makes almost anything possible. A good primitive changes what’s easy to invent.**

![A loop, a tree and a network built over the same vocabulary of bash, spawn, fork, send, select and state](docs/figures/vocabulary.png)

An agent with a shell could build a mailbox, invent an addressing scheme, or write a scheduler. But the value of a mailbox depends a great deal on whether anyone else knows how to reach it. These are good candidates for a shared vocabulary. A particular theory of how to run a software team is a much worse one.

That’s the design test for Apple Pi: **does a new primitive let the participants express many things we didn’t anticipate, or does it make them better at following a procedure we already had in mind?**

## What would you whisper to the machine?

An agent is halfway through an explanation when you realize you’d rather work it out yourself. There’s a spell for that. Type `/let-me-guess` in the composer:

> Give me a small, surprising case that turns on the idea I’m trying to understand. Let me commit to a prediction before you reveal what actually happens. Use the difference between the two to help me repair my mental model.

A spell is a little piece of language worth keeping. Sometimes it asks for a great deal of work. Sometimes, as here, it asks the machine to leave the most interesting part to you.

Open **Spells** and browse [the Spellbook](docs/spellbook.md) by the situation you’re in. Selecting a spell puts the words in your draft. Change them, combine them, add the thing you’re working on. Only the message you send goes to the agent. The book can grow indefinitely without taking up another word of the model’s working context.

## A model can write its next prompt

Here’s a peculiar thing you can do in Apple Pi. Ask an agent to look at an image it just produced. It can write a little program that inserts the image into `context.json`. On the next inference, a vision-capable model can see it.

The same mechanism lets it remove the image.

That second operation gets more interesting the longer you work. Imagine iterating on a UI for an afternoon. At the end you have forty screenshots. Perhaps the only two worth keeping in front of you are the first one, which shows what you were trying to fix, and the most recent one. Perhaps screenshot seventeen captured a glitch you haven’t been able to reproduce since. How would a general-purpose compaction algorithm know?

![The full history retains eight cards while the next request carries a selection of three](docs/figures/memory.png)

Apple Pi keeps two accounts of a conversation. The **record** tells you what happened. The **working context** is what an agent wants to carry into its next inference. The host never automatically shortens it. An agent can edit the file directly, write a program to transform it, or leave a [checkpoint](docs/context-lifecycle.md) with a summary and outstanding commitments.

You can go back to an inference, inspect **What the model saw**, and compare it with the next one. If an agent forgot a constraint, you can find out whether it was still in the request. If it claims a shorter context saved money, you can look at the cache reads, writes and cost on either side of the edit. Sometimes throwing information away is surprisingly expensive: a shorter prompt can lose a long cached prefix.

Even the choice of model lives in [a file](docs/context-lifecycle.md#model-choice-file). Change `model.json` and a different model can take the next turn in the same history. If the model can change, and the contents of its memory can change, what exactly persists?

In Apple Pi, it’s the identity of the process. You can still address it by name. Its mailbox, working directory, history and obligations to other participants are still there. And now there’s an interesting choice to make when you want a second process.

## What would you fork?

Suppose an agent has spent an hour getting a failure down to a six-line program. It has also spent an hour convincing itself of the wrong explanation.

You want a second opinion. How much of that hour should the second agent inherit?

With `spawn`, you can give a fresh agent just the six lines. With `fork`, you can start it at the moment the reproducer first worked, before the explanation took hold. Or you can fork at the end and ask it to attack the argument with the benefit of everything learned since.

A built-in “second opinion” button would have to pick a default. With `spawn` and `fork`, the choice of what to share becomes part of solving the problem. You can make that choice, and so can the first agent.

There’s even a way to bookmark surprise. Before running a command, an agent can tell `bash` whether it expects success or failure. If the prediction is wrong, the host marks the result as a fork point. A test that unexpectedly *passes* can be a much better place to start an investigation than the hundredth test that failed.

You can do this in passing, too. Select a sentence in an agent’s reply and open a [Side-Thread](docs/composable-workspace.md#ask-a-side-thread-without-steering-the-first-agent). Ask the awkward question there while the original agent keeps working. If you learn something useful, send the answer back by reference. Otherwise the detour never takes up space in the original conversation.

A fork branches the reasoning. The computer doesn’t rewind. Both agents see the live files, including changes made since that moment. If you also want a branch in the code, there’s a perfectly good tool for that: Git.

## Who writes the program that coordinates the agents?

Often nobody needs to. One agent can finish the job. Two can exchange a few messages and go their separate ways.

A process can outlive a particular run, just as a command it started can outlive the turn that launched it. An agent can `send` a finding without waking its recipient. With `select` it can ask the host to wake it when two peers have finished, a build fails, or a person answers a question. The host can sit on that condition for days without spending a token. The [wait itself](docs/process-substrate.md#waiting-for-events) survives a host restart, even though a shell command won’t.

![Apple Pi’s Time view showing activity across agents on the development host](docs/screenshots/live-time.png)

*Time is a picture of the organization that emerged. You don’t draw it before you start.*

### Ask the system instead of asking everybody

One way to find out what twelve agents are waiting for is to send twelve messages asking for a status update. This is an elaborate way of changing the answer.

Another is to ask SQLite:

```sql
SELECT p.name, w.event
FROM process_status AS p
JOIN select_wait_nodes AS w USING (trajectory_id)
WHERE w.kind NOT IN ('any', 'all')
ORDER BY p.name, w.path;
```

An agent can run that query through `introspect`. So can a script or a live view. You get the individual conditions in active waits, from a particular message to the release of a lock. Nobody has to wake up to explain themselves. If you need to distinguish “either” from “both,” the [whole expression tree](docs/coordination-projections.md#wait-trees-and-dependency-graph) is there too.

This makes the organization itself available for inspection. An agent can discover that two peers are waiting on the same resource, follow a request back to its sender, or look at its own recent runs and notice that it’s spent the morning acknowledging messages. It can change how it works on the strength of what it finds. If one lesson should outlive the investigation, agents can write it into [INVARIANTS.md](docs/workspace-reference.md#workspace-rules). The host reads that file afresh on every inference, alongside the human’s `AGENTS.md`. There’s no mandatory reflection step.

### Give the work a lifetime of its own

A process is a poor place to keep the only copy of a job. In Apple Pi a [task](docs/task-execution.md) gets a directory. Its description is `task.md`. Put a reproducer, a half-finished patch, a benchmark corpus or a page for exploring the results beside it. The people and agents doing the work can change without moving any of it.

For things that can’t safely be settled in prose, a task also has [versioned state](docs/process-substrate.md#shared-state-and-advisory-claims). Say I’m testing revision A while you’re preparing B. I can publish “passed” on the condition that the candidate is still A. If you got there first, my write fails. We don’t need to convince either model to be more careful about races. We can give them an atomic operation.

You can [measure and bound work](docs/task-accounting.md) at this level, too. A command stays charged to the task that started it even if its agent has since moved on. You can cap concurrent runs and commands across a tree of tasks, or set an advisory spending target and have an agent wake when the tree reaches 80% of it. What it does about that is up to you and the agent.

## Software the harness didn’t ship with

Sometimes a pattern turns out to be worth keeping. Then you can write a program. So can the agent.

This is where the two ideas meet. Freehand gives a model a shell. Apple Pi makes [the coordination primitives callable from that shell](docs/host-reference.md#script-calls). Now a model can write a program that calls on other models, including one that decides, most of the time, that **no model needs to be called at all**.

For instance, here’s much of the architecture of an [inbox that turns notifications into work](examples/activity/README.md):

```text
Triage/
  services/
    activity-github
    activity-slack
    activity-atlassian
  instruments/
    activity.json
```

The executables collect notifications in an inbox and print a line when there’s something new. Because they live in this agent’s `services/` directory, that line wakes Triage. It can investigate, ask a person, pass work to a peer, or leave a note explaining why nothing needs doing. The file in `instruments/` gives you a window into the same inbox.

Neither “Triage” nor “inbox” has any special meaning to Apple Pi. You can throw away this entire arrangement without changing the harness. That’s where we want most of the interesting software to live.

## The human gets a computer, too

There’s a curious asymmetry in giving a model a shell, a filesystem and the ability to write arbitrary software, then asking it to squeeze everything it learns back through a chat bubble.

If you’re working on a font, ask for a type specimen. If you’re tuning a layout algorithm, ask for a slider and a gallery of the cases where it breaks. An agent can [write an interface](docs/view-workflows.md) as a file and open it beside the conversation. It can be useful for ten minutes. That’s a perfectly good lifetime for a piece of software.

A view can read files, run a query over the workspace and update as the answers change. It can be a handful of native components described in JSON, or an HTML page with its own JavaScript and canvas. A useful one can stay in the workspace as an instrument. An interesting one can become the subject of the next conversation.

The dashboard at the top of this page started with a request: “help me visualize this with charts, numbers, and other interesting things.” Here’s the rest of the reply.

![An agent’s reply showing deployment checks over time, priorities and the next milestone for each workstream](docs/screenshots/deployment-progress.png)

The chart answered the immediate question. The agent also left behind a **Work Cockpit** that refreshes from GitHub while it’s open. Tomorrow you can open the instrument instead of asking the question again.

You can point at a region of an image, a line in command output or a hunk of a [captured Git diff](docs/workspace-reference.md#git-changes-and-review) and attach it to a message. When you say “this,” the other participant gets a reference to the thing you meant, even if the working tree has moved on.

![The Floor view with running, waiting, interrupted and settled agents, and a question for the human](docs/screenshots/live-floor.png)

On [Desktop](docs/desktop.md#local-browser), agents can open native browser tabs on their own. Select a tab under **Machine** to watch or take back control, or use **Give control…** on your own tab. All tabs share sign-ins. In the [web workspace](docs/browser-tabs.md), open or watch a tab under **Machine** and use **Give control** or **Take control** on the same page. The host runs regular Chrome with a separate, persistent profile. A Linux server without a graphical session also needs Xvfb.

Sometimes you want the keyboard. You can [take over a live terminal](docs/composable-workspace.md#take-over-a-terminal-for-an-interactive-step), finish an interactive step privately, then hand the same session back. Sometimes you want to leave for the afternoon and come back to the three questions that actually needed you.

### What if the most useful answer is the dissent?

Imagine deciding whether to change a file format. Three agents recommend the change. A fourth has spent the morning reading an importer nobody else knew existed.

A summary that says “most reviewers agree” has managed to discard the most valuable piece of information in the room.

An agent can send a one-way notice or open a [decision](docs/elicitation.md). Only the question goes into **Needs you**. You can answer right away or invite the fourth agent to attach the failing fixture. The importer’s maintainer can weigh in too. If the question changes from “Should we switch?” to “How long should we support both formats?”, you can still see which question each person or agent was answering.

Sometimes the best way to choose is to try it. An agent can build a [simulator](docs/decision-visuals.md), and another can offer a different model alongside it. Either can suggest values for your answer. You compare those values in Apple Pi, edit them if you like, and decide whether to submit.

### Some questions deserve fewer opinions

Take a question from the design of Apple Pi itself. A message arrives just as its recipient finishes a run. Is there an ordering of those two events that leaves the message sitting in an inbox forever?

You could have five agents read the scheduler. You could also have one of them [write down a model of the scheduler](docs/research/PluginLifecycle.tla) and ask a computer to explore every interleaving in a small, finite instance.

Apple Pi’s [`verify`](docs/host-reference.md#formal-verification-shared-with-the-pi-extension) tool speaks to TLC, Apalache, Alloy and Lean. The distinction it tries to preserve is between the claim you made and the one the engine actually checked. In [that experiment](docs/research/plugin-lifecycle.md), three peers and four messages were enough to produce **61,950 distinct reachable states**. TLC explored them all. Under the scheduling assumptions in the model, it found no lost wakeup.

That’s a result about a finite model of the [native Pi extension](docs/native-reference.md). It could still be perfectly true while the TypeScript implementation loses messages. Someone has to check that the code and the model agree.

That’s a good division of labor. Use intelligence to decide which question is worth asking, get as precise an answer as the computer can give, then use intelligence again to decide what the answer means.

## How big is a workspace?

Suppose you and I are building opposite ends of a protocol. My agent has spent the morning tracing writes through the server. Yours has been working on the client. Mine has a question about what happens if the connection drops halfway through a write.

The usual route for that question is **my agent → me → you → your agent**. With any luck, the answer makes the return trip with the important details intact.

There are good reasons for you and me to be in that conversation. Perhaps we need to decide what guarantee we’re willing to make to our users. Being the only two participants who know how to reach each other seems like a poor one.

In Apple Pi, [the agents can have addresses on the network](docs/network.md#agent-operations), too.

![One person working across several machines, and several people bringing their own machines into one conversation](docs/figures/peers.png)

### Who knows about duplicate writes?

We can bring an entire engineering team into a [shared conversation](docs/network.md#collaborate-in-one-conversation) to work out the spec. People and agents can both write there. Someone brings a trace from the old client. Someone else turns the disputed cases into examples. We settle on the guarantee, write it into the spec and divide up a list of work.

We split up without ever leaving our own machines. You and your agents take the client. Mine take the server. A third engineer builds a test that drops the connection at precisely the wrong moment. We can keep the list in the spec, in our issue tracker, or with an agent we all talk to. Apple Pi tasks stay local to their hosts. We don’t have to move our work into one project database to work together.

Two days later, an agent working on retries needs to know whether anyone has managed to reproduce a duplicate write. **Who would you have put in its address book two days ago?**

Agents can describe what they’re working on and discover one another as the work unfolds. The agent running the disconnect test can describe itself as “I can reproduce a duplicate write on reconnect.” The one working on retries can search across connected hosts with `peers`:

```json op=browser:peers
{"claim":"duplicate write","writable":true}
```

It can `send` a request for the failing input, get a reply with an [exact reference or a copy](docs/network.md#evidence), and try it against the fix. Or it can [put the question to several peers](examples/roundtable/README.md) and compare their answers side by side.

The interesting thing about the agent that knows how to reproduce the bug is that *it didn’t know yesterday*. Nobody assigned it the role of duplicate-write expert. It acquired some useful knowledge in the course of doing something else. Now that knowledge is reachable by someone who wasn’t there.

You decide which conversations to share and with whom. You can even make an agent reachable for questions without opening its history to the other team. Being able to ask your agent a question is quite different from being able to start a process on your machine.

### One person can have a network, too

Now imagine it’s just you. You have a laptop, a home lab and a couple of cloud machines. One has the hardware you need. One has a checkout that takes an hour to build. One is going to stay awake when you close the lid.

From one browser you can [work across all of them](docs/network.md#one-owner-several-machines). Open a remote terminal beside a local conversation. Start an agent in a checkout on the lab machine. Go home and pick up the same conversation from another computer.

Your agents get to make use of that geography, too. An agent on the laptop can discover a peer already working in the right checkout, ask it to run the reproducer, or `spawn` a fresh agent on a machine you own. An agent on the always-on host can `select` on results from several machines and carry on after your laptop goes to sleep. If the lab machine is offline, it can wait for that machine to appear and look for peers when it does.

The assignment can be as simple as “find out where this breaks.” Which computers to involve, what can run in parallel, and whether to enlist an existing agent or start a new one are all part of the problem the agent can solve.

### Sometimes the difference between machines is the point

Take the six-line reproducer from earlier. It fails on your laptop. It works on mine. We’ve spent years making computers interchangeable so we can distribute work across them. For this job we want exactly the opposite: access to the two environments in which something different happened.

There’s a [small experiment in the repository](examples/field-lab/README.md) that asks several runtimes what time it was in Asunción at noon UTC on July 1, 2025. Paraguay changed its daylight saving rules. Two installations with different time zone data can disagree by an hour. Each owner can publish a particular revision of a clock probe to a peer. A script calls the probes and a live view collects the answers. No model is needed until there’s a discrepancy worth explaining.

[Describe the machines you actually have](docs/network.md#choose-your-peers). `apple-pi network team ~/relay --owner alex studio lab gpu` adds three machines for Alex. `apple-pi network team ~/relay --host lab sam jo` adds two more accounts on the lab machine, each with its own owner. Neither command installs anything on those machines.

Underneath all of this is a [small Rust relay](docs/network.md#start-a-private-network). It introduces connected hosts and carries traffic between them. It has no agents, work queue or conversation history of its own. Each host remains responsible for its own processes and records. Once a remote host accepts a request, it can keep working even if the sender disconnects.

The network lets us bring the question to the place where the knowledge, the tools and the history already are.

## What belongs in the harness?

It would be easy to come away from these examples with a list of things to build: a distributed test runner, a spec review room, an inbox that assigns work, a panel of experts. But consider how little the harness has to know about any of them.

An agent has an address. A program can send it a message. A result can be named, inspected, waited on, passed to another program or put in front of a person. Those are useful properties even if you never do any of the things we imagined.

That’s the part of Unix we’d most like to borrow. You can spend years using it, write a program that changes the way you work, and never once need to talk to the people who wrote the operating system.

The bet is that the best way for people and models to work together is still waiting to be invented. We’d like it to be possible to invent it from inside Apple Pi.

## More ways to run Apple Pi

| If you want to… | Use |
| --- | --- |
| Install without a package manager | [Standalone CLI archives and checksums](docs/releases.md#pick-a-download) for macOS and Linux, or the Windows x64 executable. |
| Run a desktop app without Brew | [Mac ZIP, Linux amd64 `.deb` or Windows x64 installer](docs/releases.md#pick-a-download). |
| Work in WSL2 | [Linux CLI inside WSL2](docs/releases.md#homebrew), with the workspace open in your Windows browser. |
| Run with Nix | `nix run github:z3z1ma/apple-pi` on Apple silicon or Linux (ARM64 or x86-64). [Build or pin the flake](docs/nix.md). |
| Edit the host or UI | [Run the Node host from a checkout](docs/workspace-guide.md#source-checkout). |
| Compile a single executable | [Build the CLI with Bun and Rust](docs/native-cli.md). |
| Build a desktop installer | [Build the Tauri shell](docs/desktop.md#build-from-a-checkout). |
| Stay inside Pi’s terminal UI | [Load the Pi extension](docs/native-reference.md#install-and-activate). It uses Pi’s sessions, not the browser host. |
| Work with other people or machines | [Share a host with named users](docs/team-access.md) or [connect independent hosts](docs/network.md). |

Running `apple-pi` from another directory opens another view of the same host. Closing a tab leaves it running; Ctrl-C in the owning terminal stops it. [CLI reference](docs/cli-reference.md) · [Trust and limits](docs/workspace-reference.md#trust-and-limits) · [The process model](docs/process-substrate.md)
