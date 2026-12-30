# Apple Pi field guide

[Apple Pi](README.md) runs a **host** on your computer. Desktop windows, browser tabs and paired phones are views of that host. Closing a view doesn’t stop the work. A **network** connects separate hosts.

| I want to… | Go to |
| --- | --- |
| Run Apple Pi | [Install](#install) · [Start a host](#start-a-host) · [Supervisor](#supervisor) · [Updates and backups](#updates-and-backups) · [Troubleshooting](#troubleshooting) |
| Work away from this computer | [Phones](#phones) · [Network](#network) |
| Direct work | [Working with agents](#working-with-agents) · [Skills](#skills) · [Tasks](#tasks) |
| Point to something specific | [Codebase and Git](#codebase-and-git) · [Canvas](#canvas) · [Browser and Terminal](#browser-and-terminal) · [References](#references) |
| Keep or share a result | [Ideas](#ideas) · [Apps](#apps) · [Services](#services) |
| Program the workspace | [CLI](#cli) · [SQL](#sql) · [State](#state) · [MCP](#mcp) · [Everystate](#everystate) · [Examples](examples/) |

## Install

Choose **one** method. This guide describes the source at this revision. Homebrew and downloads track [releases](https://github.com/z3z1ma/apple-pi/releases); `main` can be ahead of a release or different from your checkout. Check `apple-pi --version` and `apple-pi --help` on the machine you’ll use.

### Packaged releases

**Homebrew · Mac desktop app + CLI** (Apple silicon or Intel). Choose the cask if you want Apple Pi.app. It includes `apple-pi`, so skip the other installs.

```sh
brew install --cask z3z1ma/tap/apple-pi
```

**Homebrew · CLI + browser workspace** (macOS or Linux, ARM64 or x86-64). On WSL2, run this inside your Linux distribution.

```sh
brew install z3z1ma/tap/apple-pi
```

On macOS, the CLI formula works without Developer ID signing. Gatekeeper may block the desktop cask if the app isn’t notarized.

Or download a standalone executable or desktop package from [GitHub releases](https://github.com/z3z1ma/apple-pi/releases).

### From source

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

**Nix** · `nix run github:z3z1ma/apple-pi` builds and starts Apple Pi on Apple silicon or Linux (ARM64 or x86-64).

**This checkout** · With Node.js 26+, npm, Bash and a browser, run `npm ci` at the repository root. Use `npm start` there instead of `apple-pi` to build the UI and launch the host. For CLI subcommands from source use `node src/cli.ts`, for example `node src/cli.ts network --help`.

## Start a host

Use a project you trust and can share with your model provider. **Agents run with your OS permissions.** They can read files, use the network and run commands. [Supervisor](#supervisor) can review work and start billable activity in the background, even with the browser closed. Keep sign-in links private.

Open the desktop app or run `apple-pi` in your project. You don’t need the Pi CLI or credentials to open the workspace. If there’s no usable default, Apple Pi opens **Settings → Models & providers**. Sign in or save a key if necessary, choose a default model and effort, then **Save defaults**. No restart is needed.

**Models shown** limits the model pickers, `models.tsv` and new model choices. Leave all boxes unchecked for every available model. Existing conversations keep their model and effort when you change defaults. This is a selection preference, not a security boundary.

Apple Pi shares `~/.pi/agent/settings.json` with Pi (`defaultProvider`, `defaultModel`, `defaultThinkingLevel` and `enabledModels`) and creates it when needed. Saved credentials live separately in `~/.pi/agent/auth.json`. You can also supply credentials through provider environment variables. An explicit `APPLE_PI_MODEL=provider/id` overrides the startup selection, not the allowed list. There’s no built-in fallback. `--headless` requires a usable model at startup.

The host opens a private, single-use sign-in link. If the browser doesn’t open, use the link in the terminal. Choose **Start an agent** in an empty Nucleus (or **New agent** in the rail), check the project and model, and write a first message. For example:

> Trace what happens between pressing Send and seeing the first word of a reply. Show me the path through the code. Don’t change any files.

Start in **Nucleus** to see which agents are working together. Open an agent’s conversation to follow its work, or **Time** to see where their work overlapped. In **Tasks**, open a card for its brief, activity, decisions and files.

### Reopen, separate or stop a workspace

Running `apple-pi` in another directory opens another view of the same host. The default profile, `~/.apple-pi`, is shared across projects. Closing the browser tab leaves the host running. Ctrl-C in the terminal that started it stops the host and its work.

Use an absolute `APPLE_PI_STATE_DIR` to keep a separate profile. For example, `APPLE_PI_STATE_DIR="$HOME/.apple-pi-lab" PORT=0 apple-pi` asks for an available port. Use the same profile path when attaching or pairing. Separate profiles don’t isolate your OS account, projects or Pi credentials.

`apple-pi --headless` runs without opening a view. For remote use, choose [phone pairing](#phones) or [network peers](#network); don’t expose the host publicly.

## Supervisor

In **Supervisor → Settings**, owners can turn off automatic reviews, adjust the active-work interval and worker output threshold, choose whether to review completed human requests, and select a model and effort. Turning automation off leaves current and manually requested reviews running.

After a long gap in host activity, periodic reviews wait for sustained activity before starting. Missed intervals don’t pile up. Existing review deadlines still count wall time. Review details show interruptions, provider rejections and context repairs. If Supervisor pauses after an unsuccessful repair, request a review to resume it.

## Updates and backups

1. Finish or stop active work. Review scripts, especially services that start automatically. Stop the host before copying its files.
2. Back up the **whole** profile (`~/.apple-pi` or `$APPLE_PI_STATE_DIR`) privately. Include the workspace database, app history, drafts, device credentials and service data. Back up projects, external task directories (even closed tasks), Pi configuration and any other external data separately. A browser’s local settings aren’t in the profile.
3. Update with the method you installed with. Start the new host against the same profile. Apple Pi upgrades workspaces on startup, preserving task state history and pending state waits. To go back, keep the old program and its matching pre-upgrade backup together.

### Desktop updater

The desktop app checks at launch and every four hours. When the arrow appears above Settings, hover to see the version and source. Finish active work before clicking **Update and restart** (**Open installer** on Windows). Restarting the desktop host can interrupt running commands and agents. The app requests the same workspace on relaunch.

- **Homebrew on macOS:** If the running copy belongs to the official cask in `/opt/homebrew` or `/usr/local`, Apple Pi checks the tap and runs `brew upgrade --cask z3z1ma/tap/apple-pi` on click. The separate CLI formula is not updated.
- **GitHub:** Other desktop installations check the latest stable release and verify the download against GitHub’s SHA-256 digest. On macOS, keep the app in a writable folder. Apple Pi checks the bundle signature and requires the same team for Developer ID builds. Windows uses the bundled release’s NSIS installer; Debian-based Linux asks for administrator approval through polkit to install the `.deb` with apt.

Checks contact GitHub without sending workspace data. If your version predates the updater, install a newer [desktop release](https://github.com/z3z1ma/apple-pi/releases) or upgrade the cask once to get it.

### Migrating apps and scripts

**From Instruments to Apps:** The first startup renames `instruments/` to `apps/` in the shared home, agent homes and task directories, including closed tasks. It moves history (`workspace.db.instruments` → `workspace.db.apps`), deleted files and drafts. If both old and new directories exist, don’t merge them blindly. With the host stopped, back up both, move the conflicting destination aside and retry. Review any files you want to bring back.

The host doesn’t rewrite your app source, scripts or transcripts. Update hard-coded paths, bookmarks and API calls yourself. There are no live aliases. The library endpoint is `/api/apps/library`; editing an app uses `/api/apps/change`.

**Older custom operations:** Installed custom operations and their remote grants are gone. The host leaves the executable files and historical calls intact, but no longer registers them. Invoke local programs directly. Replace custom proposals in HTML apps with explicit calls to `applePi.run` and review the change in authority: commands run as the **app’s owner** and do not go through the composer. Use `applePi.propose` for supported actions that a human commits.

**From 0.4.x:** 0.5.0 removed the old HTTP spellings.

- Replace `/api/ops` with `/api/controls` for host administration. Use `agent_control` with `action: "stop"` or `"retire"` for agents. Attentiveness is human-managed.
- Use the model forms of `task`, `record`, `elicit` and `select` instead of separate HTTP verbs or payloads. For instance, `apple-pi task '{"id":42,"action":"join"}'` replaces `task_join`. Use `introspect` with local SQL views such as `task_usage`, `run_results` and `transcript` for reports.
- The background command tool is now `pipe`, not `monitor`. It remains model-only.

## Phones

The native [Android](android/README.md) and [iPhone](ios/README.md) companions pair and reconnect to a running host. Keep the computer awake and reachable. Agents, terminals and files stay there; updating the host updates the workspace UI on the phone.

**Pairing grants owner access, including running commands.** Use a trusted, locked phone. Keep pairing links and codes private. If the address is wrong or any digit differs, cancel.

### Choose an address

- **Android, private IP:** In a local owner window open **Settings → Devices**, choose the computer’s reachable VPN or LAN address and select **Enable & pair**. No DNS, proxy or certificate setup required. The address stays enabled across restarts until you choose **Turn off**. [Choose an address or troubleshoot a route](android/README.md#private-ip-without-certificate-setup).
- **iPhone, or Android with existing HTTPS:** Use a dedicated private HTTPS address trusted by the phone. Apple Pi detects an active dedicated Tailscale Serve route. For Headscale, WireGuard or LAN, [configure a proxy or direct TLS](android/README.md#give-the-host-a-private-https-address). A VPN provides a route, not permission to use the workspace.
- **Android, headless or older desktop without these controls:** Use v0.3.1 or later on both ends. Start the host with its own stable private IP. It creates a certificate the app checks against the invitation. Include `--bind` at each start; don’t combine it with `APPLE_PI_PUBLIC_ORIGIN` or `APPLE_PI_TLS_*`.

```sh
apple-pi --headless --bind 10.8.0.1:4740  # replace the IP with the host’s private IP
# In a second terminal on the same computer:
apple-pi pair
```

### Pair and revoke

- **At the computer:** If the address is already enabled, choose **Settings → Devices → Pair phone**. Scan the QR code in the app or use **Can’t scan?** to copy the private link. Verify the address, request pairing and compare all six digits. Choose **Codes match · Approve** only for your phone.
- **In a private terminal on Linux or macOS:** Run `apple-pi pair` as the host’s OS user or [pair over SSH](android/README.md#pair-over-ssh) with `ssh -t user@host 'apple-pi pair'`. On Android choose **Enter code**, enter the address (e.g. `10.8.0.1:4740`) and all groups of the device code. Request pairing. Only if the numbers match, type the phone’s separate six digits into the terminal.

**On Android:** Use **Settings → Saved hosts** to switch computers or set a VPN shortcut. Enable **Settings → Background alerts** for generic *Needs you* notifications from reachable hosts, including on the lock screen if Android allows them. This optional service uses battery and data, not a cloud push provider. iPhone currently receives updates only while connected in the app.

**Settings → Devices → Revoke… → Revoke access** disconnects a device and blocks future launches. Turning off the listener or uninstalling the app isn’t revocation. Revoke before retiring a phone or reusing a hostname. Revoking won’t erase downloads or undo work. The phone protects its credential with Android Keystore or iOS Keychain; the host keeps a verifier in the profile’s private `devices.json`.

## Network

Use a network to reach **another computer’s workspace**. Each host keeps its own agents, task board and records. A Rust relay introduces peers and carries traffic; it has no agents, queue or conversation history. An accepted request can keep running if the sender disconnects.

**Peers with the same owner have full control of one another.** Give other people separate owners. Never reuse peer IDs. Keep the roster and invitations private and outside source control. Protect manifests from edits.

### Connect two computers over SSH

Install Apple Pi on the relay and both peers. On the relay machine, preview a roster for Alex’s `studio` and `lab`, then create it and start the relay. Use a new private directory. Running the relay from source may require Rust and Cargo.

```sh
apple-pi network team ~/relay --owner alex studio lab --plan
apple-pi network team ~/relay --owner alex studio lab
apple-pi hub ~/relay/hub.json
```

`team` writes a roster and individual invitations; it doesn’t install anything on the peers. To add Sam and Jo as **separate owners** on `lab`, use `apple-pi network team ~/relay --host lab sam jo`. To add another machine for Alex use `--owner alex` again, not a matching login name.

Privately deliver only `~/relay/invites/alex-studio.json` to Alex on `studio` and only `alex-lab.json` to Alex on `lab`. On each machine verify the owner and URL independently. This example assumes a trusted, working local SSH alias named `relay` for the relay computer. On `studio`, with the invitation in the current directory:

```sh
apple-pi network join ./alex-studio.json --trust-owner alex --url ws://127.0.0.1:5740 --ssh relay
apple-pi network check
```

Repeat on `lab` with its own file. `check` describes **next startup**, not live connectivity. Start or restart each host when safe. The default profile reads `~/.config/apple-pi/network.json` (owner only, mode `600`). Set `APPLE_PI_NETWORK_FILE` explicitly for other profiles, or to `off` to disable networking. Peers require solo sign-in, not `APPLE_PI_USERS_FILE`.

For a private `wss://` endpoint, full rosters, rotation or revocation, see `apple-pi network --help`. To preview systemd services without installing them, follow the [multi-user Linux example](examples/network/).

### Switch the whole workspace

Click **Local** beside Apple Pi and choose a machine you own. On a narrow screen use **… → Switch machine**. The bar shows the selected peer ID. The rail, search, new agents, files, terminals, Settings and Stop all now target that machine. Opening an agent in another machine’s section of the local rail instead keeps the local shell and opens the agent inline.

Reload stays on the selected machine. If it disconnects, retry or explicitly choose **Local**; work never falls back to the other host. Switching opens a new document in this tab, so save edits first. The switcher remembers each workspace’s last page in the tab. A new local launch starts local. Local-only features such as pairing and Supervisor reports aren’t forwarded, and you can’t tunnel through a peer to another machine.

### Configure a headless peer

In a local owner window, switch to a machine you own and choose **Settings**. If you opened it inline, use **Settings** in the bar above its workspace, not the outer window’s Settings. Check the peer ID in the title. Both hosts need a version that supports remote settings. The remote host must already be running; `--headless` still requires a working model at startup.

- **Models & providers:** Sign in for that machine and choose its defaults. For Anthropic, open the sign-in link here and paste the returned code into the remote workspace. Other providers may show a device code or ask for the final redirect address. A provider requiring a browser on the host without a manual option needs local setup.
- **Connections:** Add or authorize an MCP server. Open the sign-in link on the computer running the outer window. Its Apple Pi receives the loopback callback and forwards the result to the remote host, which exchanges the code and saves the tokens. Choose **Check sign-in**. No extra SSH forward or public port is needed. If the callback port is busy, finish any other sign-in first.

Use only trusted peers and relays: sign-in details, including any API key you enter, pass through the initiating computer and the network relay. Signing in doesn’t copy existing credentials between machines. If the network disconnects, reconnect and check the saved state before starting again. Paired phones can’t initiate remote settings changes.

### Chat with a shared agent

Everyone with read access sees the same conversation, including ordinary agent replies. If you can also write, just type in the chat. You don’t need to ask the agent to message you back. A message-only contact can send a note but can’t read the conversation.

On a shared decision, writers can recommend an option, explain a constraint or add another perspective. Only the agent’s owner can submit the answer. The shared card shows the questions and public contributions, not workspace notes, interactive HTML or the owner’s submitted values. Messages, tool calls and tool output are still visible to readers, so keep secrets out of the conversation.

**Bring in your work.** Drop or paste a file, or use **From workspace** to preview a saved Canvas as a PNG, select lines from an open Codebase tab, or quote an agent reply or published Idea. Check the actual copy, including unsaved code and any sensitive text. Add it to a chat draft or a perspective on a decision. When writing to your own shared agent, use **Attach → From workspace** and check **Also share these files** if readers should get them too.

Posting sends a copy, not permission to browse the source. It stays on the host of the conversation, so readers can open it even if you go offline. Current and future readers can download published files. Removing access blocks new reads, not copies already made. Each post can include up to eight files (10 MiB each, 20 MiB total).

**Ask my agents** in a shared chat or decision lets you consult up to eight private local agents. Ask a question and choose context from the discussion, including other people’s contributions or shared files. A decision includes its questions and choices. Review the replies privately, then choose which advice to post. Shared advice credits the agent; if you rewrite a chat reply, it becomes your own. Your original draft and its files stay separate. The request and reply remain in local agent history, which can become visible if you share that agent later.

Use **Reply in chat** on a shared perspective to continue the discussion. On your own decision, **Add workspace note** stays in your workspace. Neither action accepts the decision.

### Find a peer

From an [agent shell](#cli):

```sh
apple-pi peers '{"describe":"I can reproduce a duplicate write on reconnect"}'
# From another agent:
apple-pi peers '{"claim":"duplicate write","writable":true}'
```

Claims are self-reported. Use a returned address with `send`; bare names and UUIDs are local. Prefix remote names with `peer-id/` or `user@machine/`. A peer can be reachable for questions without sharing its history. References don’t grant access; send a copy when appropriate. To compare answers, send one `request` per peer and wait for `message.answers` matching each request ID. A delivery receipt isn’t an answer.

On a machine you own, open a remote terminal or `spawn` an agent with a remote host and absolute working directory. Use `select` with a `peer` event to wait for the machine to come online before looking for agents.

## Working with agents

### Inspect a run or branch off

- Open **What the model saw** on an inference to compare the actual request, usage, cache reads and writes with another turn. The transcript records what happened. The working `context.json` controls what the agent carries forward. The host doesn’t automatically trim it. An agent can edit the file, including adding an image for a vision model, or use `checkpoint` to summarize and retain commitments.
- To get a second opinion with fresh context, use `spawn`. To inherit history and working context through a committed entry, use `fork`. An agent can set `expect` on `bash`; an unexpected result marks a fork point. **Files stay live** in both cases. Use Git for a separate code branch.
- Select a sentence in a reply to open a **Side-Thread** while the original work continues. Send a useful result back by reference.
- Keep human operating instructions in `AGENTS.md` (up to 4,096 UTF-8 bytes). The host no longer loads `INVARIANTS.md`; old requests still show what they received. Move still-useful project procedures into documentation or, with human approval, `AGENTS.md`. Use [Direction](#direction) for judgment and findings.

### Change models or recover a full context

In an agent’s stack directory, edit `model.json`, for example `{"model":"openai/gpt-5.4-mini","effort":null}`. Check the profile’s `models.tsv` for usable IDs, context windows and prices. At the next turn the host adopts the choice or reports a rejected edit. The agent keeps its identity, mail and history.

The context estimate uses a compatible provider input count, including cache, when available. Edits or model changes can invalidate the estimate. Shortening a prompt may also lose a cached prefix.

If a provider rejects an oversized context, the same agent gets a small separate context and **up to eight billable inferences** to repair `context.json` with Bash and `introspect`. A valid edit resumes with new mail and subsequent events, without replaying previous tool calls. If repair fails or the replacement is rejected, the run stops. Inspect the rejection and repair in the record (`context_recoveries` in [SQL](#sql)).

### Answer a decision

An agent can use `elicit` for a one-way notice or a question. Only questions go to **Needs you**. Invite contributors, compare evidence or try an interactive proposal before submitting. Advice and suggested values aren’t approval. Check the question revision each person or agent answered; a later revision can ask something different.

## Direction

When a person has already settled a tradeoff, another agent shouldn’t need to ask the same question. When the evidence changes, it should be possible to tell *which part* of the answer to reconsider.

Open **Direction** in navigation or the command palette. Start with one recurring choice. You can write it yourself or draft a request for an agent to look for patterns in your project. Review the draft before sending. No project files are changed by saving a proposal.

- **Principles** rule out an otherwise reasonable alternative. State the tradeoff, an example, why the choice matters, and what would make you reconsider. Give distinct reasons their own evidence. Lower priority numbers come first; ties don’t settle a conflict.
- **Goals** describe an outcome independently of how you build it. Include a metric, dated baseline, target, milestone, guardrail with a limit, and measurement method. If the baseline is unknown, say so and measure it before claiming an improvement. A subsystem goal can name the exact parent goal it serves. Put provisional experiment targets in Research rather than silently changing an agreed target.
- **Research** tests a claim. Pin the applicable principles and goals in its reasons. Publish the cheapest check that could disprove it and the threshold that would change the choice. Revise the same research to report results. A matching earlier plan shows that the claim, test, threshold, measurement fields and governing references were on record before the finding was **published**, not proof of when someone ran the experiment. A retrospective is useful too.

### Follow one choice through

Suppose a settlement dashboard sometimes shows a negative balance that never existed. You could propose a principle: **When freshness conflicts with showing a real balance, prefer a slightly older committed snapshot.** The example it rules out: showing the last worker’s write while an earlier transfer is missing. Restrict this to the settlement project. A provisional activity monitor may make a different trade.

1. Review the proposal, sources and scope. **Adopt** the exact edition with a reason if you agree. Only a signed-in host owner can adopt, decline or retire. Changing a draft, citing a decision, asking for advice, or writing “adopt” in a result cannot alter what’s in effect.
2. Propose a goal: by the next release, zero impossible snapshots in the [120 replay cases](README.md#what-should-outlive-the-investigation), from 56 in the original experiment. Guardrail: zero wrong balances after recovery. Describe exactly how to enumerate the cuts and check both counts. Review it separately.
3. Start research from the goal. Could a more conservative restart position fix the display? First inspect the state after worker two finishes before worker one. **One** displayed balance outside the source snapshots kills the claim. Record what you observed separately from what you recommend. A task outcome or Idea can start a draft with the source already pinned.
4. For measurements, report the baseline, method, result and guardrail reading together. A principle can also rule out a design without a benchmark. **Adopt**, **adapt**, **reject** and **ask** are recommendations, never permission to act. A verdict needs a next step and an exact governing principle or goal. If you have facts but no basis for a recommendation, publish the findings alone.
5. Now change an input in a disposable project. A changed state value or revised decision question shows up against the exact reference that was cited. Follow it to compare the two versions. It’s a reason to inspect the argument, not an automatic reversal. Use a new proposal to amend a commitment. Declining preserves the previous one. When retiring a met goal, give the final reading and evidence. Old editions remain readable.

### What agents inherit

Directory scope covers that directory and descendants, resolved on the host. **Workspace** deliberately spans projects. A focused task also brings its recorded creation directory and configured execution workspace, including those of explicit parent tasks. Older tasks without a recorded origin don’t acquire a guessed one. Scope determines relevance, **not privacy**. The local record lives on the host. You can also share project editions through Git. Use a stable slug per project; scope and kind stay fixed. If different checkouts use the same slug the host can give the second a distinct local address without renaming it on disk.

At every normal inference the host supplies applicable owner-adopted and checkout principles and goals, in priority order, with exact references. This includes a fresh agent, a fork and a resumed conversation. Each commitment includes its reasons, reconsideration conditions and any measurement details. There is no separate Direction cutoff; the model’s context window still applies. Use `direction` to retrieve supporting evidence, history and research. Inspect **What the model saw** to check a past request. A later change won’t rewrite it, wake a sleeping agent by itself, cancel an in-flight action or grant new permissions. An independent reading can defer prior findings, but still receives applicable commitments and has ordinary workspace access.

Agents use the same `direction` operation in the model and CLI. From an agent shell:

```sh
apple-pi direction '{"action":"list","status":"active"}'
apple-pi direction '{"action":"list","kind":"inquiry","query":"balance"}'
```

Use `action:"read"` with a returned `ref` for reasons, linked work, history and notes. The generated `reference/host.md` has write examples. As with other [state references](#state), an agent can cite the exact goal in a task result, guard closure against a changed goal with `expected`, or explicitly wait for a change. The workspace keys `direction/{live,proposal,inquiry}/<slug>` belong to Direction. A bare state value is not evidence of adoption.

### Share Direction through Git

Try this with [Apple Pi’s own principle](PRINCIPLES.md). From a clean clone, open Direction. The working tree supplies the rule on the first inference, without a setup command. Edit its example in a text editor and refresh Direction. The example changes; the old revision still opens. No Apple Pi account or tool is needed to review a pull request.

- **Coming in.** The host looks up from the working directory and focused task roots to the nearest Git boundary or directory with `PRINCIPLES.md` or `GOALS.md`. It reconciles marked entries when preparing an inference and when you consult Direction. It doesn’t poll or wake agents for every keystroke. Branch changes, including uncommitted edits, count. Treat checkout guidance like `AGENTS.md`: it can shape work, but it is not an authenticated human decision. Research is available to consult, not automatically injected as instructions.
- **Going out.** Open the latest project-root principle, goal or research record as a local owner. Choose **Review Markdown…**, inspect the actual file and choose **Write file**. Nothing stages, commits or pushes. Local proposals, workspace guidance, conversation history and observations stay on the host. Share a parent or governing edition before the entry that cites it. Workspace-only citations are omitted, but **review the prose and URLs**: they can contain private information too. Saving a proposal, adopting it or publishing findings on the host does not silently publish them to your checkout.
- **Both changed.** The host compares the common version with each side. Independent edits can merge into a new local edition, ready to review for writing. Ambiguous changes keep the local edition in effect. Open **Resolve conflict…** to compare and choose **Keep local** or **Use file** for the record. You can also reconcile the text by hand. A different file or native revision after preview requires another review.
- **Missing or unreadable.** A missing shared entry stops guiding new requests in that checkout. It is not retired or erased. Restoring the file can bring it back. A malformed set (including unresolved Git conflicts) produces a warning and retains the previous snapshot rather than importing part. Fix the file and refresh. A state revision guard protects the recorded edition, not the presence or contents of a file outside the host.
- **History.** Git carries the shared text and its edits; Apple Pi carries the local decisions, evidence, links and request history. A `direction:slug` citation resolves locally when imported. Exports pin shared references to a digest of their content, not the local revision number. A checkout that hasn’t seen the pinned content retains the unavailable citation rather than claiming today’s version was the one tested. No Git history is fetched automatically.

The reader accepts regular UTF-8 files without links, up to 256 KiB each, 4 MiB combined, and up to 128 Markdown files among 4,096 directory entries in `docs/research`. Apple Pi writers serialize through `.apple-pi-direction.lock` and recheck the target before replacement. After a crash, inspect a leftover lock and remove it only after confirming the writer has exited. Don’t run another editor’s save concurrently with the final replacement.

#### Editing by hand

Write any number of principles in `PRINCIPLES.md` or goals in `GOALS.md`. For each inquiry write one `docs/research/<slug>.md`. The stable slug (1–64 lowercase letters, digits or hyphens, starting with a letter or digit) stays the same when you rename the title. Ordinary prose goes **outside** the paired comments. For example:

```markdown
# Principles

<!-- direction:inherent-by-default -->
## Make fundamental capabilities inherent

Give each new agent the project judgment it needs without an extra setup step.

**Priority:** 1

### What this rules out

An opt-in application for inheriting project judgment.

### Why

New agents cannot know what context they are missing.

### Reconsider when

The capability serves a specialized workflow or interferes with unrelated work.

**Source:** https://example.org/design
<!-- /direction -->
```

Start with the title and an unlabelled statement. Use `##` titles and `###` section headings in both collections; in individual research files use `#` and `##`. Leave the markers and headings at the left margin. Section bodies can span multiple paragraphs. Labels in bold are single lines. Use the names below exactly:

- Principles: **Priority:** (1–999, lower comes first), then section `What this rules out`.
- Goals: **Priority:**, optionally **Parent:** direction:slug, then sections `Metric`, `Baseline`, `Target`, `Milestone`, `Guardrail`, `Method`.
- Inquiries: sections `Test` and `Threshold`. For measurements use `Metric`, `Baseline`, `Target`, `Guardrail`, `Method`. Record `Result` and, for measurements, `Guardrail result`. Optionally add **Verdict:** adopt, adapt, reject or ask, with a `Next step` section and a governing principle or goal among your sources.
- All kinds: one or more pairs of `Why` and `Reconsider when`, each optionally followed by one **Source:** line per citation (public HTTPS URL without credentials, query parameters or fragments, or `direction:slug`, optionally pinned as `direction:slug@<64 lowercase hex digits>`).
- To retire a principle or goal, add `**Status:** retired` after its priority. Do not delete the file as a substitute for retirement.

Additional headings, HTML comments and bold field labels at the start of a line are reserved inside the markers. Prefix a literal such line with `\`. Surrounding blank lines are formatting; interior line breaks are content. A fenced example outside the markers is just documentation, not a live entry.

## Skills

Type `/` or browse the **Spellbook** to insert editable text into a draft. For example, try `/let-me-guess`. Only the message you send goes to the agent.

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

## Tasks

A task is optional. It gives work its own directory and `task.md` brief. Keep files beside the brief so participants can change without moving the work.

### Change status or control execution

The board and list start with **Open** tasks. Choose **Closed** at the top for finished work, or search across both.

On the task board, owners can drag a card to change its status or use its menu. On touch screens, drag by the grip next to the task number. Blocking asks for a reason and closing asks for an outcome. **In work** shows Ready tasks and Drafts with active runs. When the last run ends, the card returns to Ready or Draft even if agents remain joined. Moving a card cannot start an agent.

Open a task to see who needs you, what’s blocking progress and what came out of it. **Since your last visit** compares readings in this browser tab, not every intervening event. It links to changes like a failed run or a new dependency. The overview shows direct usage. Expand the activity charts, compare with subtasks, or open **Execution & budget** for controls. Pausing stops new admissions, cancelling execution also stops current work, and closing records an outcome without stopping execution.

A run or command stays charged to its task at dispatch even if the agent moves on. Concurrent run and command caps apply across the task tree. Spending and response targets are advisory. To wake at 80% of a spending target, use a `select` event like `{"task_budget":{"task":42,"dimension":"usd","threshold":0.8}}`. [Compare direct and subtree usage](#sql).

### Post to the channel or wake a peer

In **Channel**, write at the top and read newest first. A post goes to the agents joined at that moment. They see it as context at their next inference, not as a request. It won’t start a run or break a message wait. You can still post with nobody joined.

Mention a local agent with `@` to address them directly, even if they haven’t joined. Only the agents you address get a wake, subject to the usual execution controls. An agent already working sees the message at its next inference boundary; it doesn’t abort its current tool or model call. A mentioned participant gets one copy, not two.

In [TypeScript](#cli), route by explicit recipients, not `@` in tool text:

```ts
await pi.send({ task: 42, broadcast: true, message: "Replay finished." })
await pi.send({ task: 42, to: ["Ada"], wake: true, message: "Please review." })
```

The first post is passive. The second wakes Ada. Explicit `wake` applies to every recipient; don’t broadcast a wake meant for one peer.

## Codebase and Git

Choose an agent in the Codebase toolbar. The floating **π** composer now writes to that agent without moving the editor. Use the split button next to the name when you want to read the conversation alongside the code. Switching agents keeps each draft separate. If you pinned the composer to another agent, unanchor it first.

Select the lines in question, choose **Discuss in π** and ask, “What depends on this check?” You can also point at a region of an image, a line in command output or a hunk of a captured Git diff and attach it to a message. When you say “this,” the other participant gets a reference to the thing you meant, even if the working tree has moved on.

In a shared Codebase session, **Chat** is for the people in the session. Choosing an agent doesn’t share the session. Open the agent selector and choose **Loop … in** to review the scope of access and optionally draft a review request. Changing the selected agent doesn’t revoke access; use **Manage access** to remove it.

To ask about just a few lines without granting session access, select text in the synced draft and open **Shared agent chats**. Choose **Review selection** beside a writable chat, then **Draft in chat**. The split opens with the reviewed text, not a live link. You still choose whether to send.

## Canvas

Open **Canvas** from the rail or command palette. Start blank, use a template or import a canvas JSON file. Double-click to write, drag between shapes with **Connector**, and hold Space to pan. Select objects or press **C** and drag around a region. **Attach to chat** puts a PNG of that area and a link to the exact revision in a draft. Review the crop before sending: everything inside the rectangle is visible. Right-click → **Copy link** shares just the link. Open it to inspect the snapshot beside the conversation, then choose **Open live** to keep editing.

On a networked host, choose **Share** on a live canvas to invite specific machines or open it to the whole network. Others join from **Canvas → Sessions**. Participants can edit the entire live board, not its history or your other canvases. Changes save on the host. **Session** shows who’s present and lets you jump to their view, change access or end sharing. Leaving the board doesn’t end a hosted session. If two edits conflict, save your version as a copy or discard your unsaved edits.

In a shared board, hosts and guests can **Ask my agents** about a preview of selected objects, a rectangular crop or the whole board. Selected objects exclude overlapping neighbors; a crop includes everything visible in the rectangle. The review uses an image, not a live editing grant. Choose **Draft a note**, edit it, then **Add to canvas** to share it as an ordinary editable sticky.

Ask an agent to “draw this in Canvas” or “add a cache to the selected service.” Agents can discover the JSON workflow with `apple-pi controls canvas`, preview a checkout with `apple-pi preview-canvas board.json new.png` (Google Chrome), and explicitly publish against the checked-out revision. The host rejects invalid or stale writes. Canvas is shared across the workspace: a region is not a permission boundary. The title menu lets you browse earlier versions, make an editable copy, download JSON or archive the canvas. Archiving doesn't erase history.

## Browser and Terminal

Open **Browser** to watch an agent’s tab, take control, or give an agent control of yours. Browser tabs can share sign-ins. On the web, the host runs Chrome with a separate, persistent profile. A Linux server without a graphical session also needs Xvfb.

In **Terminal**, take over a running program, finish an interactive step and hand back the same session. Don’t treat shared sign-ins as permission to use an account.

## References

### Link a task to a pull request

Paste a standalone PR URL in the composer, or use **Attach commit** in Git. Open the reference to visit that location. Use the adjacent info button to copy the object’s address or inspect linked tasks and their sources. A review comment and the files tab can lead back to the same PR. A short hash or `jira:PI-7` alone doesn’t identify a unique destination.

In **Linked work**, an owner can connect a task to a reference. A `requires` link appears as **Required by** on the other task. It doesn’t change scheduling. A message citing a pull request doesn’t mean the task produced it, and neither tells you whether GitHub merged it. Use any relationship that says what you mean:

```ts
await pi.record({ from: "task:42", relation: "reproduces", to: "https://acme.atlassian.net/browse/PI-7" })
```

From an HTML app, query the same identities without a provider connection. This looks across all recorded links, not just ones attached to tasks:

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

## Ideas

Publish a paper in **Ideas** to preserve an explanation independently of a conversation. Cite a task in its sources and the task’s Details will lead back to the current paper. Share an unversioned reference such as `state:workspace/ideas/shade` to follow revisions, or cite an exact edition to pin what you read. Ideas are shared, not private drafts. A publication isn’t an instruction or approval.

### Find and discuss a paper

Press **f** in the library to search titles, authors, summaries and permanent slugs. Words can be in any order. Use the arrows to move, **Enter** to read and **Shift+Enter** on a paper to open it alongside the list. The library remembers your search and page while you read.

Jump to a numbered section from **In this edition** in the margin or from **Contents**, which stays with you in a narrow pane and includes figures and links. At the end of a section, **Add a note** leaves a shared note there. **Discuss** drafts a message about that section. **Branch** drafts a request for a separate reading with this edition as its parent. Neither draft is sent automatically.

For a more precise note, select text in a passage and choose **Add note**. Open the note below that passage to reply or bring the exchange into a draft. **Notes** lists all notes on that edition, including quotes the reader can’t place. Open **Editions** to find discussion on older versions or open one alongside the paper you’re reading.

**Invite a reader** lets the workspace owner start one agent to explore an edition. Choose an open question, write one, or leave it to the reader. Choose a reading depth or set custom response and spending targets. Review the message, model, directory and targets before starting. The agent has normal workspace access; its instructions and spending targets are advisory, not a sandbox or hard budget. Closing the page doesn’t stop it. Return to that edition to follow or stop the agent. Opening an idea never schedules work.

**Archive idea** in the paper’s actions removes it from the shared library, not from history. **Undo** reverses the move. Or open **Archived**, search there and choose **Restore idea**. Links, editions, notes and citations survive; restore the paper before revising it. Archiving is not a way to erase sensitive information or free its slug.

### Publish from a script

This [TypeScript](#cli) example creates a paper only if `shade` is unused:

```ts
const paper = await pi.idea({
  action: "publish", slug: "shade", expected: null,
  title: "Which walk is cooler?",
  markdown: "A shaded detour may save three minutes of direct sun. One long wait at an exposed crossing could erase that advantage.",
  questions: ["How long do pedestrians wait in the sun?"],
})
if (paper.applied && paper.ref) console.log(await pi.idea({ action: "read", ref: paper.ref }))
```

Use `pi.idea({ action: "list" })` to find active papers (50 by default). Pass `query`, `archived: true` for archived papers, `sort: "title"` for alphabetical order or `offset: page.nextOffset` to continue until `nextOffset` is null. Read an edition to see its history, notes and companion papers. To revise, publish the complete paper with `expected` set to the revision you read. To disagree independently, use a new slug, `expected: null` and the original edition’s exact reference as `parent`. For a short note use `record` with that reference as `subject`.

To archive or restore through `pi.idea`, pass the latest edition number as `expected` and the `archiveRevision` you read (possibly `null`). Reread on conflict.

For equations, write LaTeX math directly in Markdown. Use `\(x^2\)` or `$x^2$` inline, and `\[\int_0^1 x^2\,dx\]` or `$$…$$` on its own line. A fenced `math` block also works for longer equations. Apple Pi uses KaTeX locally, not a full LaTeX document compiler. Use backticks to show the source instead.

## Apps

**Apps** shows a gallery without running any apps. When you open a shared or agent app as a local owner, Apple Pi can save a WebP of its opening view. The preview may show real app data. It stays in your browser profile or the desktop’s private app history, separate from the workspace record. Up to 32 previews are kept per person. A new revision gets its own preview; otherwise the next open after seven days tries to refresh it. If capture fails, the gallery keeps the previous preview for that revision, a bundled example or an icon.

Open **Apps → App library** to browse [bundled apps](apps/). Search the library by name, subject or tool, such as `SQL` or `kubectl`. Use **↑** and **↓** to move through matches and **Enter** to see details. A host owner can add a copy to the shared home. Opening or refreshing the library updates unmodified copies to match this host’s bundle. Local edits and active setups stay in place. Updated apps keep their data and preferences, not permission to run: review the files and enable their workers again. Use the library’s removal instructions for a bundled app; deleting its page alone won’t necessarily stop automation.

**Add to navigation** in an app’s header or menu puts it on the far-left bar. You can also drag it there from Apps. Drag to reorder, or use **More** to move, edit or remove shortcuts, hide and reopen built-in destinations, or restore defaults. **Places** expands the labels. Pinning an app keeps it near the top of Apps instead. These navigation choices are personal to this workspace and browser or desktop profile; they don't grant permission or start work.

### Build a small app

A JSON app describes native components and how they use data. An HTML app can mix those components with its own JavaScript. Both can draw on the host’s records and put the result back into a conversation. Save this as `shared/apps/Blockers.html` inside your profile, then open it from **Apps**. It offers to draft a question about the lowest-numbered blocked task:

```html
<div id="blockers"></div>
<script>
  async function refresh() {
    const [task] = await applePi.sql(`
      SELECT id, title, blocked_reason FROM tasks
      WHERE status = 'blocked' ORDER BY id LIMIT 1`)
    const node = document.querySelector("#blockers")
    applePi.render(node, task ? {
      type: "Button",
      props: { label: `Draft a question about #${task.id}: ${task.title}` },
      on: { press: () => applePi.draft(
        `What would unblock #${task.id}? Recorded reason: ${task.blocked_reason}`,
        { refs: [`task:${task.id}`] }
      ) }
    } : { type: "Text", props: { text: "No blocked tasks." } })
  }
  refresh().then(() => applePi.onChange(refresh))
</script>
```

The page uses `applePi.sql` to read task data and `applePi.render` to draw a native button or a message. It refreshes when the workspace changes. Pressing the button puts a question and a task reference in the composer. **Only you send it.** Keep writes and other side effects out of `onChange`.

The running host writes its component reference and examples to `reference/views.md` and `reference/views/` in the profile. Validate JSON with `apple-pi check-view file.json` (`--inline` for a reply block). Use `apple-pi preview-view file.json new-directory` for an offline preview. HTML is shown as written; check it in a browser. See the [Studio example](examples/studio/) for a larger dashboard.

### Give an app a mark

An HTML app can supply its own monochrome icon in the sidebar, navigation and command palette. Use a named icon such as `<meta name="apple-pi-icon" content="activity">`, or draw a filled SVG path on a 24 × 24 canvas:

```html
<meta name="apple-pi-icon" content="path:M12 1 23 12 12 23 1 12Z M12 7 17 12 12 17 7 12Z">
```

Use only path data after `path:` (up to 4,096 characters, decimal coordinates). Overlapping shapes cut holes using the even-odd rule. The host supplies the color. No SVG markup, images, external requests or app execution are needed. **More → Edit** can override a navigation icon independently of the app.

### Work while the page is closed

A page is interactive. A worker wakes for a job and exits. A [service](#services) stays running. To try a worker, add this to the top of `Blockers.html`:

```html
<meta name="apple-pi-title" content="Task watch">
<meta name="apple-pi-icon" content="activity">
<script type="apple-pi-settings">
  {"schedule":{"weekdays":{"every":60},"weekends":null}}
</script>
<script type="apple-pi-worker" manual>
  const rows = await applePi.sql("SELECT id,title FROM tasks WHERE status='blocked' ORDER BY id")
  await applePi.app.state.set("blocked", rows)
  await applePi.app.setBadge({count: rows.length, label: `${rows.length} blocked tasks`})
</script>
<p id="saved">Waiting for the worker…</p>
<script>
  applePi.app.state.watch("blocked", rows => {
    if (rows) document.querySelector("#saved").textContent = rows.map(t => t.title).join(", ") || "Nothing blocked"
  })
</script>
```

As a host owner, open **More → App settings** or the gear on the app. Choose **Background worker**. Review the triggers, source and owner. **Enable worker** applies to this revision across the workspace, separately from opening the page. It can run ordinary commands as its owner and start billable work. Dependencies outside the app can change. Try **Run now**, then **Add to navigation**, close the page and check the badge. The host needs to be running, but no browser or model session does.

The example checks hourly on weekdays only. Change **Preferences → Weekends** to **Twice daily** and pick two times, or turn both schedules off to run only on demand. Choose **Work hours** for a different pace during part of the day. For example, `{"every":10,"from":"09:00","to":"17:00","outside":120}` checks every ten minutes from 09:00 through 16:50, then every two hours starting at 17:00 and restarting at midnight. Leave **Outside** blank to skip checks outside work hours. Times use the host’s time zone. Missed minutes and skipped clock times don’t run later; a repeated local time runs once. Changing the schedule drops pending ticks, not work in progress.

Use one inline worker script. Combine a schedule with these triggers, except `every`, which sets a periodic interval instead:

| Attribute | When it runs |
| --- | --- |
| `startup` | On enable and host startup. |
| `every="5m"` | Periodically, from `1m` to `30d`. Missed ticks coalesce. |
| `manual` | **Run now** or `await applePi.worker.run(data)`. Returns `{id}` after enqueue, not completion. |
| `file="data/input.json"` | File metadata changes, sampled once a second. Relative to the directory containing `apps/`. Transient changes can be missed. |
| `on='{"state":{"scope":"app","key":"input"}}'` | One local `select` filter with a host-managed cursor. Also supports `observation`, `link`, `task_result` and `run_completion`, e.g. `on='{"run_completion":{"outcome":"failure"}}'`. |

The script receives `event` with `id`, `type` and optional `data`. Use `applePi.worker.status()` for pending work and the latest 50 finished runs. Older runs are pruned as jobs finish or are cancelled. Starts from the last 15 minutes stay on the host for rate limiting until a later cleanup. Await all work. Each invocation gets fresh JavaScript, not Node or a hidden browser. Use the same nonvisual APIs as the page, including `applePi.run` for ordinary programs. No timers, DOM or open-ended response streams. See `reference/views/html.md` for limits. Each app runs one job at a time, up to four apps at once. More than 60 starts in 15 minutes pauses the worker.

Runs time out after ten minutes by default. For a longer job, set a limit on the worker script, e.g. `<script type="apple-pi-worker" manual timeout="1h">`. Use whole seconds, minutes or hours (`s`, `m`, `h`) from one minute to one hour. The limit starts when the job runs, not while it waits in the queue. Save progress during long jobs so a later run can pick up after an interruption.

**Pause** interrupts active work and keeps the queue. **Stop** cancels active and queued work without turning off future triggers. **Disable** does both and removes permission. **Stop all** pauses workers. Queued jobs survive a restart, but an interrupted invocation isn't retried automatically. Check the external result before repeating an action. Stopping a worker doesn't undo writes, stop an independent agent or close a terminal. Editing or removing the app invalidates its worker. A new revision needs a new review.

### Give an app settings

The host builds the form. Declare fields in the same `apple-pi-settings` script as the schedule. You can also declare fields without a schedule or worker:

```html
<script type="apple-pi-settings">
  {"fields":[{"key":"drafts","label":"Include drafts","type":"boolean","default":false}]}
</script>
<button id="settings">Preferences</button>
<script>
  document.querySelector("#settings").onclick = () => applePi.app.openSettings()
</script>
```

Pages and workers read `const {values, schedule} = await applePi.app.settings()`. Only owners can save. Values apply across the workspace, persist across app edits and aren’t for secrets. Editing preferences neither changes source nor grants worker permission. See `reference/views/html.md` for text, integer and choice fields, schedules and limits.

### Keep state and publish a sidebar

`await applePi.app.identity()` returns the host's `appId`, path, revision and optional task. The same filename in the same home keeps its identity across edits and even removal and reinstallation. A rename or different home is a new identity. Shared app data is **workspace history**, not a place for credentials. A new revision can read previous data. Don't use an old app's filename if you want a fresh start.

`applePi.app.state` uses the transactional state ledger. `get(key)` returns `undefined` for absence; `read(key)` also gives the revision. Use `set(key, value, expected)` or `remove(key, expected)` for a guarded change, `null` for expected absence, or omit the guard. `transaction([{key, value, expected}, …])` checks all guards together. A mismatch throws with status 409. `watch` delivers the initial value and subsequent changes; call its return value to unsubscribe. Use `setBadge(null)` on `applePi.app` to clear a badge.

For optional navigation, give the host text and counts, not shell HTML. Call again to replace the list, or call the returned function to remove it. Keep controls in the page when the persistent sidebar isn't visible:

```js
const clear = applePi.app.sidebar({
  selected: "inbox",
  sections: [{title: "Queues", items: [
    {id: "inbox", label: "Inbox", count: 4}, {id: "done", label: "Reviewed"}
  ]}]
}, id => showQueue(id), visible => { tabs.hidden = visible })
```

Use the schedule for external reads and a file or event trigger for local changes. [Activity Factory](apps/activity-factory/) checks approved workspace collectors more often during work hours, but routes local entries and handoffs as soon as they arrive. Its team runs until paused. [GitHub Reviews](apps/github-reviews/) uses the same preferences and clock for an incremental queue. When upgrading either app from a service, stop the old service before refreshing the library.

### Go from a commit to a conversation

In a Git project, save this as `shared/apps/Inspect.html`. Choose a commit in the project’s history and **Share commit with app**. The app opens a dialog with a suggested command for a terminal and a question you can send to an agent. Both refer to the same commit, even if the branch moves.

```html
<div id="history"></div>
<script>
  applePi.render(document.querySelector("#history"), {
    type: "GitHistory", props: { revision: "HEAD" }, on: { press: inspect }
  })
  function inspect(sha) {
    const body = document.createElement("div")
    const ask = document.createElement("button")
    ask.textContent = "Draft a question"
    ask.onclick = () => applePi.draft("What could break after this change?", {
      refs: [`git:${sha}`]
    })
    applePi.modal({ title: `Inspect ${sha.slice(0, 8)}`, body, footer: ask })
    applePi.render(body, { type: "Terminal", props: { input: `git show --stat ${sha}` } })
  }
</script>
```

`Terminal` opens the host’s interactive terminal. Pick a session in that repository or start one. A suggestion doesn’t type or press Enter for you. **Take control** makes the host’s stream private to your view, but the program running in that terminal still receives what you type.

To drive an interactive program from JavaScript, use `applePi.terminal` instead. The app can create a session, send input and read its screen. For example, in a button handler:

```js
const { id } = await applePi.terminal({ input: "python3 -q\n" })
await applePi.terminal({ id, input: "6 * 7\n" })
applePi.render(node, { type: "Terminal", props: { id } })
```

Read a snapshot with `await applePi.terminal({ id })`. A write doesn’t wait for a result. Only the same app revision can drive this session through that API, and not while you have control. Closing the page leaves it running. Use `await applePi.terminal({ id, close: true })` or end it in **Terminals**.

To choose an existing agent from a click in an HTML app, use `const agent = await applePi.pickAgent({ label: "Choose a reviewer" })`. It returns `{ id, name }` or `null` on cancellation. Pass `selected: agent.id` to highlight a previous choice. Picking doesn’t create, message or wake anyone. As in [Activity Factory](apps/activity-factory/), save the ID, not the reusable name, and check availability before assigning work.

To attach evidence from an HTML app, use `applePi.attach(ref)` for an existing reference. When the recipient may not have the data, offer a text snapshot from a click:

```js
const attachment = { name: "review-42.txt", text: `Review #42 · head ${sha}` }
summary.onclick = () => applePi.attach({ ...attachment, text: `${attachment.text}\n\n${description}` })
diff.onclick = () => applePi.patch({ files, attachment })
```

The human previews the text before uploading it to the host. Confirmation adds a removable file to the existing composer, without sending or addressing the message. `await applePi.attach({name, text})` returns whether it was added. Give a `.txt` filename of at most 120 characters and nonempty text up to 10 MiB. For a diff, the optional `attachment` is a header: the file and line menus append the chosen patch or excerpt to it.

For remote changes, use `await applePi.patch({title, files, review:true})` from a click. Each file supplies `path`, `status`, `additions`, `deletions` and `patch` (raw `@@` hunks or `null`). The native file tree, hunk navigation and split view fill the window. The app gets a range only when you choose **Review selection**. No checkout is required. Use `applePi.render(node, {type:"Markdown", props:{text, external:true}})` for discussion with chat formatting and no active embeds, image requests or workspace references.

Use `applePi.menu` to share actions between right-click and a visible **…** button. Name the object under the pointer, not an unrelated selection. Keep the browser menu for editable fields, links and highlighted text. For example, with two sibling buttons:

```js
function actions(event) {
  applePi.menu(event, {
    label: file.path,
    items: [
      { label: "View diff", run: () => applePi.patch({ files, file: file.path }) },
      { label: "Draft a question", separate: true, run: () => applePi.draft(`What changed in ${file.path}?`) }
    ]
  })
}
row.oncontextmenu = more.onclick = actions
row.onkeydown = event => {
  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) actions(event)
}
```

Call it directly in the event handler. For delegated events, pass `target` alongside `items` so Escape can return focus there. The menu stays in the app; opening it runs no action.

JSON apps can bind `GitHistory` or `GitRefs` to a selected commit and feed it to `GitCompare`. Use `GitWorkspace` to open the full Git interface, `GitPatch` for supplied changes such as a pull request, and `Modal` to show any group of components on demand.

### Call the host from an HTML app

For a host operation, call the tool directly. This button starts a reviewer and shows the agent inside the app. It can spend money, so the example waits for a click and prevents a second launch while the first is pending.

```html
<button id="start">Review staged changes</button>
<div id="review" aria-live="polite"></div>
<script>
  const start = document.querySelector("#start")
  const review = document.querySelector("#review")
  start.onclick = async () => {
    start.disabled = true
    try {
      const agent = await applePi.tools.spawn({ message: "Review the staged changes. Report risks with file and line." })
      applePi.render(review, { type: "Agent", props: { name: agent.name } })
    } catch (error) {
      review.textContent = error.message
      start.disabled = false
    }
  }
</script>
```

Use `await applePi.tools.list()` and `await applePi.controls.list()` to see this host’s schemas and caller scopes. For example, `await applePi.controls.network()` reads network health. Discovery includes human-only controls, but the app gets methods only for controls available to agents. Calls use the same parameters and results as the CLI. HTTP errors throw with `status` and `body`; check results like `applied` or individual delivery receipts too.

To try a workspace read, add [API Explorer](apps/api-explorer/) from the App library. Choose a read, set parameters, **Run** it and **Copy JS** to take the call into your own page. The app uses the same client as the native interface. The host supplies names, descriptions, paths and parameter schemas through `await applePi.api.list()` or `GET /api/endpoints`. Here’s a complete app that reads the previous week’s costs:

```html
<p id="cost">Reading usage…</p>
<script type="module">
  const output = document.querySelector("#cost")
  try {
    const { total } = await applePi.api.usageHistory({ period: "7d" })
    output.textContent = `$${total.cost.toFixed(2)} recorded over 7 days · ${total.responses} responses`
  } catch (error) {
    output.textContent = error.message
  }
</script>
```

JSON reads return the data directly. `applePi.api.taskMessages({ task: 42 })` returns an array; add `limit: 20` for a page with `rows` and `more`. Git and Codebase use the app owner’s working directory unless you pass an absolute `root`. Files and streams, including `applePi.api.events()`, return a `Response` so you can read incrementally and cancel. For a dashboard, `applePi.state()` and `applePi.onChange()` reuse the workspace’s live connection.

For raw host endpoints, use `applePi.fetch`. It returns a browser `Response`, including on HTTP errors:

```js
const response = await applePi.fetch("/api/decisions?status=pending")
if (!response.ok) throw new Error(await response.text())
const pending = await response.json()
```

Use `/api/` paths in this workspace. You can POST JSON, read binary files or consume streams such as `/api/events`. Pass `{ signal }` from an `AbortController` to fetch or as the second argument to a tool. Cancellation doesn’t undo work already committed. You don’t need a token, and the frame doesn’t get your browser credentials.

The host runs calls as the app’s owner: its agent, its task’s creator, or the workspace for a shared app or a task you created. **Actions** governs proposals made as you, not calls made as the owner. Use `applePi.draft` to let someone edit and send a message themselves. For the complete API and editor types see `reference/views/html.md`, `reference/views/api.md` and `reference/views/apple-pi.d.ts` in the host’s state directory.

### Call an ordinary program

An HTML app can use any language through `applePi.run`. For example, from `apps/Map.html`:

```js
const route = await applePi.run('python3 route.py "$1"', [city], { stops })
```

`route.py` lives beside the `apps/` directory. It receives the city as one argument and the optional input as JSON on stdin. It can call the full `apple-pi` CLI. Print JSON or text to stdout; a nonzero exit rejects the call with the end of stderr. Keep the command fixed and pass data separately. No registration or special file layout is needed for the script.

### Trust, drafts and history

For an HTML app or a JSON app with commands, choose **Open once** or **Trust & open**. Trust remembers that revision, its owner and your action setting on this host. Host calls and commands can start agents and change files as the app’s owner either way. **Actions** separately controls whether proposals wait in the composer or can run as you. The header lets you change either choice.

Choose **Improve** to describe a change and ask an agent to prepare a draft. The agent gets a separate copy, not a separate security boundary: it still has its usual workspace access. Keep using the app, then return to **Improve** to compare the source and any offline screenshots. **Apply draft** replaces the file for everyone. You can discard it instead. A changed original or a changed proposal blocks applying the old comparison.

**History** lets an owner compare and restore saved source without running it. Applying or restoring clears saved trust, not earlier actions, permissions or external data. The host keeps up to 30 distinct versions or 32 MiB per path and owner (8 MiB per file), starting with the first version it observes. Fast external edits can be missed. Back up the stopped host’s state directory, including `workspace.db.apps` and any outstanding draft directories. Your browser’s comparison baseline is separate.

In **Apps**, use **…** to forget trust without opening the file. You can also move a shared or agent-owned app to **Deleted** for everyone. Undo now or restore it later without overwriting a replacement. Restoring brings the file back, not automatic opening. Task apps stay with their tasks.

## Services

Put non-hidden executables directly in `services/` beside `apps/` in an agent’s stack directory, a task directory or the shared home. **A new executable can run immediately.** An agent’s services run as that agent; a task’s run as its creator while the task is open. Shared services run as the workspace, independently of agent lifetimes.

In the [activity inbox](examples/activity/), collectors save notifications and print counts. Stdout lines wake the owning agent in batches. A shared service wakes nobody. To try the example without accounts or a running host, follow its temporary-directory instructions.

Removing or changing an executable, holding its owner or retiring the owner cancels the service. A finished service waits for a new revision or host restart. A crash or cancellation can require human approval before restart. To stop a service by moving it, move it **out of** `services/`; renaming it to another executable there can start it again.

## CLI

Start, pair or set up a network from your login shell. The following commands use an **agent identity**. In agent shells `apple-pi` is the running host’s full CLI, first on `PATH`. If you replace `PATH`, use `"$APPLE_PI_CLI"`. Your login shell is unchanged. Read `reference/host.md` in the profile for details matching your running host.

### Discover tools and controls

Pass one JSON object as an argument or on stdin. The CLI prints JSON.

| What you need | Discover | Call from an agent shell | HTTP |
| --- | --- | --- | --- |
| A tool shared with the model | `apple-pi tools [NAME]` | `apple-pi peers '{"writable":true}'` | `/api/tools` |
| A built-in host control | `apple-pi controls [NAME]` | `apple-pi control network '{}'` | `/api/controls` |

Tools use the model’s names and arguments. `bash`, `pipe`, `terminal`, `checkpoint`, `yield` and `exit` are model-only. A model’s `select` can sleep across a host restart; shell commands can’t. A script’s `select` blocks just that call without consuming mail or replacing the model’s wait.

Controls administer the host. Discovery doesn’t grant permission. An agent can check network health or work on a shared Codebase draft through `code_room` when granted access. Only humans can change attentiveness or answer human decisions.

`apple-pi tools agent_control` describes stop and retire. For example, `apple-pi agent_control '{"action":"stop","names":["Scout"]}'` holds Scout and its descendants. An agent can act only on agents it started directly or indirectly. Detached branches are skipped unless named. Retiring agents at rest permanently removes their directories, not their records.

For HTTP, use `$APPLE_PI_URL` with `Authorization: Bearer $APPLE_PI_TOKEN` and `Accept: application/json`. Keep tokens out of logs. `GET` the listed path to discover names; `POST` JSON to the path plus `/<name>` to call one.

### Run TypeScript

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

## SQL

Use `introspect` for one read-only SQLite query. Discover views through `sqlite_schema` and columns with `PRAGMA table_info`. Bind values to `?` with `params` rather than interpolating them.

### What are agents waiting for?

Save this as `waits.sql`:

```sql
SELECT p.name, w.event
FROM process_status AS p
JOIN select_wait_nodes AS w USING (trajectory_id)
WHERE w.kind NOT IN ('any', 'all')
ORDER BY p.name, w.path;
```

In an agent shell with `jq`:

```bash
jq -Rs '{query: .}' waits.sql | apple-pi introspect | jq -r '.rows[] | @tsv'
```

Each line is one condition of an active wait. Include the `any` and `all` rows to see how conditions combine. This query doesn’t wake anyone.

### What did a task cost?

```sql
SELECT t.title, u.scope, u.usd, u.responses, u.unknown_cost
FROM tasks AS t JOIN task_usage AS u ON u.task_id = t.id
WHERE t.id = ?;
```

Bind a task ID. `direct` counts work assigned to this task at dispatch; `subtree` already includes it, so don't add the rows together. Joining or leaving a task later doesn't rewrite the bill. `task_budget_members` and `task_budget_readings` show which limits apply. These are ordinary views: join them to your own query or inspect their definitions in `sqlite_schema`.

## State

Use `state` to share a JSON value without creating a task. Scopes `workspace`, `task:42` and `agent:<local UUID>` are shared, not private. JSON `null` is a value; `remove: true` deletes a key. A `transaction` can write several keys atomically.

### Reject a stale result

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

The first line prints `false` and the conflicting reference. No passing result was published. The second still prints `A`. `expected` checks that the build hasn’t changed at the instant of the write. `refs` would have recorded which build passed. Those are independent choices: it can be useful to keep a test result even if another build is ready.

This example leaves build B in a unique workspace key. For a single target, `expected: null` requires absence; a revision number requires that exact version. For multiple inputs, pass an array of pins as above. A decision revision checks the question, not approval. Guards don’t cover external effects.

### Wait for an input to change

Use `select` to wait on a key or for a deterministic read-only query to return a row. To find a changed input among explicit citations:

```sql
SELECT input, current FROM work_citations JOIN state_revisions ON input = ref
WHERE source = ? AND advanced
```

Bind the exact reference of the work as `params: [ref]` in a `query` event. A match tells you which input changed, not whether it matters.

## MCP

[Model Context Protocol](https://modelcontextprotocol.io/) connections stay open across Bash commands, programs and agents. If an existing CLI or `curl` does the job, you don’t need a server.

**Enable only servers and accounts you trust.** Eligible agents, including background agents, share sessions and permissions. Project selection controls the host’s MCP interface, not OS access. Disconnect ends the current session; disable the entry to prevent reconnection. Don’t put secrets in descriptions, URLs or arguments.

### Configure and approve a server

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

**Review project entries in their source file, then approve them in Settings → Connections.** Approval is tied to the server definition; changing it requires fresh approval. Personal entries are enabled unless marked `"enabled": false`. Project files resolve in the agent’s exact working directory. Later sources take precedence: personal Pi, project `.mcp.json`, project `.pi/mcp.json`, then the Apple Pi profile. A project entry containing only `"enabled": false` hides a personal server of the same name. Use **Refresh** after editing files.

**Add server** creates an entry under `mcpServers` in `~/.apple-pi/mcp.json` (or `$APPLE_PI_STATE_DIR/mcp.json`). Editor metadata lives beside the map. Apple Pi doesn’t rewrite Pi or project files. **Connect** to test a server and **Inspect** to browse its capabilities.

### Transport and authentication

- **Streamable HTTP:** HTTPS or loopback HTTP. Use headers, a named bearer-token variable, or OAuth. Apple Pi registers dynamically by default. For a pre-registered public client, set `oauth.clientId` in the Pi file. Use `oauth.callbackUrl` for a registered HTTP loopback address (for example, `http://localhost:3118/callback`) or `oauth.callbackPort` to pin just the port. For a plain URL, a 401 challenge offers sign-in. Open the link on the host computer (or the initiating computer for a [remote workspace](#configure-a-headless-peer)), consent, then check sign-in. Sign out deletes the saved credentials locally; revoke the grant at the service to invalidate it there.
- **Local command (stdio):** use an executable and an argument array, not a shell command. In Pi files, relative `cwd` values resolve against the agent’s working directory. Commands receive a minimal environment plus configured variables. Both `env` and `headers` support `${VAR}` references. Shell substitutions (`!command`), provider-token auth, other OAuth fields (including `clientSecret`), legacy SSE and forced stateless protocol revisions aren’t supported.

### Discover and call tools

No description is required. Apple Pi learns `serverInfo.description` and a one-line hint from the server’s optional `instructions` during initialization. It skips redundant hints and appends any configured `description`. The index caches only short summaries, not full instructions or tool schemas. Server text is untrusted guidance, not workspace policy. If there’s no summary, the name still appears. On first use an agent may initialize enabled servers to learn their descriptions. It waits at most one second for discovery; slower results appear on later turns.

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

## Everystate

[Everystate](https://github.com/mattzcarey/everystate) is on the agent’s Bash path. `npm ci` installs the pinned checker in a source checkout; the standalone CLI and desktop app embed the binary. No Java or separate engine setup. From a checkout outside the agent shell, use `./node_modules/.bin/everystate`.

### Reproduce a lost wake-up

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

This result is about a finite model. Check that the implementation actually takes the steps you modeled.

## Troubleshooting

| Symptom | Check first |
| --- | --- |
| The browser didn’t open, or the sign-in link was used | Look for an unused private link in the launching terminal. For a new view, run `apple-pi` with the same profile. Don’t share links or paste them into issue reports. |
| Changing directories didn’t change the workspace | A profile spans projects. Check the agent’s working directory. Use [a separate profile](#start-a-host) for a separate workspace. |
| A different model or host version is still running | A second launch can attach to the existing host. Check `apple-pi --version` for the CLI, then finish work before restarting the host with the intended model and credentials. |
| Work continued after closing a tab or task | Closing doesn’t cancel execution. Inspect [Tasks](#tasks), [Supervisor](#supervisor) and [Services](#services). Check the launching terminal before stopping the whole host. |
| A phone can’t reconnect | Check that the host is awake, the VPN route and port are reachable and the address hasn’t changed. [Retry a saved listener or pair again](android/README.md#private-ip-without-certificate-setup). |
| A peer is missing | Compare `apple-pi network check` (next start) with `apple-pi control network '{}'` in an agent shell (live host). Verify profile, SSH alias and relay. |
| An agent can’t find a Skill or MCP server | Check the agent’s directory. [Skills](#skills) walk up to the Git root; project [MCP](#mcp) entries use the exact directory and require approval. |
| A call timed out after a write | Check the resulting record or remote service **before retrying**. Disconnecting is not a rollback. |
