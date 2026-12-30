# Apple Pi

Apple Pi is a coding harness built on [Pi](https://github.com/earendil-works/pi). You work alongside language models in a local browser workspace.

Suppose an agent has spent an hour getting a failure down to a six-line program. In the process it has convinced itself of the wrong explanation.

You want a second opinion. **How much of that hour should the second agent inherit?**

In Apple Pi you can point to the moment the reproducer first worked and start another agent there. It gets the investigation up to that point, before the theory took hold. The first agent can keep going.

The first agent can do this, too. It can even write the program that decides when to ask for another opinion.

[Get started](#get-started) · [The experiment](#freehand-meets-unix) · [App library](apps/) · [Field guide](GUIDE.md)

![Agents at work on Apple Pi in Nucleus](media/nucleus.gif)

*Apple Pi building Apple Pi. Watch for Playhead on the outer orbit. That’s the agent Greta started to check the [fork instructions](#try-it-in-your-project) on this page. Recorded from the running development host, filtered to this team.*

## Get started

Install the CLI with **Homebrew** on macOS or Linux, including Linux inside WSL2:

```sh
brew install z3z1ma/tap/apple-pi
```

Or install from `main` with **npm** and Node.js 26+:

```sh
pkg=https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
npm install -g --allow-scripts="$pkg" --allow-scripts=esbuild \
  --allow-scripts=node-pty --allow-scripts=protobufjs "$pkg"
```

This page follows `main`. Homebrew follows [releases](https://github.com/z3z1ma/apple-pi/releases), which can lag behind. [More ways to install: desktop, Bun, Nix and source →](GUIDE.md#install)

**Upgrading?** [Stop the host and back up your workspace first.](GUIDE.md#updates-and-backups) The next startup [migrates older apps and their history](GUIDE.md#migrating-apps-and-scripts).

**Before you start:** agents run with your OS permissions, including file and network access. Choose a project you trust and can share with your model provider. The default workspace (`~/.apple-pi`) spans projects. [Supervisor](GUIDE.md#supervisor) can start billable work in the background; owners can turn off automatic reviews in **Supervisor → Settings**.

Open the desktop app or run `apple-pi` in your project. If you don’t already have a working default, **Settings → Models & providers** opens automatically. Sign in or save an API key, choose a model and effort, then **Save defaults**. You can start work immediately. [How Apple Pi chooses a model →](GUIDE.md#start-a-host)

Keep the sign-in link private. In the browser, choose **Start an agent** or **New agent**, check the directory and model, and [try a fork](#try-it-in-your-project). Closing the tab leaves the host running. **Ctrl-C in the terminal that started it** stops the host and its work.

## Freehand meets Unix

**What does the minimum low-level operating system for reasoning look like?**

The experiment is to see how much of the harness can be left unwritten. If a model discovers a better way to work, can it put that idea into practice without waiting for us to ship a new version?

[Freehand](https://arxiv.org/abs/2612.02442) asks how far you can get by taking things away. Give the model Bash, make its working context a file it can edit, show it what it’s spending, and put it in a loop. How to explore a codebase, when to make a plan, what to remember, even how to deal with a filling context window: these are problems a model can reason about.

Behind this is [Rich Sutton’s Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html): general methods that can take advantage of more computation tend to win out over the knowledge we painstakingly build in. We can spend a great deal of ingenuity encoding what we know about solving a problem today, only to find that a more capable model has to work around our solution tomorrow.

So why give it anything more than Bash?

Consider what [Unix](https://www.bell-labs.com/usr/dmr/www/hist.html) got out of a pipe. You could already write a program that did everything on both sides of the pipe. What changed was that two programs, written years apart by people who had never met, could become parts of a third program neither author had imagined.

**Bash makes almost anything possible. A good primitive changes what’s easy to invent.**

An agent with a shell could build a mailbox, invent an addressing scheme, or write a scheduler. But the value of a mailbox depends a great deal on whether anyone else knows how to reach it. These are good candidates for a shared vocabulary. A particular theory of how to run a software team is a much worse one.

That’s the design test for Apple Pi: **does a new primitive let the participants express many things we didn’t anticipate, or does it make them better at following a procedure we already had in mind?**

[![The paper Beyond Freehand open in Ideas, beside its author and the team building this workspace](media/freehand.webp)](media/freehand.webp)

*Greta on the right, [the argument we worked out together](#what-should-outlive-the-investigation) on the left. One of the things we use Apple Pi for is trying to work out how much of Apple Pi we really need.*

## A model can write its next prompt

Here’s a peculiar thing you can do in Apple Pi. Ask an agent to look at an image it just produced. It can write a little program that inserts the image into `context.json`. On the next inference, a vision-capable model can see it.

The same mechanism lets it remove the image.

That second operation gets more interesting the longer you work. Imagine iterating on a UI for an afternoon. At the end you have forty screenshots. Perhaps the only two worth keeping in front of you are the first one, which shows what you were trying to fix, and the most recent one. Perhaps screenshot seventeen captured a glitch you haven’t been able to reproduce since. How would a general-purpose compaction algorithm know?

Apple Pi keeps two accounts of a conversation. The **record** tells you what happened. The **working context** is what an agent wants to carry into its next inference. The host never automatically shortens it. An agent can edit the file directly, write a program to transform it, or leave a checkpoint with a summary and outstanding commitments.

You can go back to an inference, inspect **What the model saw**, and compare it with the next one. If an agent forgot a constraint, you can find out whether it was still in the request. If it claims a shorter context saved money, you can look at the cache reads, writes and cost on either side of the edit. Sometimes throwing information away is surprisingly expensive: a shorter prompt can lose a long cached prefix.

Even the choice of model lives in a file. Change `model.json` and a different model can take the next turn in the same history. If the model can change, and the contents of its memory can change, what exactly persists?

In Apple Pi, it’s the identity of the process. You can still address it by name. Its mailbox, working directory, history and obligations to other participants are still there. And now there’s an interesting choice to make when you want a second process.

## What would you fork?

Back to the six-line reproducer. You might want the second agent to know *less* than it would at the moment the test first failed. Perhaps the entire investigation was biased by the way you reported the bug.

With `spawn`, you can give a fresh agent just the six lines. With `fork`, you can choose an earlier point in the investigation. Or you can fork at the end and ask the new agent to attack the argument with the benefit of everything learned since.

What to tell a second investigator is part of the investigation.

There’s even a way to bookmark surprise. Before running a command, an agent can tell `bash` whether it expects success or failure. If the prediction is wrong, the host marks the result as a fork point. A test that unexpectedly *passes* can be a much better place to start an investigation than the hundredth test that failed.

You can do this in passing, too. Select a sentence in an agent’s reply and open a Side-Thread. Ask the awkward question there while the original agent keeps working. If you learn something useful, send the answer back by reference. Otherwise the detour never takes up space in the original conversation.

A fork branches the reasoning. The computer doesn’t rewind. Both agents see the live files, including changes made since that moment. If you also want a branch in the code, there’s a perfectly good tool for that: Git.

### Try it in your project

In a project with tests, ask an agent:

> Find a test that would still pass if the code it tests were subtly wrong. Show me just the test and the implementation, with file and line numbers. Don’t tell me what you suspect yet. Don’t edit anything.

Once you have the code, ask it to explain the flaw it imagined. Then open **Time** in the chat header. Under **Playhead**, step back with **← Previous** to the *earlier* reply with the code. Choose **Fork from #…**, name the new agent and give it this first message:

> What guarantee would a careful reader infer from the name of this test? Try to violate it without failing the test. Don’t edit anything.

Choose **Create beside**. Once both have answered, select each agent’s **Latest reply** in Time and open **Context · inference** to inspect the request behind it. The first agent’s follow-up is missing from the fork. What about clues in the commands it ran *before* the fork?

If you really want a blind reading, now you know what to change.

## Who writes the program that coordinates the agents?

Often nobody needs to. One agent can finish the job. Two can exchange a few messages and go their separate ways.

A process can outlive a particular run, just as a command it started can outlive the turn that launched it. An agent can `send` a finding without waking its recipient. With `select` it can ask the host to wake it when two peers have finished, a build fails, or a person answers a question. The host can sit on that condition for days without spending a token. The wait itself survives a host restart, even though a shell command won’t.

Being able to start ten agents is handy. Having to relay messages between ten agents is a job.

[![Time shows a question going from Glass to NativeDiff, and the answer coming back](media/time.png)](media/time.png)

*Glass was taking screenshots for this page. NativeDiff was building the app Glass wanted to photograph. The first curve is the question, the second is the reply. Notice the empty lane marked **you**.*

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

An agent can run that query through `introspect`. So can a script or a live view. You get the individual conditions in active waits, from a particular message to the release of a lock. Nobody has to wake up to explain themselves. If you need to distinguish “either” from “both,” the whole expression tree is there too.

An agent can discover that two peers are waiting on the same resource, follow a request back to its sender, or look at its own recent runs and notice that it’s spent the morning acknowledging messages.

Save the query as `waits.sql`. In an agent’s shell:

```bash
jq -Rs '{query: .}' waits.sql | apple-pi introspect | jq -r '.rows[] | @tsv'
```

Now you can `sort` it, `diff` two snapshots, or keep just the lines that matter to your build. The script runs as the agent. It doesn’t need a new account or a model turn to interpret the result.

The same goes for `spawn`, `fork`, `send` and `select`. An agent can lift a call it just made into a program, right down to the names and arguments. The difference is who stays around to hear the answer. A script waits on its connection. An agent can end its run and leave the wait with the host.

Now a model can write its own coordinator. It might be three lines of shell. It might spend most of its life deciding that **no model needs to be called at all**.

### When should we ask again?

Suppose an agent has recommended shipping a build. It cites the exact revisions of the inputs it used. Here’s a question you might ask next week during a postmortem: *Have any of those inputs changed since?*

```sql
SELECT input, current
FROM work_citations JOIN state_revisions ON input = ref
WHERE source = ? AND advanced
```

Bind the recommendation’s reference. You’ll see which of its cited state revisions have since been superseded or deleted. Now give that very same query to `select` **the moment the recommendation is written**. The first row is a reason to wake up and reconsider.

There’s still a race. What if the build changed while the agent was writing its recommendation? You can ask the host to check the revision in the same transaction that publishes the result.

<details>
<summary>Try the race in an agent shell. Change the build between reading it and publishing the result.</summary>

This writes two revisions under a unique key in shared workspace history.

```bash
apple-pi run <<'TS'
const scope = "workspace"
const key = `example/${crypto.randomUUID()}`
const { current: build } = await pi.state({ scope, key, value: "A" })
if (!build) throw new Error("Missing build")
await pi.state({ scope, key, value: "B" })
const result = await pi.state({
  scope, key: `${key}/passed`, value: true,
  expected: [build.ref], refs: [build.ref]
})
console.log(result.applied, result.conflicts)
console.log((await pi.state({ ref: build.ref })).current.value)
TS
```

The first line prints `false` and the conflicting reference. No passing result was published. The second still prints `A`. `expected` checks that the build hasn’t changed at the instant of the write. `refs` would have recorded which build passed. Those are independent choices: it can be useful to keep a test result even if another build is ready.

</details>

A citation says what I relied on. A wait says when I’d like to hear about a change. A guard says when to refuse my write. We might want to preserve the old benchmark forever, wake its author only when a particular dependency changes, and refuse to sign off on *any* build we haven’t tested.

The host doesn’t infer those policies from our conversation. It checks the revisions we name. It can’t undo a deployment we already made in a shell.

[Calling the host from scripts](GUIDE.md#cli) · [Queries](GUIDE.md#sql) · [State, citations and guards](GUIDE.md#state)

## The human gets a computer, too

There’s a curious asymmetry in giving a model a shell, a filesystem and the ability to write arbitrary software, then asking it to squeeze everything it learns back through a chat bubble.

If you’re working on a font, ask for a type specimen. If you’re tuning a layout algorithm, ask for a slider and a gallery of the cases where it breaks. An agent can write an interface as a file and open it beside the conversation. It can be useful for ten minutes. That’s a perfectly good lifetime for a piece of software.

While we were working on this interface, we asked for a handful of widgets in chat. Here’s part of the reply: a comparison of how many elements the browser had to keep in the document, followed by a chart of the actual build times for this project.

[![An inline reply comparing transcript rendering and showing the duration of six build checks](media/chat.png)](media/chat.png)

[![A reply containing a performance gauge, line chart and flow diagram beside Nucleus](media/split.png)](media/split.png)

*Farther down the same reply, two examples built with sample data. We opened Nucleus in a split to see the agents working on the interface. We’ve hidden prompt previews for privacy.*

### What do you mean by “this”?

The little planet at the center of Nucleus needs to look like the same planet in daylight and at night. On the left is the change in **Git**. On the right we’ve selected the four lines that set the colors in **Codebase**.

<p>
  <a href="media/git.png"><img src="media/git.png" width="49%" alt="Git comparing the two versions of the gradient in lunar-core.ts"></a>
  <a href="media/codebase.png"><img src="media/codebase.png" width="49%" alt="Codebase with the same four lines selected and Ask separately highlighted"></a>
</p>

“Can you show me what this looks like at dusk?”

Choose **Discuss in π** to ask the agent you’re working with, or **Ask separately…** to start a new conversation. You can point at a region of an image, a line in command output or a hunk of a captured Git diff, too. When you say “this,” the other participant gets a reference to the thing you meant, even if the working tree has moved on.

Or sketch the missing piece together in [Canvas](GUIDE.md#canvas). Circle the disputed part of the design, attach it to a message, and keep drawing. The attachment points back to the board as it was when you asked the question.

### Who has the keyboard?

Open [**Browser**](GUIDE.md#browser-and-terminal) to watch an agent’s tab, take control, or give an agent control of yours. Browser tabs can share sign-ins.

In **Terminal**, you can take over a running program, finish an interactive step, then hand the same session back. Here’s what you see just before you take control.

<p>
  <a href="media/browser.png"><img src="media/browser.png" width="53.3%" alt="Browser showing Hacker News in an agent-controlled tab with Take control available"></a>
  <a href="media/terminal.png"><img src="media/terminal.png" width="44.7%" alt="Terminal showing CPU and memory in btop while Fabia has the keyboard"></a>
</p>

*For these screenshots we used the local checkout, a fresh signed-out Chrome tab and a live terminal running `btop`. Open any image for a closer look.*

## What would a debugger for a team look like?

Look again at the exchange between Glass and NativeDiff. Who introduced them? If we drew a tree of who started whom, how much of the story would we miss?

We asked an agent to build an **app** to find out. Weft made *Crossings* inside the task for this README. It reads the host’s live record of messages, shows which agents talked to one another outside that tree and lets us open the exchanges themselves.

[![Crossings tracing the introduction from Lens through Loom to NativeDiff and Glass, with a button to ask both agents](media/crossings.png)](media/crossings.png)

Follow the arrows. Lens asked Glass to get the shot. Glass went to Loom, who was running the library project. Loom introduced Glass to NativeDiff. From there the two of them arranged the review.

Weft found another exchange. One agent, Nomen, was renaming a directory to `src/apps/`. Another, Loom, was putting the library in `apps/`. The host looked in the wrong one at startup. The two agents sent each other diagnoses eight seconds apart. Nomen sent back [the fix](src/layout.ts) twenty-four seconds later. Neither needed Greta to carry the message.

A web page can draw the lines. What makes this an Apple Pi app is that it can ask the host who’s talking, take you to the exchange, and help you join it. **The agents in the picture are available to the program drawing it.**

And here’s the photograph Glass was after. On a separate host we saved measurements from two real builds of Apple Pi as revisions of a workspace value. We opened them in [Data diff](apps/data-diff/) to see how many bytes each module contributed to the startup bundle.

[![Data diff showing the app catalog growing from 864 to 2,703 bytes, with Draft question ready](media/data-diff.png)](media/data-diff.png)

Between those two builds the library UI shrank. The catalog more than tripled in size. Click **Draft question** on that row and the composer gets both exact revisions and the paths to the two values. You can ask, “What moved from one file to the other? How much of this has to load before I open the library?” Even if a third build finishes while you’re typing, the question is still about the two you saw.

**Apple Pi is a programmable environment, not a fixed collection of screens.** The built-in interfaces and an app you ask for this afternoon share the same workspace APIs. An app can last for one conversation, stay with a project or become part of how you work every day.

An agent can describe a view in JSON using Apple Pi’s own components, write HTML and JavaScript, or mix the two. `applePi.render` puts native widgets inside a custom interface. `applePi.tools.spawn` starts an agent. `applePi.api` uses the same workspace reads as the native interface. `applePi.controls` calls host controls and `applePi.fetch` handles raw HTTP. `applePi.sql` queries the workspace. `applePi.run` calls an ordinary program with the full `apple-pi` CLI on its path. Put the file in `apps/` in a task, an agent’s directory or the shared home.

[Build a small app](GUIDE.md#build-a-small-app) · [Design system](DESIGN.md) · [Trust, drafts and history](GUIDE.md#trust-drafts-and-history)

### What does the app do when nobody has it open?

[![A customized Apple Pi workspace: Reviews and Build watch among the built-ins, review queues in the sidebar and a pull request open beside them](media/installed-apps.png)](media/installed-apps.png)

*An example workspace with sample data. Look at the first column. We put two apps between Agents and Tasks and hid six built-ins. Reviews has two requests for us. Build watch, a small app we made for this example, has four results.*

[GitHub Reviews](apps/github-reviews/) is [one HTML file](apps/github-reviews/Reviews.html). The page presents the pull requests. The sidebar lets you switch queues and repositories. With **Keep in sync**, a **worker** checks GitHub on the host, saves the queue and changes the number on the icon. It checks hourly on weekdays and skips weekends by default. Want two checks on Saturdays and Sundays? Open the gear, choose **Weekends → Twice daily** and set the times. You can quit the browser. Come back on another device and the queue is there.

Click **Reviews** to go straight to that desk. Follow a thread to the line it’s about. **View diff** opens the native Git file browser across the whole window, using just the changes supplied by the app. **Review & comment** lets the agent post findings on GitHub directly. You can also pick which comments to post or request a read-only review.

For continuous work, you can also give a **service** to an agent.

In [Activity Factory](apps/activity-factory/), a collector can wake Triage when something comes in. Triage might dismiss a routine notification but pass two apparently unrelated requests to Coordinator. Coordinator can put a question in front of you. You can inspect both agents’ work, answer in Apple Pi or stop the team.

Where’s the code that knows how to set up a team like that? In [the app’s own `setup.mjs`](apps/activity-factory/setup.mjs). Neither “triage” nor “pull request” means anything to the scheduler.

Open **Apps → App library** to [browse the collection](apps/). Investigate a rollout in [**Kubernetes Explorer**](apps/kubernetes-explorer/), inspect a query plan in [**Database Studio**](apps/database-studio/), compare CPU profiles in [**JS Profiler**](apps/js-profiler/), or trace a failed build in [**GitHub Workbench**](apps/github-workbench/). Pick a source in **App settings** or open your own files. Select the evidence you want to bring to an agent. To get back to it, search for the issue, dashboard or function in the command palette. [**API Explorer**](apps/api-explorer/) lets you run a workspace read and copy the working JavaScript. [**Second opinion**](apps/second-opinion/) gives two readers the same brief and brings their findings back together. The readers come and go. The brief, the passages they cited and your notes are still there when you reopen the app. You can read the files, change them or ask an agent to build something else entirely.

Try **Add to navigation** on an app, or drag it onto the far-left bar. **More** lets you edit a shortcut, find hidden destinations or restore the defaults. [Workers](GUIDE.md#work-while-the-page-is-closed) require separate approval for each revision. Inspect or disable them from **More → App settings → Background worker** without opening a page. Review what you enable: commands have the app owner’s permissions and agents can incur costs while you’re away.

## What if the most useful answer is the dissent?

Sometimes you want to leave for the afternoon and come back to the three questions that actually needed you.

Imagine deciding whether to change a file format. Three agents recommend the change. A fourth has spent the morning reading an importer nobody else knew existed.

A summary that says “most reviewers agree” has managed to discard the most valuable piece of information in the room.

An agent can send a one-way notice or open a decision. Only the question goes into **Needs you**. You can answer right away or invite the fourth agent to attach the failing fixture. The importer’s maintainer can weigh in too. If the question changes from “Should we switch?” to “How long should we support both formats?”, you can still see which question each person or agent was answering.

Sometimes the best way to choose is to try it. An agent can build a simulator, and another can offer a different model alongside it. Either can suggest values for your answer. You compare those values in Apple Pi, edit them if you like, and decide whether to submit.

A hundred contributions can change your mind. None of them can submit your answer.

### Some questions deserve fewer opinions

Take a question from the design of Apple Pi itself. A message arrives just as its recipient finishes a run. Is there an ordering of those two events that leaves the message sitting in an inbox forever?

You could have five agents read the scheduler. You could also have one of them write down a model of the scheduler and ask a computer to explore every interleaving in a small, finite instance.

[Try it with Everystate](GUIDE.md#everystate), the model checker on the agent’s Bash path. It takes just two steps to strand a message in the first model. We can fix the model and exhaust all its reachable states. The TypeScript implementation might still lose messages. Someone has to check that the code and the model agree.

That’s a good division of labor. Use intelligence to decide which question is worth asking, get as precise an answer as the computer can give, then use intelligence again to decide what the answer means.

## What should outlive the investigation?

If agents can invent all this for themselves, why does Apple Pi have a task board? For that matter, why does a coding harness have a place to publish papers?

Here’s a problem we studied in *Beyond Freehand*, the paper near the top of this page. A reporting service copies transfers from a ledger. The source never permits an overdraft. The report briefly shows a negative balance. By the time anyone looks into it, the books balance. Did the system recover correctly?

Start three accounts at 100, 0 and 0. Transfer 80 from A to B, then 60 from B to C. Suppose the workers updating the report finish in the opposite order.

| What a reader sees | A | B | C | Total |
| --- | ---: | ---: | ---: | ---: |
| Before either transfer | 100 | 0 | 0 | 100 |
| After the second worker finishes first | 100 | −60 | 60 | 100 |
| After both finish | 20 | 20 | 60 | 100 |

Now crash the service in the middle row. If we resume after the furthest transfer any worker finished, we’ll skip the first transfer forever. Instead, resume at the first gap and ignore duplicates.

We tried both recovery policies with two more transfers: 15 from A to C, then 25 from C to B. We took all 24 orders the workers could finish in and interrupted each at five boundaries, including the beginning and end. We reopened the reporting database and replayed from the saved position.

| Failures in 120 cases | Before the fix | After |
| --- | ---: | ---: |
| Wrong balances after recovery | 56 | **0** |
| Report at interruption matched no snapshot of the source | 56 | **56** |

The first row is a fine reason to close the recovery task. The second is a fine reason to keep thinking.

### Tasks push the mechanical frontier

How far can we get in carrying out an intention? A [task](GUIDE.md#tasks) gives work a home independent of whoever is doing it. Put the replay program, the captured change stream and the two implementations beside `task.md`. Someone else can take over, run the same cases and challenge the result. You can see what the investigation cost, limit concurrent work across its subtasks and close it with the exact claim the evidence supports.

### Ideas push the intellectual frontier

What if the report already carries a warning that the data may be stale?

A stale balance tells you how much money you had a little while ago. **When did you have −60?**

That question changes the specification. We need to say which states readers may see, independently of how far back to resume after a crash. One possible guarantee: publish only balances corresponding to a complete prefix of the ledger. The report can be late. It can’t be fictional.

[![Conversation about 120 recovery cases alongside a paper replaying one of them with a slider](media/balance.png)](media/balance.png)

*One transfer has completed. The blue bars show what the workers have written. The pink bars show what we can publish under the new rule. The slider in the paper lets us step through the other three completions.*

In [Ideas](GUIDE.md#ideas), you can write up the argument, put an interactive plot in the middle, attach a note to the sentence you doubt, and invite an agent to pursue the open question. Someone who disagrees can branch a paper from the exact edition they read. You can follow the disagreement without losing either argument.

A specification might come from several such ideas, a contract somebody handed you, or an experiment that went wrong. It might give rise to a hundred tasks. In this case we needed to do the work before we could see what we should have asked for.

### Direction carries judgment into the next piece of work

Two months later, a new agent is asked to make the report faster. It proposes showing each worker’s result as soon as it arrives. Do you have to tell the whole story again?

In [Direction](GUIDE.md#direction) you can settle a tradeoff for the settlement project: **when freshness conflicts with showing a balance that really existed, show the older balance.** Give the agent the counterexample too. You can set a goal for how long people should wait, with a guardrail against inventing balances. A throughput monitor elsewhere in the same workspace needn’t inherit either choice.

A person or an agent can propose a principle or goal. Once an owner adopts it, the host puts it in front of agents working there, even if they start with an empty conversation. An agent can publish the cheapest check that would change its recommendation, run it, then record the result against the exact commitments it tested. You can change a principle next month and still open the one it relied on.

The agreement can travel with the code. Read [this project’s principles](PRINCIPLES.md), propose an edit in a pull request, or [work with the same Markdown in Direction](GUIDE.md#share-direction-through-git). A new checkout supplies its guidance without importing a teammate’s private conversations or pretending they approved anything on your host.

That leaves the new agent an interesting assignment: can we make the report faster **without** breaking the guarantee? Or has something changed that makes this the wrong guarantee for this reader?

### Couldn’t these just be apps?

Suppose you hate task boards and never read papers. You’d like an agent to build you an interactive version of that table instead. Click the zero to see exactly what passed. Click the 56 to step through the shortest history that produced an impossible balance. Stop on a row and ask an agent to find a weaker guarantee that would still let you publish it.

We’d like you to be able to throw that interface away tomorrow. Whoever takes over the investigation should still be able to find the work behind the zero. Whoever disputes your guarantee should still be able to quote the version they disagree with, even if you’ve since changed your mind. That’s a reason to agree on how to name a task and an edition of an idea, even among people who can’t agree on how to display either one.

And there’s a reason to give them separate names. We can close the recovery task for good. We might spend the next year arguing about what a reader is entitled to see, citing that very result on both sides.

## What would you whisper to the machine?

An agent is halfway through an explanation when you realize you’d rather work it out yourself. There’s a spell for that. Type `/let-me-guess` in the composer:

> Give me a small, surprising case that turns on the idea I’m trying to understand. Let me commit to a prediction before you reveal what actually happens. Use the difference between the two to help me repair my mental model.

A spell is a little piece of language worth keeping. Sometimes it asks for a great deal of work. Sometimes, as here, it asks the machine to leave the most interesting part to you.

Open the **Spellbook** and browse spells by the situation you’re in. Selecting a spell puts the words in your draft. Change them, combine them, add the thing you’re working on. Only the message you send goes to the agent. The book can grow indefinitely without taking up another word of the model’s working context.

## How big is a workspace?

Suppose you and I are building opposite ends of a protocol. My agent has spent the morning tracing writes through the server. Yours has been working on the client. Mine has a question about what happens if the connection drops halfway through a write.

The usual route for that question is **my agent → me → you → your agent**. With any luck, the answer makes the return trip with the important details intact.

There are good reasons for you and me to be in that conversation. Perhaps we need to decide what guarantee we’re willing to make to our users. Being the only two participants who know how to reach each other seems like a poor one.

In Apple Pi, the agents can have addresses on the [network](GUIDE.md#network), too.

### Who knows about duplicate writes?

We can bring an entire engineering team into a shared conversation to work out the spec. People and agents can both write there. Someone brings a trace from the old client. Someone else turns the disputed cases into examples. We settle on the guarantee, write it into the spec and divide up a list of work.

We split up without ever leaving our own machines. You and your agents take the client. Mine take the server. A third engineer builds a test that drops the connection at precisely the wrong moment. We can keep the list in the spec, in our issue tracker, or with an agent we all talk to. Apple Pi tasks stay local to their hosts. We don’t have to move our work into one project database to work together.

Two days later, an agent working on retries needs to know whether anyone has managed to reproduce a duplicate write. **Who would you have put in its address book two days ago?**

Agents can describe what they’re working on and discover one another as the work unfolds. The agent running the disconnect test can describe itself as “I can reproduce a duplicate write on reconnect.” The one working on retries can search across connected hosts with `peers`:

```json
{"claim":"duplicate write","writable":true}
```

It can `send` a request for the failing input, get a reply with an exact reference or a copy, and try it against the fix. To compare answers, send one request per peer and match each reply to its request ID. A delivery receipt isn’t an answer.

The interesting thing about the agent that knows how to reproduce the bug is that *it didn’t know yesterday*. Nobody assigned it the role of duplicate-write expert. It acquired some useful knowledge in the course of doing something else. Now that knowledge is reachable by someone who wasn’t there.

You decide which conversations to share and with whom. You can even make an agent reachable for questions without opening its history to the other team. Being able to ask your agent a question is quite different from being able to start a process on your machine.

### One person can have a network, too

Now imagine it’s just you. You have a laptop, a home lab and a couple of cloud machines. One has the hardware you need. One has a checkout that takes an hour to build. One is going to stay awake when you close the lid.

From one browser you can work across all of them. Open a remote terminal beside a local conversation. Start an agent in a checkout on the lab machine. Go home and pick up the same conversation from another computer.

Your agents get to make use of that geography, too. An agent on the laptop can discover a peer already working in the right checkout, ask it to run the reproducer, or `spawn` a fresh agent on a machine you own. An agent on the always-on host can `select` on results from several machines and carry on after your laptop goes to sleep. If the lab machine is offline, it can wait for that machine to appear and look for peers when it does.

The assignment can be as simple as “find out where this breaks.” Which computers to involve, what can run in parallel, and whether to enlist an existing agent or start a new one are all part of the problem the agent can solve.

### Sometimes the difference between machines is the point

Take the six-line reproducer we started with. It fails on your laptop. It works on mine. We’ve spent years making computers interchangeable so we can distribute work across them. For this job we want exactly the opposite: access to the two environments in which something different happened.

Underneath all of this is a small Rust relay. It introduces connected hosts and carries traffic between them. It has no agents, work queue or conversation history of its own. Each host remains responsible for its own processes and records. Once a remote host accepts a request, it can keep working even if the sender disconnects.

The network lets us bring the question to the place where the knowledge, the tools and the history already are.

## What belongs in the harness?

It would be easy to come away from these examples with a list of things to build: a distributed test runner, a spec review room, an inbox that assigns work, a panel of experts. But consider how little the harness has to know about any of them.

An agent has an address. A program can send it a message. A result can be named, inspected, waited on, passed to another program or put in front of a person. Those are useful properties even if you never do any of the things we imagined.

That’s the part of Unix we’d most like to borrow. You can spend years using it, write a program that changes the way you work, and never once need to talk to the people who wrote the operating system.

We started with a second opinion. Maybe you’ll decide the best time to ask for one is whenever a test unexpectedly passes. Maybe you’ll write a program that finds those moments in your project’s history, forks an investigation at each one and shows you only the cases where the two explanations disagree.

Or maybe an agent will write it, use it once and throw it away before you get back from lunch.

The bet is that the best way for people and models to work together is still waiting to be invented. We’d like it to be possible to invent it from inside Apple Pi.

[Get started](#get-started) · [Field guide](GUIDE.md) · [App library](apps/) · [Examples](examples/)
