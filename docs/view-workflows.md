# Build a view and a local extension

These examples need only a running workspace and a trusted local shell, no project, provider feed or external credentials. They are intentionally small. Use a disposable task or trajectory, and inspect files before publishing them: a view's `run` sources and executable extensions have their owner's command authority.

The generated references are under the running host's state directory (normally `.apple-pi/`): `reference/views.md` for view schemas and the checker command, `reference/views/html.md` for HTML, and `reference/host.md` for HTTP operations and extensions. The host generates these at startup from its installed build.

## 1. A decision view

Create a task, leaving it open (draft or ready). Obtain its actual directory from the task record; don't guess the state path or task ID. Save the following as `instruments/first-decision.json` in that directory, creating `instruments/` if needed:

```json
{
  "root": "page",
  "elements": {
    "page": {
      "type": "Stack",
      "props": {},
      "children": ["intro", "decision"]
    },
    "intro": {
      "type": "Text",
      "props": { "text": "A small local view. No commands run." }
    },
    "decision": {
      "type": "Choice",
      "props": {
        "question": "Is this view useful?",
        "options": [
          { "id": "yes", "label": "Yes" },
          { "id": "later", "label": "Not yet" }
        ]
      },
      "on": { "select": { "action": "choose" } }
    }
  }
}
```

Before showing it, use the checker command in your generated `reference/views.md`. For the standalone native CLI that is `apple-pi check-view <file>`; for a source checkout, run `node src/instruments/check.ts <file>` from the checkout (the installed Node build has its own generated script path). Use `--inline` when checking the JSON of a fenced `view` block in a reply. A successful check validates the spec, not its runtime data commands or rendering; offline it cannot resolve `view:` open targets. HTML is shown as written, not validated by this checker.

Open the task and select **first-decision**. A human can click one of the options: the host records the choice and delivers it to task participants without waking them. The question appears in Needs You while unanswered. The same JSON saved under a trajectory's `instruments/` appears in workspace navigation and its choice reaches the trajectory owner. A fenced `view` block in a reply works too: it cannot use live components or data sources.

## 2. A service that prints once

Use a trajectory that you intend to wake. Get its actual home directory (the directory containing its `context.json`), not its working directory. Set `HOME_DIR` in your shell to that absolute path. The same directory is the working directory of a service installed there. While testing, the trajectory must not be held or retired.

```sh runnable
mkdir -p "$HOME_DIR/services"
cat > "$HOME_DIR/services/local-hello" <<'SH'
#!/bin/sh
printf '%s\n' 'Local service finished.'
SH
chmod +x "$HOME_DIR/services/local-hello"
```

The host discovers the executable and starts it; its one stdout line wakes the owner, as a monitor would. Inspect Commands for the completed command and its output. The service exits successfully and will not run again until its file contents change or the host restarts. This is not a daemon supervisor. There are no data writes or external calls. Remove `services/local-hello` when done. A service under the shared home would run as the workspace and wake nobody; at startup, never-run workspace-owned revisions and services after crash/restore wait for a human decision in Needs You. Publishing an executable on an already running host can execute it immediately.

## 3. A local operation, called on demand

In the same trajectory home, install an operation which accepts an empty JSON object and returns a string. Unlike a service it runs only when called. Use an unused name (the first registered extension with a name wins):

```sh runnable
mkdir -p "$HOME_DIR/operations"
cat > "$HOME_DIR/operations/local-check" <<'SH'
#!/bin/sh
# Check that a local operation can run.
input=$(cat)
if [ "$input" != '{}' ]; then
  printf '%s\n' 'Expected an empty JSON object.' >&2
  exit 2
fi
printf '%s\n' 'Local check OK.'
SH
chmod +x "$HOME_DIR/operations/local-check"
```

From an in-workspace trajectory shell, query the operation and call it using the host-provided URL and token (do not copy the token into the files):

```sh runnable
curl -fsS -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  "$APPLE_PI_URL/api/ops?q=local-check"
curl --fail-with-body -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Content-Type: application/json' -d '{}' \
  "$APPLE_PI_URL/api/ops/local-check"
```

The first response includes the operation's description and owner; the second is `Local check OK.`. The JSON arrives on stdin, and `APPLE_PI_CALLER` is caller metadata, not a change in execution authority. The script validates its own input. Remove `operations/local-check` when done. In a JSON view, a Button `press` action could propose `local-check` with `params: {}` for human commit; the call still runs under the extension owner's authority. A proposal grant does not govern ordinary view data commands.

For a more substantial example that combines a local database, a view and long-running services, see the [Activity Factory](activity-factory/install-in-workspace.md).
