# Your first Apple Pi session

Does a passing `npm run check` mean the links in a guide work? Ask an agent to investigate in Apple Pi’s own repository, then check its answer against the code.

## Trust and limits

**Agents run as your OS user.** They can read credentials, change files, start processes and use the network. A fresh checkout makes changes easier to spot; it doesn’t isolate the agent. Choose a trusted project whose contents you can share with the model provider. Model requests can cost money. [More on access and stopping work](workspace-reference.md#trust-and-limits).

## Install the CLI

Choose [Homebrew or a standalone download](releases.md#homebrew), or use npm or Bun with Node 26 or newer, Bash and a browser. The commands below allow build scripts to run for Apple Pi and its dependencies. Choose one installer.

```sh runnable
node --version
# npm
pkg=https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
npm install -g --allow-scripts="$pkg" --allow-scripts=esbuild \
  --allow-scripts=node-pty --allow-scripts=protobufjs "$pkg"
```

Or with Bun:

```sh runnable
bun add -g --trust https://codeload.github.com/z3z1ma/apple-pi/tar.gz/main
```

Run `apple-pi --version` to check the installation.

Get a fresh checkout for the investigation, or use an existing copy:

```sh runnable
git clone https://github.com/z3z1ma/apple-pi.git
cd apple-pi
```

No project dependencies are needed for the investigation. For a [source install](#source-checkout), skip the global CLI.

## Choose a model and start

**Already using Pi?** If you have a default provider and model in `~/.pi/agent/settings.json` and valid credentials, run `apple-pi`. The host reads Pi’s `~/.pi/agent/auth.json` and provider environment variables.

**Starting without Pi?** You don’t need the Pi CLI. For example, with an [OpenAI API key](https://platform.openai.com/api-keys) and access to `gpt-5.4-mini`, run this in Bash. Paste the key at the hidden prompt and press Enter.

```bash runnable
(
  read -rs -p 'OpenAI API key: ' OPENAI_API_KEY; echo
  export OPENAI_API_KEY
  APPLE_PI_MODEL=openai/gpt-5.4-mini apple-pi
)
```

Repeat the block on each launch. For another provider, change both the key variable and the `provider/id`. A key alone doesn’t select a model. See [startup configuration](cli-reference.md#startup-configuration) or [Claude subscription models](#claude-subscription-models).

**Adding or renewing a provider?** Once the host is running, open **Settings → Model providers** as a host owner. Choose a provider, then follow Pi’s sign-in prompts or enter an API key. Pi saves the credential in `~/.pi/agent/auth.json`, replacing any saved credential for that provider. This affects other apps using the same Pi profile. Reopen the model picker to select a newly available model. Signing in doesn’t switch existing agents or change the startup model.

**Browser sign-in is separate.** Check the model and state directory printed in the terminal. Leave that terminal running. The host opens a private, single-use sign-in link. Press Enter in the terminal for a fresh link if needed.

You land in Nucleus. Click an agent’s shape. **Turn** opens while they’re working; otherwise you’ll see **Results**. Use `[` and `]` to switch tabs, ← and → to page through answers, and **Input** to see what started the turn. Choose **Details** for their task, team and lifetime usage or **Open conversation** for the exchange. Press `/` or choose **Show composer** to write. Press **Esc** to return to the map. **Needs you** takes you to a request you can act on.

Local owners can choose **Supervisor** in the reader for an independent investigation of that agent. The crystal at the bottom right opens workspace reports. Open [Supervisor](workspace-reference.md#understanding) in the rail to see what it checked, what it told agents and what it cost, or to request a review. Reading a report doesn’t request another one.

Supervisor is one background agent for this installation. It reviews work automatically, even with the browser closed. It can read conversations, run **real Bash commands as your OS user**, wake agents and start billable work. It isn’t sandboxed. Use a trusted environment. **Stop all** pauses Supervisor as well as stopping agents across the host.

## Your first assignment

In an empty workspace, choose **Start an agent**. If you already have agents, type `@` in the composer and select **A new agent**. Check the directory beside the new agent, paste this question and choose **Start a new agent**:

> I’m reviewing a change to a Markdown guide. Someone ran `npm run check` and it passed. Would that catch a link to a missing section in another local Markdown file? Trace the scripts to the code that checks links. Show the commands you used, cite the relevant files and lines, and recommend the smallest check for this change. Don’t edit files, install anything or run the project scripts.

Select the agent’s name in the sidebar. Its record shows the commands and their output alongside the reply. If it asks a question, open **Needs you** to answer it.

### Check the answer

Look for two pieces of evidence. You can also open **Codebase** and inspect the files yourself:

1. In [`package.json`](../package.json), `check` calls `check:types`, which runs `tsc`. A passing type check tells you nothing about a Markdown heading.
2. `check:docs` runs [`scripts/check-docs.mjs`](../scripts/check-docs.mjs). Its `linkTarget` function checks the fragment against the destination document’s headings and explicit anchors. So `npm run check:docs` is the targeted check here. Reading the script doesn’t show whether the current guide passes it.

Try a follow-up in that agent’s conversation:

> Would the same check catch a broken link to an external website? Show me the line that decides this.

Compare the citation with the early return in `linkTarget`. It skips external URLs, so even the targeted check won’t catch a dead website.

## Stop and come back

Closing the tab leaves the host running. **Stop all** holds agents across the host, including those in other projects, but leaves terminals open. To shut down the host and its supervised work, press Ctrl-C in the terminal that started it. Neither action undoes file changes or external effects.

Run `apple-pi` again with the same profile and model configuration to revisit the record. The default profile, `~/.apple-pi`, is shared across projects. Starting in another folder doesn’t move existing agents.

## If startup fails

| Symptom | What to check |
|---|---|
| `apple-pi: command not found` | Check that `$(npm prefix -g)/bin` is on your shell’s `PATH`. |
| `Apple Pi runtime is missing` | Reinstall with lifecycle scripts enabled. Check the install log for a failed build. |
| `Model … is not usable` | Match `APPLE_PI_MODEL` to a model in Pi’s catalog. Export the named key in the shell starting the host. If the first request fails, check provider access and billing too. |
| You see an existing host PID instead of the model you chose | You attached to a running host. Its environment still applies. Use a [separate profile](cli-reference.md#state-and-compatibility) or restart the owner when it’s safe to interrupt its work. |

## Source checkout

Instead of installing globally, run `npm install` from the repository root. With the same credentials and model selection as above, use `npm start` in place of `apple-pi`. This builds the UI and starts the host in the checkout.

## Claude subscription models

With Claude Code installed, run `claude auth login`, then start the Node distribution with `APPLE_PI_MODEL=claude-bridge/claude-opus-5-5 apple-pi`. The [bridge](https://github.com/elidickinson/pi-claude-bridge) checks Claude Code’s login and reads `~/.pi/agent/claude-bridge.json`. No separate Pi OAuth login is required.

Claude Code may keep transcripts and run user hooks outside Apple Pi’s command record. Plan limits and extra usage charges can apply even if the catalog shows zero cost. The compiled native and desktop builds don’t support this provider.

---

[Field guide](README.md) · Next: [review a patch beside an agent](composable-workspace.md)
