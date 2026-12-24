# An activity inbox for one agent

A collector saves notification revisions to SQLite and prints a **count** on stdout. Apple Pi wakes the agent that owns the service. The agent can review the queue; the human can browse the same inbox in a read-only view. Neither reading nor recording a review marks anything read upstream or creates work.

## Try it without accounts

From this directory with Node.js 26+ and `jq`, install into a temporary directory **outside** Apple Pi. The installer creates files, not a host. No service runs here.

```sh
demo=$(mktemp -d)
jq --arg file "$demo/inbox.sqlite" '.inbox = $file' config.example.json > "$demo/config.json"
node install.ts "$demo/config.json" "$demo" 1
apple-pi check-view "$demo/instruments/activity.json"
node view-data.ts "$demo/config.json"
node review-queue.ts "$demo/inbox.sqlite" list 10
```

Expect an empty page and `[]`. Inspect `services/inbox-retention` under `$demo`, then remove the temporary directory.

## Install for real

Use a private config with an absolute inbox path in an existing private directory. Review [the source settings](config.ts) and [collector](collect.ts) before enabling any account. `sources` accepts `github`, `slack` and `atlassian`. Use only explicitly authorized accounts, scopes and time windows; `approvedUntil` enforces a deadline, not consent. Excerpts and review notes may contain private, untrusted text.

```sh
node install.ts /absolute/config.json /absolute/agent-stack-directory 42
```

Replace `42` with the routing task ID. The stack directory contains the owning agent’s `context.json`; it is **not** the project directory. The host can start services immediately. Keep Node, this checkout and the config in place: the generated files reference them by absolute path. The hourly retention service deletes items and reviews 30 days after receipt while running. Remove the installed files printed by the installer to stop services and remove the view; the database remains. The installer refuses to overwrite existing files. Reinstall older views that omit the tab argument: `view-data.ts` now defaults to the inbox only.

On wake, use `review-queue.ts` as above. Its `record` command takes one JSON argument with the row’s `source_key`, `event_id`, `revision`, a `disposition` (`pass`, `consider` or `ask`) and a `note`. **Related work** shows task links recorded separately, for example `apple-pi record '{"from":"task:42","relation":"routes-to","to":"task:57"}'` in an agent shell. It does not infer links from reviews.
