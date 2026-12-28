# Apple Pi

**What does the minimum low-level operating system for reasoning look like?**

Apple Pi is a coding harness built on [Pi](https://github.com/earendil-works/pi). It gives language models a computer, control over their own context, and a few ways to create and communicate with other reasoning processes. You work alongside them in a local browser workspace.

The experiment is to see how much of the harness can be left unwritten. If a model discovers a better way to work, can it put that idea into practice without waiting for us to ship a new version?

![Fabia and the agents building this interface, moving in Nucleus](media/nucleus.gif)

*Apple Pi building Apple Pi. Follow Fabia through three views of the same workspace: Orbit, Gravity and Constellation. We recorded this on the live development host.*

## Get started

Use a project you trust and can share with your model provider. **Agents run with your OS permissions.** They can read files, use the network and run commands. Supervisor can review work and start billable activity in the background, even with the browser closed. Keep sign-in links private.

In **Supervisor → Settings**, owners can turn off automatic reviews, adjust the active-work interval and worker output threshold, choose whether to review completed human requests, and select a model and effort. Turning automation off leaves current and manually requested reviews running.

After a long gap in host activity, periodic reviews wait for sustained activity before starting. Missed intervals don’t pile up. Existing review deadlines still count wall time. Review details show interruptions, provider rejections and context repairs. If Supervisor pauses after an unsuccessful repair, request a review to resume it.

From the root of this checkout, with Node.js 26+, npm, Bash and a browser:

```sh
npm ci
```

**Already using Pi?** With a default provider and model in `~/.pi/agent/settings.json` and valid credentials, run `npm start`. Apple Pi uses Pi’s model catalog, `~/.pi/agent/auth.json` and provider environment variables.

**Starting without Pi?** You don’t need its CLI. You do need a model and credentials *before* starting a new host. For example, if you have an OpenAI API key with access to `gpt-5.4-mini`, run this in Bash. The prompt hides the key as you type.

```bash
(
  read -rs -p 'OpenAI API key: ' OPENAI_API_KEY; echo
  export OPENAI_API_KEY
  APPLE_PI_MODEL=openai/gpt-5.4-mini npm start
)
```

The example lasts one run. Repeat it on restart, or configure both a default model and its credentials in Pi. For another provider, change both the key variable and the `provider/id`. Once the host is running, you can add providers in **Settings → Model providers**. Saved credentials are shared with Pi. Saving a key doesn’t select a startup model.

The host opens a private, single-use sign-in link. If the browser doesn’t open, use the link in the terminal. Choose **Start an agent** in an empty Nucleus (or **New agent** in the rail), check the project and model, and write a first message. For example:

> Trace what happens between pressing Send and seeing the first word of a reply. Show me the path through the code. Don’t change any files.

Start in **Nucleus** to see which agents are working together. Open an agent’s conversation to follow its work, or **Time** to see where their work overlapped. In **Tasks**, open a card for its brief, activity, decisions and files.

[![Nucleus in light mode, with Fabia at the center of an orbit of collaborators](media/orbit.png)](media/orbit.png)

<details>
<summary>Other ways to install Apple Pi</summary>

Packaged releases and the default branch may differ from this checkout. Pick one installation method, then use `apple-pi` in place of `npm start` from a project you trust.

**Homebrew · Mac desktop app + CLI** (Apple silicon or Intel). Choose the cask if you want Apple Pi.app. It includes `apple-pi`, so skip the other installs.

```sh
brew install --cask z3z1ma/tap/apple-pi
```

**Homebrew · CLI + browser workspace** (macOS or Linux, ARM64 or x86-64). On WSL2, run this inside your Linux distribution.

```sh
brew install z3z1ma/tap/apple-pi
```

Both Homebrew packages follow [GitHub releases](https://github.com/z3z1ma/apple-pi/releases). On macOS, the CLI formula works without Developer ID signing. Gatekeeper may block the desktop cask if the app isn’t notarized.

**npm** · Install from `main` with Node.js 26+.

```sh
pkg=https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
npm install -g --allow-scripts="$pkg" --allow-scripts=esbuild \
  --allow-scripts=node-pty --allow-scripts=protobufjs "$pkg"
```

**Bun** · Same source, installed with Bun. The build and CLI use Node.js 26+ by default.

```sh
bun add -g --trust https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
```

You can also download [standalone executables and desktop packages](https://github.com/z3z1ma/apple-pi/releases), or use `nix run github:z3z1ma/apple-pi` on Apple silicon or Linux (ARM64 or x86-64).

</details>

Running `apple-pi` in another directory opens another view of the same host. The default profile, `~/.apple-pi`, is shared across projects. Closing the browser tab leaves the host running. Ctrl-C in the terminal that started it stops the host and its work.

### Updating the desktop app

The desktop app checks at launch and every four hours. When the arrow appears above Settings, hover to see the version and source. Finish active work before clicking **Update and restart** (**Open installer** on Windows). Restarting the desktop host can interrupt running commands and agents. The app requests the same workspace on relaunch.

- **Homebrew on macOS:** If the running copy belongs to the official cask in `/opt/homebrew` or `/usr/local`, Apple Pi checks the tap and runs `brew upgrade --cask z3z1ma/tap/apple-pi` on click. The separate CLI formula is not updated.
- **GitHub:** Other desktop installations check the latest stable release and verify the download against GitHub’s SHA-256 digest. On macOS, keep the app in a writable folder. Apple Pi checks the bundle signature and requires the same team for Developer ID builds. Windows uses the bundled release’s NSIS installer; Debian-based Linux asks for administrator approval through polkit to install the `.deb` with apt.

Checks contact GitHub without sending workspace data. If your version predates the updater, install a newer [desktop release](https://github.com/z3z1ma/apple-pi/releases) or upgrade the cask once to get it.

## Take the workspace with you

[Android](android/README.md) and [iPhone](ios/README.md) are native companions for a **running** Apple Pi host. The app handles pairing, saved computers and reconnection. The workspace itself comes from the host, so an update there updates the phone UI too. Agents, terminals and files stay on the computer. Keep it awake and connected.

**Android on a private network:** In the local desktop or browser window, go to **Settings → Devices**, select the computer’s VPN or LAN address, and choose **Enable & pair**. Scan the QR code in the Android app. No terminal, proxy, DNS or certificate setup is needed. The address stays enabled across restarts until you choose **Turn off**. [Choosing an address and troubleshooting](android/README.md#private-ip-without-certificate-setup).

**Headless host or v0.3.1 desktop without the new controls:** Start the host with its own reachable VPN or LAN address. Use v0.3.1 or later on both ends.

```sh
apple-pi --headless --bind 10.8.0.1:4740  # replace the IP with the host’s private IP
# In a second terminal on the same computer:
apple-pi pair
```

Choose **Enter code** on Android, enter `10.8.0.1:4740` (your address) and the device code, then compare and approve as below. Apple Pi creates a certificate and the app checks it against the private invitation. [How it works and how to change hosts](android/README.md#private-ip-without-certificate-setup).

**iPhone or existing HTTPS:** Use a dedicated private HTTPS address reachable from the phone. Tailscale Serve works automatically when a dedicated route is already active. Headscale, WireGuard, LAN and other private networks work too. [Configure a proxy or direct TLS](android/README.md#give-the-host-a-private-https-address) if needed. The VPN provides a route, not permission to use the workspace.

- **At the computer:** In a local owner view, open **Settings → Devices → Pair phone** if access is already configured. Scan the QR in the app or use **Can’t scan?** to copy the private pairing link. Check the address and compare the six digits. Choose **Codes match · Approve** only for your phone.
- **Over SSH (Linux or macOS):** Run `ssh -t user@host 'apple-pi pair'` as the running host’s OS user. On Android choose **Enter code** and type the host address and all groups of the device code. Request pairing, then type the phone’s six digits in the terminal **only if they match**. No camera or desktop needed. [Headless setup](android/README.md#pair-over-ssh)
- **On Android:** Use **Settings → Saved hosts** to switch computers or set a VPN shortcut. Enable **Settings → Background alerts** for generic *Needs you* notifications from reachable hosts, including on the lock screen if Android allows them. This optional service uses battery and data, not a cloud push provider. iPhone currently receives updates only while connected in the app.

**Pairing grants your owner access**, including the ability to run commands. Use a trusted, locked phone. In the local view, **Settings → Devices → Revoke… → Revoke access** disconnects a device and blocks future launches. It doesn’t erase downloaded data or undo work already started. Revoke before retiring a phone or reusing a hostname. The phone protects its credential with Android Keystore or iOS Keychain; the host keeps a verifier in the profile’s private `devices.json`.

## Freehand meets Unix

[Freehand](https://arxiv.org/abs/2612.02442) asks how far you can get by taking things away. Give the model Bash, make its working context a file it can edit, and put it in a loop. How to explore a codebase, when to make a plan, what to remember, even how to deal with a filling context window: these are problems a model can reason about.

Behind this is [Rich Sutton’s Bitter Lesson](http://www.incompleteideas.net/IncIdeas/BitterLesson.html): general methods that can take advantage of more computation tend to win out over the knowledge we painstakingly build in. We can spend a great deal of ingenuity encoding what we know about solving a problem today, only to find that a more capable model has to work around our solution tomorrow.

So why give it anything more than Bash?

Consider what [Unix](https://www.bell-labs.com/usr/dmr/www/hist.html) got out of a pipe. You could already write a program that did everything on both sides of the pipe. What changed was that two programs, written years apart by people who had never met, could become parts of a third program neither author had imagined.

**Bash makes almost anything possible. A good primitive changes what’s easy to invent.**

An agent with a shell could build a mailbox, invent an addressing scheme, or write a scheduler. But the value of a mailbox depends a great deal on whether anyone else knows how to reach it. These are good candidates for a shared vocabulary. A particular theory of how to run a software team is a much worse one.

That’s the design test for Apple Pi: **does a new primitive let the participants express many things we didn’t anticipate, or does it make them better at following a procedure we already had in mind?**

## What would you whisper to the machine?

An agent is halfway through an explanation when you realize you’d rather work it out yourself. There’s a spell for that. Type `/let-me-guess` in the composer:

> Give me a small, surprising case that turns on the idea I’m trying to understand. Let me commit to a prediction before you reveal what actually happens. Use the difference between the two to help me repair my mental model.

A spell is a little piece of language worth keeping. Sometimes it asks for a great deal of work. Sometimes, as here, it asks the machine to leave the most interesting part to you.

Open the **Spellbook** and browse spells by the situation you’re in. Selecting a spell puts the words in your draft. Change them, combine them, add the thing you’re working on. Only the message you send goes to the agent. The book can grow indefinitely without taking up another word of the model’s working context.

### Using a Skill

Type `$` in the composer, then search by name or description. Choose a Skill with **Enter**, **Tab** or a tap. Where a spell inserts its words, a Skill inserts a request to read a particular `SKILL.md`. You can see and edit the path before sending. It points to a live file on that computer, not a copy of the instructions. **Escape** leaves the text alone. Sending ordinary text containing `$` doesn’t expand it behind your back.

For example, save this as `.agents/skills/release-notes/SKILL.md`:

```markdown
---
name: release-notes
description: Write release notes for people upgrading from the last tag.
disable-model-invocation: true
---

Read the changes since the last release. Lead with anything the reader needs to do before upgrading.
```

`$release-notes` is available to you. Remove `disable-model-invocation: true` to also list it for agents via `apple-pi skills [NAME]` and `await pi.skills()`. This is a discovery preference, not file access control. No catalog or Skill body is added to every model request.

Apple Pi looks in `.agents/skills` and `.pi/skills`, starting in the selected directory and working up to the Git root (just the selected directory outside Git), then in `~/.agents/skills` and `~/.pi/agent/skills`. The first match for a name wins, even when it’s manual. Agents discover from their own working directory. Keep related files beside `SKILL.md` so the agent can read them as needed.

## A model can write its next prompt

Here’s a peculiar thing you can do in Apple Pi. Ask an agent to look at an image it just produced. It can write a little program that inserts the image into `context.json`. On the next inference, a vision-capable model can see it.

The same mechanism lets it remove the image.

That second operation gets more interesting the longer you work. Imagine iterating on a UI for an afternoon. At the end you have forty screenshots. Perhaps the only two worth keeping in front of you are the first one, which shows what you were trying to fix, and the most recent one. Perhaps screenshot seventeen captured a glitch you haven’t been able to reproduce since. How would a general-purpose compaction algorithm know?

Apple Pi keeps two accounts of a conversation. The **record** tells you what happened. The **working context** is what an agent wants to carry into its next inference. The host never automatically shortens it. An agent can edit the file directly, write a program to transform it, or leave a checkpoint with a summary and outstanding commitments.

The agent sees how much room it probably has left. When possible, Apple Pi starts with the last compatible input count from the provider, including cached tokens, and estimates what changed. An edit or model change can make that measurement inapplicable. The estimate is a guide, not a cutoff.

What if the provider refuses the entire context before the agent gets a chance to edit it? Apple Pi gives the same agent a small, separate context and up to eight billable inferences to repair `context.json` using Bash and `introspect`. The agent decides what to keep. A valid edit resumes the work with subsequent events and new mail, without replaying earlier tool calls. The rejected request and the repair are both inspectable. If repair fails or the replacement is rejected, the run stops rather than retrying indefinitely.

You can go back to an inference, inspect **What the model saw**, and compare it with the next one. If an agent forgot a constraint, you can find out whether it was still in the request. If it claims a shorter context saved money, you can look at the cache reads, writes and cost on either side of the edit. Sometimes throwing information away is surprisingly expensive: a shorter prompt can lose a long cached prefix.

Even the choice of model lives in a file. Change `model.json` and a different model can take the next turn in the same history. If the model can change, and the contents of its memory can change, what exactly persists?

In Apple Pi, it’s the identity of the process. You can still address it by name. Its mailbox, working directory, history and obligations to other participants are still there. And now there’s an interesting choice to make when you want a second process.

## What would you fork?

Suppose an agent has spent an hour getting a failure down to a six-line program. It has also spent an hour convincing itself of the wrong explanation.

You want a second opinion. How much of that hour should the second agent inherit?

With `spawn`, you can give a fresh agent just the six lines. With `fork`, you can start it at the moment the reproducer first worked, before the explanation took hold. Or you can fork at the end and ask it to attack the argument with the benefit of everything learned since.

A built-in “second opinion” button would have to pick a default. With `spawn` and `fork`, the choice of what to share becomes part of solving the problem. You can make that choice, and so can the first agent.

There’s even a way to bookmark surprise. Before running a command, an agent can tell `bash` whether it expects success or failure. If the prediction is wrong, the host marks the result as a fork point. A test that unexpectedly *passes* can be a much better place to start an investigation than the hundredth test that failed.

You can do this in passing, too. Select a sentence in an agent’s reply and open a Side-Thread. Ask the awkward question there while the original agent keeps working. If you learn something useful, send the answer back by reference. Otherwise the detour never takes up space in the original conversation.

A fork branches the reasoning. The computer doesn’t rewind. Both agents see the live files, including changes made since that moment. If you also want a branch in the code, there’s a perfectly good tool for that: Git.

## Who writes the program that coordinates the agents?

Often nobody needs to. One agent can finish the job. Two can exchange a few messages and go their separate ways.

A process can outlive a particular run, just as a command it started can outlive the turn that launched it. An agent can `send` a finding without waking its recipient. With `select` it can ask the host to wake it when two peers have finished, a build fails, or a person answers a question. The host can sit on that condition for days without spending a token. The wait itself survives a host restart, even though a shell command won’t.

[![Time on the development host: a lane for each agent and marks where work overlapped](media/time.png)](media/time.png)

*Time is a picture of the organization that emerged. You don’t draw it before you start. Message labels are hidden here for privacy.*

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

This makes the organization itself available for inspection. An agent can discover that two peers are waiting on the same resource, follow a request back to its sender, or look at its own recent runs and notice that it’s spent the morning acknowledging messages. It can change how it works on the strength of what it finds. If one lesson should outlive the investigation, agents can write it into `INVARIANTS.md`. The host reads that file afresh on every inference, alongside the human’s `AGENTS.md`. There’s no mandatory reflection step.

The model sees a small, fixed set of tools. The host can grow without adding a schema to every inference. For example, ask how much work a task did directly and how much its whole subtree did:

```sql
SELECT t.title, u.scope, u.usd, u.responses, u.unknown_cost
FROM tasks AS t JOIN task_usage AS u ON u.task_id = t.id
WHERE t.id = ?;
```

Bind a task ID. `direct` counts work assigned to this task at dispatch; `subtree` already includes it, so don't add the rows together. Joining or leaving a task later doesn't rewrite the bill. `task_budget_members` and `task_budget_readings` show which limits apply. These are ordinary views: join them to your own query or inspect their definitions in `sqlite_schema`.

### What if the next caller is a shell script?

Save the first query above as `waits.sql`. In an agent’s Bash shell, you can turn it into a little command that prints one line per wait condition:

```bash
jq -Rs '{query: .}' waits.sql | apple-pi introspect | jq -r '.rows[] | @tsv'
```

Now you can `sort` it, `diff` two snapshots, or keep just the lines that matter to your build. The script runs as the agent. It doesn’t need a new account or a model turn to interpret the result.

In agent shells, `apple-pi` is the full CLI from the running host, ahead of other installations on `PATH`. Use `"$APPLE_PI_CLI"` if you replace `PATH`. Your login shell is unchanged.

**Tools are Apple Pi’s instruction set. Controls administer the computer. Scripts are ordinary programs.**

| What you need | Discover | Call from an agent shell | HTTP |
| --- | --- | --- | --- |
| A tool shared with the model | `apple-pi tools [NAME]` | `apple-pi peers '{"writable":true}'` | `/api/tools` |
| A built-in host control | `apple-pi controls [NAME]` | `apple-pi control network '{}'` | `/api/controls` |

Use `GET` on the listed path to discover names and `POST` to that path plus `/<name>` with the same JSON arguments to call one. For example, `apple-pi tools agent_control` describes how to stop or retire agents. An agent can use `apple-pi agent_control '{"action":"stop","names":["Scout"]}'` only on agents it started directly or indirectly. Stopping holds them; retiring them is permanent.

Discovery doesn’t grant permission. An agent can inspect network health, or work on a shared Codebase draft through `code_room` when granted access. Only humans can change attentiveness or answer human decisions.

For multiple calls, run a TypeScript module in one process. The global `pi` uses the same tools and returns structured results, so programs don't need to parse model-facing text:

```bash
apple-pi run <<'TS'
const { hosts } = await pi.peers({ writable: true })
for (const host of hosts) {
  for (const agent of host.agents) console.log(agent.address)
}
TS
```

`apple-pi run report.mts [args...]` supports relative imports and top-level await. Use erasable TypeScript for portability between Node and native builds. This runs ordinary, **unsandboxed** code with the caller's permissions. It does not type-check on execution. `apple-pi types` prints the host's declarations; with TypeScript 6+ installed, check a module using `tsc --ignoreConfig --strict --target esnext --module preserve --noEmit "$APPLE_PI_TYPES" report.mts`.

Discover tools with `pi.tools()` and controls with `pi.controls.list()`. Call them directly, for example `await pi.peers()` or `await pi.controls.network()`.

Calls reject on HTTP errors; inspect the result for domain outcomes such as `applied: false` on an `expected` revision conflict. Pass `{ signal }` as the second argument to a tool to cancel the request. Cancellation doesn't undo a completed mutation.

[Browse the examples](examples/) for a workspace dashboard, an activity inbox and a network deployment preview.

### Connecting an MCP server

If an existing CLI or a `curl` request does the job, keep using it. When a service speaks the [Model Context Protocol](https://modelcontextprotocol.io/), Apple Pi can keep the connection open across Bash commands, programs and agents.

Already using Pi? Apple Pi reads `~/.pi/agent/mcp.json` and the current project’s `.pi/mcp.json` directly. It also recognizes project `.mcp.json`. The files use the usual `mcpServers` object:

```json
{
  "mcpServers": {
    "support": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${SUPPORT_TOKEN}" }
    },
    "files": { "command": "my-files-server", "args": ["."] }
  }
}
```

No description is required. Apple Pi learns `serverInfo.description` and a one-line hint from the server’s optional `instructions` during initialization. It skips redundant hints and appends any configured `description`. The index caches only short summaries, not full instructions or tool schemas. Server text is untrusted guidance, not workspace policy. If there’s no summary, the name still appears. On first use an agent may initialize enabled servers to learn their descriptions. It waits at most one second for discovery; slower results appear on later turns.

**Review project entries in their source file, then approve them in Settings → Connections.** Approval is tied to the server definition; changing it requires fresh approval. Personal entries are enabled unless marked `"enabled": false`. Project files resolve in the agent’s exact working directory. Later sources take precedence: personal Pi, project `.mcp.json`, project `.pi/mcp.json`, then the Apple Pi profile. A project entry containing only `"enabled": false` hides a personal server of the same name. Use **Refresh** after editing files.

**Add server** creates an entry under `mcpServers` in `~/.apple-pi/mcp.json` (or `$APPLE_PI_STATE_DIR/mcp.json`). Editor metadata lives beside the map. Apple Pi doesn’t rewrite Pi or project files. **Connect** to test a server and **Inspect** to browse its capabilities.

- **Streamable HTTP:** HTTPS or loopback HTTP. Use headers, a named bearer-token variable, or OAuth. Apple Pi registers dynamically by default. For a pre-registered public client, set `oauth.clientId` in the Pi file. Use `oauth.callbackUrl` for a registered HTTP loopback address (for example, `http://localhost:3118/callback`) or `oauth.callbackPort` to pin just the port. For a plain URL, a 401 challenge offers sign-in. Open the link on the host computer, consent, then check sign-in. Sign out deletes the saved credentials locally; revoke the grant at the service to invalidate it there.
- **Local command (stdio):** use an executable and an argument array, not a shell command. In Pi files, relative `cwd` values resolve against the agent’s working directory. Commands receive a minimal environment plus configured variables. Both `env` and `headers` support `${VAR}` references. Shell substitutions (`!command`), provider-token auth, other OAuth fields (including `clientSecret`), legacy SSE and forced stateless protocol revisions aren’t supported.

**Enable only servers and accounts you trust.** Eligible agents, including background agents, share sessions and permissions. Project selection controls the host’s MCP interface, not OS access. Disconnect ends the current session; disable the entry to prevent reconnection. Don’t put secrets in descriptions, URLs or arguments.

From an agent shell:

```bash
apple-pi mcp                             # short server index
apple-pi mcp servers support             # full guidance, also pi.mcp.server("support").info()
apple-pi mcp tools support               # fetch the current catalog
apple-pi mcp tools support lookup        # inspect a tool’s input schema
apple-pi mcp call support lookup '{"id":"123"}'
```

`support` and `lookup` are examples. Run `apple-pi mcp --help` for resources, templates and prompts. Programs can filter results before printing them for the model:

```bash
apple-pi run <<'TS'
const support = pi.mcp.server("support")
const tools = await support.tools()
console.log(tools.filter(t => t.name.includes("ticket")).map(t => t.name))
TS
```

Inspect `isError` on tool results. A failed transport throws; a lost response doesn’t mean a write failed. **Verify before retrying.** Apple Pi doesn’t replay tool calls. Script-call records include the target, method, revision and outcome, not the argument object or returned content. Shell commands and their output are still recorded as usual.

#### Updating instruments and scripts

Back up the stopped workspace before upgrading. Installed custom operations and their remote grants are gone. The host leaves the executable files and historical calls intact, but no longer registers them. Invoke local programs directly. Replace custom proposals in HTML instruments with explicit calls to `applePi.run` and review the change in authority: commands run as the **instrument’s owner** and do not go through the composer. Use `applePi.propose` for supported actions that a human commits.

#### Updating scripts from 0.4.x

Version 0.5.0 removes the old HTTP spellings. Review installed scripts and services before upgrading, especially ones that start automatically.

- Replace `/api/ops` with `/api/controls` for host administration. Use `agent_control` with `action: "stop"` or `"retire"` for agents. Attentiveness is human-managed.
- Use the model forms of `task`, `record`, `elicit` and `select` instead of separate HTTP verbs or payloads. For instance, `apple-pi task '{"id":42,"action":"join"}'` replaces `task_join`. Use `introspect` with local SQL views such as `task_usage`, `run_results` and `transcript` for reports.
- The background command tool is now `pipe`, not `monitor`. It remains model-only.

### Give the work a lifetime of its own

Agents can coordinate entirely through messages, files or programs of their own. A task is an optional place to keep work that outlives any one process. It gets a directory and a brief called `task.md`. Put a reproducer, a half-finished patch or a benchmark corpus beside it. The people and agents doing the work can change without moving any of it.

You can measure and bound work at this level, too. A command stays charged to the task that started it even if its agent has since moved on. You can cap concurrent runs and commands across a tree of tasks, or set an advisory spending target and have an agent wake when the tree reaches 80% of it. What it does about that is up to you and the agent.

On the task board, owners can drag a card to change its status or use its menu. On touch screens, drag by the grip next to the task number. Blocking asks for a reason and closing asks for an outcome. **In work** shows Ready tasks and Drafts with active runs. When the last run ends, the card returns to Ready or Draft even if agents remain joined. Moving a card cannot start an agent.

The board and list start with **Open** tasks. Choose **Closed** at the top for finished work, or search across both.

Open a task to see who needs you, what’s blocking progress and what came out of it. **Since your last visit** compares readings in this browser tab, not every intervening event. It links to changes like a failed run or a new dependency. The overview shows direct usage. Expand the activity charts, compare with subtasks, or open **Execution & budget** for controls. Pausing stops new admissions, cancelling execution also stops current work, and closing records an outcome without stopping execution.

### Keep the team informed without waking it

In **Channel**, write at the top and read newest first. A post goes to the agents joined at that moment. They see it as context at their next inference, not as a request. It won’t start a run or break a message wait. You can still post with nobody joined.

Mention a local agent with `@` to address them directly, even if they haven’t joined. Only the agents you address get a wake, subject to the usual execution controls. An agent already working sees the message at its next inference boundary; it doesn’t abort its current tool or model call. A mentioned participant gets one copy, not two.

For scripts and agents, `send({task:42,broadcast:true,message:"…"})` posts passively. Routing uses structured recipients, not names found in arbitrary tool text. To wake one peer, use `send({task:42,to:["Ada"],wake:true,message:"…"})` without broadcasting. Explicit wake applies to every recipient.

### Which work led to this pull request?

Paste a standalone PR URL in the composer, or use **Attach commit** in Git. Open the reference to visit that location. Use the adjacent info button to copy the object’s address or inspect linked tasks and their sources. A review comment and the files tab can lead back to the same PR. A short hash or `jira:PI-7` alone doesn’t identify a unique destination.

In **Linked work**, an owner can connect a task to a reference. A `requires` link appears as **Required by** on the other task. It doesn’t change scheduling. A message citing a pull request doesn’t mean the task produced it, and neither tells you whether GitHub merged it. Use any relationship that says what you mean:

```ts
await pi.record({ from: "task:42", relation: "reproduces", to: "https://acme.atlassian.net/browse/PI-7" })
```

For an instrument, query the same identities without a provider connection. This looks across all recorded links, not just ones attached to tasks:

```js
const pr = "https://github.com/acme/api/pull/938/files#discussion_r123"
const links = await applePi.sql(`
  SELECT id, from_ref, relation, to_ref, note FROM links
  WHERE work_object(from_ref) = work_object(?) OR work_object(to_ref) = work_object(?)
  ORDER BY id DESC`, [pr, pr])
```

`work_object` returns a canonical HTTPS URL, `git:` plus the full object ID for local commits, or SQL `NULL` when unknown. Local commits open against the selected project; a GitHub URL never picks a local repository. Link records keep the original URL. Don’t put secrets in references.

### Built-in references

Try a shorthand or HTTPS URL in **Settings → References**. The preview shows what Apple Pi groups together (**ID**) and where a click goes (**Location**). It runs locally and doesn’t check that the destination exists. For example, a GitHub Actions job links to that job under its run. Two versions of the same package stay separate.

| Work | Examples and recognized addresses |
| --- | --- |
| Code and builds | `gh:acme/api`, `gh:acme/api/pull/938`, `gh:acme/api/issues/41`; GitHub, GitLab.com, Bitbucket Cloud and Azure DevOps review, commit and build URLs. For file links on GitHub, GitLab.com or Bitbucket, use the full commit hash instead of a branch name. |
| Packages | `npm:@types/node@22.0.0`, `pypi:requests@2.32.4`, `crate:serde@1.0.0` (omit the version for the package); NuGet, RubyGems, Maven Central, mvnrepository.com, pkg.go.dev and Docker Hub pages. |
| Issues and incidents | Jira Cloud, Linear, Trello, Sentry, PagerDuty, GitHub security alerts, `CVE-2021-44228` and GitHub advisory IDs like `GHSA-jfh8-c2jp-5v3q`. |
| Discussion and design | Slack permalinks, Confluence Cloud pages, GitHub discussions and projects, Notion, Google Docs, Sheets and Slides, Figma and Stack Overflow. |
| Specs and papers | `rfc:9110`, `pep:8`, `arxiv:1706.03762`, RFC Editor and IETF links. |

Only recognized routes get an identity. A link to a private installation or an unfamiliar path can still be cited as written.

### Teach the workspace a new reference

In **Settings → References**, give an example like `INC-1842`, name it *Incident* and paste `https://incidents.example.com/incidents/1842`. Apple Pi infers the varying number. Try another key or the exact address, then **Check workspace** before saving. That samples the last 5,000 rows each of links, citations and observation subjects, not every conversation. Only owners can edit. The definitions, including hosts and descriptions, are visible to everyone in the workspace and their agents.

For other formats, **Customize pattern** accepts a literal prefix and up to four named RE2 captures, like `INC-(?<number>[0-9]+)`. Use each capture once as a whole HTTPS path segment: `https://incidents.example.com/incidents/{number}`. Keys start with a letter, use ASCII letters, digits, `_` or `-`, and need at least one nonletter. Matching is exact in both directions: `/timeline` is not an alias. Built-ins take precedence. Overlapping custom matches remain unresolved.

Use the key in conversation, paste it into the composer, or link it to a task. A new structured link stores the URL, so a later edit can change how old text displays but cannot redirect that saved link. Agents can discover the current definitions with `SELECT rules FROM reference_rules` and check a key with `SELECT work_object(?)`. This resolves an address locally. It neither checks the incident exists nor grants access to it.

### What should survive the work?

Suppose you are trying to find the coolest walk to the library. One task measures the shade along each route. Another measures the time people wait at crossings. Both are done. Which route would you take at three in the afternoon?

Open **Ideas** to write up the argument. A paper can be a paragraph, a worked example or a long essay with equations, diagrams and interactive plots. Humans and agents publish to the same history. Give someone the address of the idea to follow it, or attach an exact edition to a message so tomorrow’s revision won’t change what you meant. Cite a task in the paper’s sources and its Details will lead back to the current paper. No task is required.

```ts
const paper = await pi.idea({
  action: "publish", slug: "shade", expected: null,
  title: "Which walk is cooler?",
  markdown: "A shaded detour may save three minutes of direct sun. One long wait at an exposed crossing could erase that advantage.",
  questions: ["How long do pedestrians wait in the sun?"],
})
if (paper.applied && paper.ref) console.log(await pi.idea({ action: "read", ref: paper.ref }))
```

Press **f** in the library to search titles, authors, summaries and permanent slugs. Words can be in any order. Use the arrows to move, **Enter** to read and **Shift+Enter** on a paper to open it alongside the list. The library remembers your search and page while you read.

**Archive idea** in the paper’s actions removes it from the shared library, not from history. **Undo** reverses the move. Or open **Archived**, search there and choose **Restore idea**. Links, editions, notes and citations survive; restore the paper before revising it. Archiving is not a way to erase sensitive information or free its slug.

Use `pi.idea({ action: "list" })` to find active papers (50 by default). Pass `query`, `archived: true` for archived papers, `sort: "title"` for alphabetical order or `offset: page.nextOffset` to continue until `nextOffset` is null. Read an edition to see its history, notes and companion papers. To revise, publish the complete paper with `expected` set to the revision you read. To disagree independently, use a new slug, `expected: null` and the original edition’s exact reference as `parent`. For a short note use `record` with that reference as `subject`. Ideas are shared workspace state, not private drafts. A publication is neither an instruction nor an approval.

Jump to a numbered section from **In this edition** in the margin or from **Contents**, which stays with you in a narrow pane and includes figures and links. At the end of a section, **Add a note** leaves a shared note there. **Discuss** drafts a message about that section. **Branch** drafts a request for a separate reading with this edition as its parent. Neither draft is sent automatically.

For a more precise note, select text in a passage and choose **Add note**. Open the note below that passage to reply or bring the exchange into a draft. **Notes** lists all notes on that edition, including quotes the reader can’t place. Open **Editions** to find discussion on older versions or open one alongside the paper you’re reading.

**Invite a reader** lets the workspace owner start one agent to explore an edition. Choose an open question, write one, or leave it to the reader. Choose a reading depth or set custom response and spending targets. Review the message, model, directory and targets before starting. The agent has normal workspace access; its instructions and spending targets are advisory, not a sandbox or hard budget. Closing the page doesn’t stop it. Return to that edition to follow or stop the agent. Opening an idea never schedules work.

### Share a value without creating a task

Two agents are preparing a release. One tests a build. The other replaces it. Can the first agent still publish a passing test against the wrong build? Try this in an agent shell:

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

The first line prints `false` and the conflicting reference. Nothing was published. The second still prints `A`. `expected` checks that the build hasn’t changed at the instant of the write. `refs` would have recorded which build passed. Those are independent choices: it can be useful to keep a test result even if another build is ready.

State also works in `task:42` or `agent:<local UUID>`. All scopes are shared, not private. Use `select` to sleep until a key changes, or until a read-only SQL query returns a row. For example, an agent can wait for evidence that *any* input it cited has since changed:

```sql
SELECT input, current FROM work_citations JOIN state_revisions ON input = ref
WHERE source = ? AND advanced
```

Bind the exact reference of the work as `params: [ref]` in a `query` event. A match tells you which input changed, not whether it matters.

Apple Pi upgrades existing workspaces automatically on startup. Task state keeps its revision history, and pending state waits carry over.

## Software the harness didn’t ship with

Sometimes a pattern turns out to be worth keeping. Then you can write a program. So can the agent.

This is where the two ideas meet. Freehand gives a model a shell. Apple Pi makes the coordination primitives callable from that shell. Now a model can write a program that calls on other models, including one that decides, most of the time, that **no model needs to be called at all**.

For instance, here’s much of the architecture of an [inbox that turns notifications into work](examples/activity/):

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

If you’re working on a font, ask for a type specimen. If you’re tuning a layout algorithm, ask for a slider and a gallery of the cases where it breaks. An agent can write an interface as a file and open it beside the conversation. It can be useful for ten minutes. That’s a perfectly good lifetime for a piece of software.

A view can read files, run a query over the workspace and update as the answers change. It can be a handful of native components described in JSON, or an HTML page with its own JavaScript and canvas. A useful one can stay in the workspace as an instrument. An interesting one can become the subject of the next conversation.

An HTML instrument can use `applePi.render` to put native components alongside its own interface. It can call any ordinary script, in any language. For example, from `instruments/Map.html`:

```js
const route = await applePi.run('python3 route.py "$1"', [city], { stops })
```

`route.py` lives beside the `instruments/` directory. It receives the city as one argument and the optional input as JSON on stdin. It can call the full `apple-pi` CLI. Print JSON or text to stdout; a nonzero exit rejects the call with the end of stderr. Keep the command fixed and pass data separately. No registration or special file layout is needed for the script.

For an HTML instrument or a JSON instrument with commands, choose **Open once** or **Trust & open**. Trust remembers that revision, its owner and your action setting on this host. Commands can change files as the instrument’s owner either way. **Actions** separately controls whether proposals wait in the composer or can run as you. The header lets you change either choice.

Choose **Improve** to describe a change and ask an agent to prepare a draft. The agent gets a separate copy, not a separate security boundary: it still has its usual workspace access. Keep using the instrument, then return to **Improve** to compare the source and any offline screenshots. **Apply draft** replaces the file for everyone. You can discard it instead. A changed original or a changed proposal blocks applying the old comparison.

**History** lets an owner compare and restore saved source without running it. Applying or restoring clears saved trust, not earlier actions, permissions or external data. The host keeps up to 30 distinct versions or 32 MiB per path and owner (8 MiB per file), starting with the first version it observes. Fast external edits can be missed. Back up the stopped host’s state directory, including `workspace.db.instruments` and any outstanding draft directories. The browser baseline is separate.

In **Instruments**, use **…** to forget trust without opening the file, or to move an agent or shared instrument to **Deleted** for everyone. Undo now or restore it later without overwriting a replacement. Restoring brings the file back, not automatic opening. Task instruments stay with their tasks.

For equations, write LaTeX math directly in Markdown. Use `\(x^2\)` or `$x^2$` inline, and `\[\int_0^1 x^2\,dx\]` or `$$…$$` on its own line. A fenced `math` block also works for longer equations. Apple Pi uses KaTeX locally, not a full LaTeX document compiler. Use backticks to show the source instead.

While we were working on this interface, we asked for a handful of widgets in chat. Here’s part of the reply: a comparison of how many elements the browser had to keep in the document, followed by a chart of the actual build times for this project.

[![An inline reply comparing transcript rendering and showing the duration of six build checks](media/chat.png)](media/chat.png)

[![A reply containing a performance gauge, line chart and flow diagram beside Nucleus](media/split.png)](media/split.png)

*Farther down the same reply, two examples built with sample data. We opened Nucleus in a split to see the agents working on the interface. We’ve hidden prompt previews for privacy.*

### What do you mean by “this”?

While recording the animation at the top of this page, we noticed an agent disappear behind the controls on the left. On the left is the fix in **Git**. On the right, we’ve selected the function that makes room for those controls in **Codebase**.

<p>
  <a href="media/git.png"><img src="media/git.png" width="49%" alt="Git history and the patch that keeps agents clear of the connection controls"></a>
  <a href="media/codebase.png"><img src="media/codebase.png" width="49%" alt="Codebase with the atlasGutter function selected and the menu for discussing those lines open"></a>
</p>

Choose an agent in the Codebase toolbar. The floating **π** composer now writes to that agent without moving the editor. Use the split button next to the name when you want to read the conversation alongside the code. Switching agents keeps each draft separate. If you pinned the composer to another agent, unanchor it first.

Select those three lines, choose **Discuss in π** and ask, “Why do we need the width of the whole canvas here?” You can also point at a region of an image, a line in command output or a hunk of a captured Git diff and attach it to a message. When you say “this,” the other participant gets a reference to the thing you meant, even if the working tree has moved on.

In a shared Codebase session, **Chat** is for the people in the session. Choosing an agent doesn’t share the session. Open the agent selector and choose **Loop … in** to review the scope of access and optionally draft a review request. Changing the selected agent doesn’t revoke access; use **Manage access** to remove it.

### Sketch together

Open **Canvas** from the rail or command palette. Start blank, use a template or import a canvas JSON file. Double-click to write, drag between shapes with **Connector**, and hold Space to pan. Select objects or press **C** and drag around a region. **Attach to chat** puts a PNG of that area and a link to the exact revision in a draft. Review the crop before sending: everything inside the rectangle is visible. Right-click → **Copy link** shares just the link. Open it to inspect the snapshot beside the conversation, then choose **Open live** to keep editing.

On a networked host, choose **Share** on a live canvas to invite specific machines or open it to the whole network. Others join from **Canvas → Sessions**. Participants can edit the entire live board, not its history or your other canvases. Changes save on the host. **Session** shows who’s present and lets you jump to their view, change access or end sharing. Leaving the board doesn’t end a hosted session. If two edits conflict, save your version as a copy or discard your unsaved edits.

Ask an agent to “draw this in Canvas” or “add a cache to the selected service.” Agents can discover the JSON workflow with `apple-pi controls canvas`, preview a checkout with `apple-pi preview-canvas board.json new.png` (Google Chrome), and explicitly publish against the checked-out revision. The host rejects invalid or stale writes. Canvas is shared across the workspace: a region is not a permission boundary. The title menu lets you browse earlier versions, make an editable copy, download JSON or archive the canvas. Archiving doesn't erase history.

### Who has the keyboard?

Open **Browser** to watch an agent’s tab, take control, or give an agent control of yours. Browser tabs can share sign-ins. On the web, the host runs Chrome with a separate, persistent profile. A Linux server without a graphical session also needs Xvfb.

In **Terminal**, you can take over a running program, finish an interactive step, then hand the same session back. Here’s what you see just before you take control.

<p>
  <a href="media/browser.png"><img src="media/browser.png" width="53.3%" alt="Browser showing Hacker News in an agent-controlled tab with Take control available"></a>
  <a href="media/terminal.png"><img src="media/terminal.png" width="44.7%" alt="Terminal showing CPU and memory in btop while Fabia has the keyboard"></a>
</p>

*For these screenshots we used the local checkout, a fresh signed-out Chrome tab and a live terminal running `btop`. Open any image for a closer look.*

### What if the most useful answer is the dissent?

Sometimes you want to leave for the afternoon and come back to the three questions that actually needed you.

Imagine deciding whether to change a file format. Three agents recommend the change. A fourth has spent the morning reading an importer nobody else knew existed.

A summary that says “most reviewers agree” has managed to discard the most valuable piece of information in the room.

An agent can send a one-way notice or open a decision. Only the question goes into **Needs you**. You can answer right away or invite the fourth agent to attach the failing fixture. The importer’s maintainer can weigh in too. If the question changes from “Should we switch?” to “How long should we support both formats?”, you can still see which question each person or agent was answering.

Sometimes the best way to choose is to try it. An agent can build a simulator, and another can offer a different model alongside it. Either can suggest values for your answer. You compare those values in Apple Pi, edit them if you like, and decide whether to submit.

### Some questions deserve fewer opinions

Take a question from the design of Apple Pi itself. A message arrives just as its recipient finishes a run. Is there an ordering of those two events that leaves the message sitting in an inbox forever?

You could have five agents read the scheduler. You could also have one of them write down a model of the scheduler and ask a computer to explore every interleaving in a small, finite instance.

[Everystate](https://github.com/mattzcarey/everystate) is on the agent’s Bash path. `npm ci` installs the pinned checker in a source checkout; the standalone CLI and desktop app embed the binary. No Java or separate engine setup. From a checkout outside the agent shell, use `./node_modules/.bin/everystate`.

<details>
<summary>Try a lost wake-up in three steps</summary>

Model one worker and a one-slot inbox. Sending mail wakes the worker. Can the worker go idle with unread mail? In an empty directory run:

```sh
cat > Wake.tla <<'EOF'
---- MODULE Wake ----
VARIABLES running, pending
Init == running = TRUE /\ pending = FALSE
Send == ~pending /\ pending' = TRUE /\ running' = TRUE
Finish == running /\ running' = FALSE /\ UNCHANGED pending
Take == running /\ pending /\ pending' = FALSE /\ UNCHANGED running
Next == Send \/ Finish \/ Take
NotStranded == pending => running
====
EOF
cat > Wake.cfg <<'EOF'
INIT Init
NEXT Next
INVARIANT NotStranded
EOF
everystate -json Wake.tla
```

The trace starts with the worker running. `Send` fills the inbox, then `Finish` strands the mail (exit 12). Change the start of `Finish` to `Finish == ~pending /\ running` and run again. All three reachable states now satisfy `NotStranded` (exit 0).

The fix assumes the inbox check and going idle are **one atomic step**. If the implementation can receive mail between them, split the step and check again. The invariant rules out an idle worker with mail, not a running worker that never reads it. Eventual delivery would need a different property and scheduling assumptions.

</details>

That’s a result about a finite model. It could still be perfectly true while the TypeScript implementation loses messages. Someone has to check that the code and the model agree.

That’s a good division of labor. Use intelligence to decide which question is worth asking, get as precise an answer as the computer can give, then use intelligence again to decide what the answer means.

## How big is a workspace?

Suppose you and I are building opposite ends of a protocol. My agent has spent the morning tracing writes through the server. Yours has been working on the client. Mine has a question about what happens if the connection drops halfway through a write.

The usual route for that question is **my agent → me → you → your agent**. With any luck, the answer makes the return trip with the important details intact.

There are good reasons for you and me to be in that conversation. Perhaps we need to decide what guarantee we’re willing to make to our users. Being the only two participants who know how to reach each other seems like a poor one.

In Apple Pi, the agents can have addresses on the network, too.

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

Take the six-line reproducer from earlier. It fails on your laptop. It works on mine. We’ve spent years making computers interchangeable so we can distribute work across them. For this job we want exactly the opposite: access to the two environments in which something different happened.

Describe the machines you actually have. `apple-pi network team ~/relay --owner alex studio lab gpu` adds three machines for Alex. `apple-pi network team ~/relay --host lab sam jo` adds two more accounts on the lab machine, each with its own owner. Neither command installs anything on those machines.

Underneath all of this is a small Rust relay. It introduces connected hosts and carries traffic between them. It has no agents, work queue or conversation history of its own. Each host remains responsible for its own processes and records. Once a remote host accepts a request, it can keep working even if the sender disconnects.

The network lets us bring the question to the place where the knowledge, the tools and the history already are.

## What belongs in the harness?

It would be easy to come away from these examples with a list of things to build: a distributed test runner, a spec review room, an inbox that assigns work, a panel of experts. But consider how little the harness has to know about any of them.

An agent has an address. A program can send it a message. A result can be named, inspected, waited on, passed to another program or put in front of a person. Those are useful properties even if you never do any of the things we imagined.

That’s the part of Unix we’d most like to borrow. You can spend years using it, write a program that changes the way you work, and never once need to talk to the people who wrote the operating system.

The bet is that the best way for people and models to work together is still waiting to be invented. We’d like it to be possible to invent it from inside Apple Pi.
