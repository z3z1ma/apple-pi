# Studio

Use one agent as your usual point of contact without making it everybody’s boss. [Studio](studio.json) is a workspace page built entirely from native view components and read-only SQL. It works with existing agents, including those that have never heard of Studio. There is no service to run, model to configure or task to create.

## Try it

In an Apple Pi workspace running this checkout, send this to the agent you want to own the page:

> Review examples/studio/studio.json. Copy it unchanged into the instruments directory beside your context.json as studio.json. Create the directory if needed; do not overwrite anything. Tell me where you put it. Do not start any workers.

Or from the checkout, set `OWNER` to the absolute directory containing that agent’s `context.json` and run:

```sh
test -f "$OWNER/context.json" &&
  mkdir -p "$OWNER/instruments" &&
  cp -n examples/studio/studio.json "$OWNER/instruments/studio.json"
```

Open **Studio** under Instruments. For a small first exercise, ask the owner:

> For this request, follow examples/studio/coordinator.md. Compare our README’s quick start with the actual scripts. Use at most one other agent for an independent read. No edits, installs or external calls. Return one concrete discrepancy or say what you checked and why you found none.

Sending the request may incur model costs. To see the page with a scripted team instead, run `npm run build && node --test test/studio.test.ts` from a configured development checkout with Chrome. The test uses a disposable workspace, not your agents.

## Reading the desk

- **Open questions** uses the host’s Requests component. It includes questions between agents, not just questions for you. Use the host’s own controls to answer. **Recently blocked** shows the eight most recently marked tasks that are still blocked.
- **Team** starts with working agents grouped by origin. Change the filter to inspect failures, interruptions or everyone. Open an agent’s record directly or unfold live commands across the team. Origin is not proof of what caused a particular run.
- **Recent runs** shows the last twelve returns from `work_returns`, excluding side threads. Select one to inspect its recorded outcome, spend, commands and unexpected command outcomes. Follow the record or task reference for context. A normal reply can suspend an agent; it does not mean the project succeeded. The drawer follows the run ID even when a newer answer arrives. Previews are plain text, not rendered instructions or executable views.
- **Closed tasks** shows the twelve latest closures of currently closed tasks from `task_overview`. Reopening a task removes it from this list. This is independent of the run feed: no task is required for a reply.

Both draft buttons offer editable messages to the page owner, **not necessarily the author of the selected run**. Check the addressee before sending. The page itself sends nothing, launches no commands and asks for no direct-action grant. Its scope is the workspace, not a private inbox or a per-person unread count.

## Change or remove it

The [coordinator prompt](coordinator.md) is optional. Send it to an existing agent or include it in an ordinary agent’s first message; don’t add it to workspace-wide instructions. Append your project’s review criteria if useful. You can always talk to other agents directly.

Edit your installed copy to change the queries or layout. Check the file with `node src/instruments/check.ts "$OWNER/instruments/studio.json"`; validation checks the spec, not the data. To hand off, copy the page to another agent’s instruments directory and remove the old page. Tell the new agent which records matter; moving the page does not transfer memory or permissions. Removing just the installed JSON removes the dashboard, not tasks, messages, agents or work in flight.
