# App library

Open **Apps → App library** as a host owner. Try **Activity Factory** to see how an inbox can turn into a working team.

![Activity Factory in the App library showing how a review request became a question for a person](../media/library.png)

_Activity Factory sample preview in the App library. No agents are running for the sample._

## Choose a starting point

| If you want to… | Try this |
| --- | --- |
| Catch the important changes without reading every update | [Activity Factory](activity-factory/): follow one sample from Triage to Coordinator. Add local notes or ask an agent to [write a workspace collector](activity-factory/COLLECTORS.md). Questions arrive in **Decisions**. |
| Test a plan against two independent readings | [Second opinion](second-opinion/): give two agents one brief. Check the lines they cite and record what would change your mind. |
| Find a review that needs another pass | [GitHub Reviews](github-reviews/): read the diff alongside the discussion. **Review & comment** lets an agent post findings directly. Choose comments yourself or switch to read-only if you prefer. |
| Ask why a value changed | [Data diff](data-diff/): open **Workspace history**, compare two revisions, expand a field and **Draft question** with both references. Or compare local JSON without sharing it. |
| Build an app with workspace data | [API Explorer](api-explorer/): find a read, try it with parameters and copy the exact JavaScript into your app. |

**Add to Apps** copies a page to `shared/apps/` and any supporting files to `shared/<id>/`. It doesn't run code or grant trust. **Open** takes you to the usual source review. Check the scripts too: a trusted page can run host commands, and trusting the page doesn't pin the contents of a script. Setup happens inside the app. Activity Factory needs Node.js 26+ on the host PATH. The other four apps are single HTML files. GitHub Reviews uses Node.js and the host's authenticated `gh` for sync and live details, not for the demo.

Use a workspace where the data belongs. Agents and other workspace users may have access to shared records. Model runs can send data to a provider and incur charges. Closing a page doesn't stop workers, agents or services.

**Add to navigation** gives the app its own destination. Pinning only changes its place in Apps. Open **More → App settings → Background worker** to review the background code and enable an exact revision.

- **Activity Factory:** Enable the worker before setting up a team. File changes trigger handoffs. No collectors are bundled. On a POSIX host, point an agent to `shared/activity-factory/COLLECTORS.md` to write one in `shared/collectors/`. Review the code before enabling it: collectors run with host access.
- **GitHub Reviews:** The worker maintains a queue and a badge without keeping a page open. In **Preferences**, set a weekday and weekend schedule, opening queue and default review mode.

## Update a shared copy

Open **App library** or choose **Refresh**. The library automatically updates an unmodified copy when its page or supporting files differ from the host bundle. **Updated** means the files changed, not that the app ran. Review the source again before granting trust. If you used a background worker, review and enable it again in **App settings**. Saved data and settings stay in place.

The library compares SHA-256 hashes, not release dates. Switching to an older host bundle can install that version too. A local edit to any recorded file protects the whole copy. The library doesn’t adopt manual installations. For an active Activity Factory team, choose **Pause** in the app, then **Refresh** the library. For an older service-based copy, stop polling first.

## Stop, change or remove a copy

For Activity Factory, **Pause** the team before removal. For a worker, use **More → App settings → Background worker → Disable…** to cancel pending work and withdraw permission. For an older service-based copy, stop polling in the app first.

If you can't trust the page anymore, open its entry in **App library** instead. **Stop service** can unregister an unchanged shared service without running the app. For Activity Factory, disable its worker, stop only Activity-managed agents and move any legacy collector out of Triage's `services/` directory. Follow **Stop without opening the app** for recovery. Never just rename an executable inside `services/`: it may run under the new name.

**Remove** deletes the recorded page and supporting files, not your workspace collectors, data, decisions, history or independent agents. Move edited files aside to keep them. If an update is interrupted, **Refresh** to resume. If an installation is missing files, remove the incomplete copy before adding it again.

## Make another one

You don't need a catalog entry. Put a JSON or HTML app in the `apps/` directory of a workspace, task or agent. For host operations [call the API directly](../GUIDE.md#call-the-host-from-an-html-app). [GitHub Reviews](github-reviews/Reviews.html) uses `applePi.tools.spawn({ message })` to start a reviewer and renders the agent in the page. [Second opinion](second-opinion/Second%20opinion.html) reserves a brief with `applePi.tools.state` before starting either reader. Use `applePi.api` for typed reads, `applePi.fetch` for raw HTTP and `applePi.controls` for host controls.

For work outside that API, a shared page can call an ordinary script like this:

```js
const inbox = await applePi.run("node activity-factory/setup.mjs", [], { action: "status" });
```

The command starts in the home containing `apps/`. The object arrives as JSON on stdin. Write the result to stdout. The full `apple-pi` CLI is on PATH with the app owner's identity. [Activity Factory's setup](activity-factory/setup.mjs) uses it to create or connect the two agents. `setup.mjs` is a naming convention, not an automatic installer.

For a bundled entry, add the files to `apps/<id>/` here, the [catalog](../src/core/app-library.ts) and `files` in [package.json](../package.json). Use a stable page filename, simple lowercase script names and a `preview.webp` captured with sample data. Keep credentials and live data out of the bundle.

For scheduled or event-driven work, use [an inline worker](../GUIDE.md#work-while-the-page-is-closed). For a continuously running service, show the scope and cost before starting. Claim `<id>/.active` exclusively before starting work, recheck that setup is still installed and release the file only after stopping. Library updates and removal claim the same file. A shared service can use its exact executable bytes as the marker for emergency stop. Provide a recovery path that doesn't require trusting a broken page.
