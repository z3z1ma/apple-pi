# Build a view for a task

Give a task a page of its own by saving a file beside its work. Start with a two-button choice. Then give the reviewer live evidence and a way to ask for another measurement. Neither page needs a server of its own, a build step or a shell command to display data.

For a one-off review, first try the [built-in diff and commenting tools](composable-workspace.md). To build your own page, use a running **browser host**, an open disposable task and a trusted local shell. You can also ask an agent to do the file work:

> Create and join a task called Layout review. Leave it open. Tell me the absolute task directory and the checker command from your generated reference/views.md. Use only file or read-only SQL sources for views. Don't install any services or operations.

**Review code before publishing it.** The host discovers files automatically. JSON `run` sources and HTML `applePi.run` can execute OS commands as the view owner just by showing the page. They don't need a click, a composer commit or an **Act directly** grant. The [optional extensions](#optional-run-a-local-service-and-operation) below also run trusted code.

## Publish an in-place choice

Write `first-decision.json` outside `instruments/` for now:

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

1. **Check the file.** Use the command from `<state>/reference/views.md`, generated at startup for the installed build. From a source checkout, run `node src/instruments/check.ts /absolute/path/to/first-decision.json`; the standalone native CLI uses `apple-pi check-view <file>`. Look for `can be shown`. The installed Node build has its own script path.
2. **Publish.** Create `instruments/` in the directory returned for your task. Move the checked file into it, directly under `instruments/`. No registration call is needed.
3. **Try it.** Open the task and select **First Decision** (look under **+N** if the tabs overflow). Press **Yes**. Look for the host's mark with your choice and the revision, then reload. The mark should still be there.
4. **Revise.** Change the question in the file and save. The host identifies a revision by file contents. Your first answer still belongs to the earlier revision; it doesn't answer the new question. Use **i** to inspect the records.

`root` names an element, and `children` names the elements to draw beneath it. `Choice` defines stable option IDs and human labels. Its `select` event calls `choose`: the host records a `chose` link to the exact option and a message from the human. Task participants receive it at their next inference. **It wakes nobody.** If you want work to start now, send an instruction separately.

A `Choice` stays in the view, even with an `items` queue. Publishing it neither notifies anyone nor adds a question to **Needs You**. If an agent needs an answer, it should [ask with `elicit`](elicitation.md#ask-a-question) instead.

## Preview before publishing

For a layout check, keep the draft outside `instruments/`. With Google Chrome installed, run this from the directory containing your draft (installed Node CLI or standalone executable):

```sh
apple-pi preview-view first-decision.json first-pass
```

Agents can use the absolute command in `<state>/reference/views.md` from any working directory, including with the desktop sidecar. No extra npm install is needed. From a source checkout, build the interface (`npm run build`) and use `node src/instruments/preview.ts` in place of `apple-pi preview-view`.

The two arguments are the draft (`.json` or `.html`) and a **new** output directory. The preview renders the authored area at 390, 480 and 1280 px in both themes. Inspect the PNGs and `report.json`: each capture includes the first 500 characters of rendered text, page height, horizontal overflow in pixels and errors. Errors and page-level overflow give a nonzero exit. To reproduce one result, add `--width 390 --theme dark` and choose a fresh directory. These are initial viewport captures, not interaction tests. They can contain private content.

The preview runs HTML scripts in the usual sandbox but never contacts the workspace, executes source commands or commits actions. Use `--fixture samples.json` to supply examples instead of live data. For the next view, use `{"data":{"result":"480 px: 12 cards readable."}}`. Keys in `data` name JSON sources; `files` maps paths to sample values for HTML `applePi.file` or text for embedded file previews. Missing samples and unsupported reads such as SQL are diagnostics. Run the regular checker too, and verify live behavior separately with trusted code.

## Compare what you saw

Open a JSON or HTML view on its page or beside a record. **What you saw** remembers the first displayed source revision in this browser. Edit the view and reopen it: **Source changed** compares the loaded definition with that baseline. Expand **Earlier source** to inspect the old text without running its scripts, commands or actions. Opening the comparison does not move the baseline. **Use current as baseline** replaces it without changing the file, recording a choice or notifying anyone.

This is a source comparison, not a replay. Live readings, linked files and interaction state can change under the same revision. The current view still runs normally unless you enable safe mode.

If a page hangs, open its URL with `?safe=1` (or append `&safe=1` to an existing query). You can also choose **i** → **Pause all views in this tab and reload**. The tab, including splits, now shows inert source in place of authored views and HTML previews, even after navigating or reloading. Repair the file or move it out of `instruments/`, then choose **Enable all views and reload**. This does not change any file, revoke permissions, stop other tabs or undo work already started.

The browser keeps up to 32 baselines per viewer and workspace in local IndexedDB, scoped by origin and network peer. A source longer than 524,288 UTF-16 units keeps only its revision and time; a large line comparison may show the two texts without a diff. Browser storage is not a private archive: others with access to the browser profile can read it, and clearing site data or changing origins loses access. Inline message views do not set baselines.

## Give the reviewer live evidence

Save a file called `measurements.txt` **beside** `instruments/`, not inside it. Start with `480 px: filters visible; 12 cards readable.` Then check and publish this second file as `instruments/layout-review.json`:

```json
{
  "root": "page",
  "data": { "result": { "file": "measurements.txt" } },
  "elements": {
    "page": { "type": "Stack", "props": {}, "children": ["result", "ask"] },
    "result": { "type": "Text", "props": { "text": { "$state": "/data/result" } } },
    "ask": {
      "type": "Button",
      "props": { "label": "Draft a recheck" },
      "on": {
        "press": {
          "action": "draft",
          "params": { "text": { "$template": "I saw: ${/data/result} Can you repeat this at 320 px?" } }
        }
      }
    }
  }
}
```

Open **Layout Review**. Edit `measurements.txt` while the page is open. The text should change without editing the view or asking a model to reread it. Press **Draft a recheck**. The composer offers your question with the displayed reading and a reference to the view. Edit or discard it. Only you can send it.

Three details matter when adapting this pattern:

- **Data and revision are different.** The host reads `data.result` into `/data/result`. `$state` reads that value; `$template` inserts it into a string. Without `$template`, the placeholder is literal. The view's revision identifies its definition, not a snapshot of the live file. Attach a revision-pinned file reference too if the evidence needs to be reproducible.
- **Paths start one level up.** Relative paths start at the directory containing `instruments/`. A direct-child `.json` or `.html` file is another view. Put JSON data in `instruments/data/` and use that full relative path. Absolute file sources must resolve inside an allowed working, task, agent or shared directory.
- **A label isn't an address.** By default a task draft goes to participants, falling back to the creator if nobody joined. Add a top-level `"to": ["Ada"]` for a named recipient who exists. Check recipients in the composer before sending.

### Choose the smallest interface that fits

| Need | Use | Working example |
| --- | --- | --- |
| One question in a reply | A fenced `view` block containing the first JSON example. No `data` or live components; check the extracted JSON with `--inline`. | [Inline view tests](../test/inline-views.test.ts) |
| Comparable alternatives | `Choice` with HTML previews, a `Table` and a `Ref` to the measurements | [Design](../test/fixtures/board/design.json) |
| A live status page | `sql` for read-only workspace rows, `file` for notes, `repeat` for one row per participant | [Status](../test/fixtures/board/status.json) |
| Custom layout or interaction | An `.html` page using `applePi.sql`, `applePi.onChange` and `applePi.draft`; `applePi.render` can embed host components | [Board](../test/fixtures/board/board.html) |

The SQL fixtures assume task 1. Substitute your actual task ID. Read `<state>/reference/views.md` for the component index, binding rules and examples by family, and `<state>/reference/views/html.md` for the frame API. The HTML frame restricts storage and direct fetches; that does **not** restrict what a host command can do.

### Choose who owns the page

| Put `instruments/` under… | Where it appears | Who runs commands |
| --- | --- | --- |
| An open task directory | A tab of that task | Task creator, or the workspace for a human-created task |
| A trajectory home, beside `context.json` | Workspace navigation | That agent |
| `<state>/shared/` | Workspace navigation, independent of an agent | The workspace |

Closing a task hides its views. Retiring its creator leaves the task views but disables that creator's commands. A view in an agent's home sends choices to that agent. Shared views have no agent recipient for choices or errors.

## Diagnose a page

| Symptom | Check |
| --- | --- |
| No tab | Check the task is open, the extension is `.json` or `.html` and the file sits directly in the right `instruments/`. Check overflow tabs. |
| **Cannot be shown** | Read the errors and source in the page. Run the checker against the file. It validates JSON structure, not rendering or data commands. Only a connected checker can resolve literal `view:` open targets. It doesn't validate HTML. |
| The frame loads but a component fails | Check the live value's type. A `.json` source defaults to parsed JSON; `Text` expects a string. Set `"as": "text"` if you really want the raw file. |
| Nobody reacted to an error | Live errors wake task participants or the owning agent once per revision and error, or per revision and source for data failures. Stale reports are dropped. An empty task has no participant to wake. Invalid inline blocks show as code; the author learns of the error at the next inference. |

## Optional: run a local service and operation

The two views above are complete without these scripts. Use a **service** when the owner should hear about new work without keeping a page open. Use an **operation** when a caller should request one action and get a result.

Choose a disposable, active agent you intend to wake. Set `HOME_DIR` in the shell to the absolute directory containing its `context.json`, not the project directory or your user home. Use unused filenames. The scripts run in that agent home. A service wake can incur model costs.

### Start once on discovery

```sh runnable
mkdir -p "$HOME_DIR/services"
cat > "$HOME_DIR/services/local-hello" <<'SH'
#!/bin/sh
printf '%s\n' 'Local service finished.'
SH
chmod +x "$HOME_DIR/services/local-hello"
```

Making the file executable on a running host can start it immediately. Inspect **Commands** for its output. The stdout line wakes the agent. A normal exit or failure isn't retried until the file contents change or the host restarts. Remove `services/local-hello` when done.

Shared services wake nobody. After a crash or for a never-run shared revision found at startup, look in **Needs You** for the start decision. See [host operations](host-reference.md) for cancellation and restart rules.

### Call only on demand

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

From an agent's in-workspace shell, discover the operation, check the owner and call it. Use the injected token in place; never copy it into a file or view.

```sh runnable
curl -fsS -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  "$APPLE_PI_URL/api/ops?q=local-check"
curl --fail-with-body -sS -H "Authorization: Bearer $APPLE_PI_TOKEN" \
  -H 'Content-Type: application/json' -d '{}' \
  "$APPLE_PI_URL/api/ops/local-check"
```

Expect the description and owner, then `Local check OK.`. The script accepts only `{}` on stdin. `APPLE_PI_CALLER` identifies the caller; the program still runs as its owner. Remove `operations/local-check` when done.

To offer this operation on a page while it's installed, use a `Button` whose `on.press` is `{"action":"propose","params":{"operation":"local-check","params":{}}}`. Review the call in the composer before committing it. [How proposals work](composable-workspace.md#what-a-click-does) explains the difference from a draft or a choice.

For a working collector with durable data, services and a live view, see [Activity Factory](activity-factory/install-in-workspace.md). The [extension test](../test/extensions.test.ts) installs the first view and both scripts in a disposable workspace.

---

[Field guide](README.md) · [Host API](host-reference.md)
