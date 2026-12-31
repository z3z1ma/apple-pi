# App library

Open **Apps → App library** as a host owner. Search by name or by what you want to do. Try `SQL`, `GitHub` or `logs`. Use ↑ and ↓ to move through matches, then **Enter** for details. **Add to Apps** installs a shared copy; **Open** takes you to source review.

![The App library with JS Profiler selected, showing two recordings and the selected call path](../media/library.png)

_Library images are examples. Browsing them doesn’t run an app or connect an account._

## Choose a starting point

| If you want to… | Try this |
| --- | --- |
| Sort an issue queue and investigate related tickets | [Jira Desk](jira-desk/): open your queue, compare issues and review a batch of proposed changes. |
| Check documentation against its sources | [Confluence Studio](confluence-studio/): browse recent pages, edit locally and ask an agent to check a revision before publication. |
| Explain a failing build | [GitHub Workbench](github-workbench/): use the current checkout or pick a repository, then trace an Actions run back to the code. |
| Find out where JavaScript spends time | [JS Profiler](js-profiler/): drop one or two V8 profiles, find expensive calls and compare runs. |
| Investigate a spike | [Grafana Studio](grafana-studio/): pick a dashboard, inspect a panel query and compare signals over the same time range. |
| Coordinate a response | [Incident Command](incident-command/): paste a redacted alert, assign checks and prepare the next shift’s brief. |
| Diagnose a rollout | [Kubernetes Explorer](kubernetes-explorer/): choose a context and follow a rollout to failing pods, events and logs. |
| Trace AWS resources and ownership | [AWS Explorer](aws-explorer/): choose a profile and service, then explore relationships, coverage and optional cost data. |
| Query a data lake | [Athena Explorer](athena-explorer/): build SQL from Glue tables and check workgroup history, results and scan costs. |
| Understand a database | [Database Studio](database-studio/): find project SQLite files, browse schemas, run SQL, inspect plans and discuss a result with an agent. |
| Catch the important changes without reading every update | [Activity Factory](activity-factory/): follow one sample from Triage to Coordinator. Add local notes or ask an agent to [write a workspace collector](activity-factory/COLLECTORS.md). Questions arrive in **Decisions**. |
| Test a plan against two independent readings | [Second opinion](second-opinion/): give two agents one brief. Check the lines they cite and record what would change your mind. |
| Find a review that needs another pass | [GitHub Reviews](github-reviews/): read the diff alongside the discussion. **Review & comment** lets an agent post findings directly. Choose comments yourself or switch to read-only if you prefer. |
| Ask why a value changed | [Data diff](data-diff/): open **Workspace history**, compare two revisions, expand a field and **Draft question** with both references. Or compare local JSON without sharing it. |
| Visit agents and follow real work in 3D | [Office](office/): walk with WASD, open the campus map with `M` or visit anyone with `/`. Carry papers in `B` and pin references to shared tables. Requires WebGL 2. |
| Play a classic first-person shooter | [Doom](doom/): launch the Doom engine with Freedoom: Phase 1 included. No WAD download or setup. |
| Build an app with workspace data | [API Explorer](api-explorer/): find a read, try it with parameters and copy the exact JavaScript into your app. |

**Add to Apps** copies a page to `shared/apps/` and any supporting files to `shared/<id>/`. It doesn't run code or grant trust. **Open** takes you to the usual source review. Check the scripts too: a trusted page can run host commands, and trusting the page doesn't pin the contents of a script. The library lists the exact shared files. Apps with supporting scripts need Node.js 26+ on the **host** PATH to run them. No CLI or account is bundled.

Database Studio’s **Open database…** finds project databases without installing a driver. With a JDK 17+ on macOS or Linux, use **Drivers** to review and download individual JDBC drivers from Maven Central. Try DuckDB or H2 in memory, or connect to PostgreSQL, MySQL and other servers with a restricted role. Configure credentials on the host, never in the editor. Remove drivers separately before removing the app if you don’t want to keep them.

## Connect once, return to work

Apps that need a connection show **App settings** on first open. Use the gear to change settings later. Find the site, profile, repository or context, check the target and **Save settings**. Discovery uses the already-open app; reading the library or reviewing source never runs it. Settings belong to the workspace, survive a restart and can affect other people. Don’t put credentials there. Clearing the selection doesn’t revoke access on the host.

Within a window, leave an issue, dashboard or profile to work with an agent. **Apps → Continue** or **⌘K / Ctrl+K** and a few words from its title take you back. **Shift+Enter** opens beside your current work. The last snapshot for that app revision stays in memory, not shared app state. Reloading the shell, updating the app or eviction can drop it. Save important work explicitly. Restoring a result does not rerun SQL or start another agent.

Jira and Confluence use the host’s Atlassian MCP connection. GitHub uses `gh`, Grafana uses `gcx`, Kubernetes uses `kubectl` and both AWS apps use AWS CLI v2. Check each app’s guide above for permissions, platform limits and setup. Use restricted profiles and roles. Live reads can leave private data in command history; Athena runs the SQL your role allows, including writes. Queries and Cost Explorer requests can incur AWS charges. Review the target, content and cost before publishing, running queries or sharing evidence with agents.

Use a workspace where the data belongs. Agents and other workspace users may have access to shared records. Model runs can send data to a provider and incur charges, even when the evidence comes from a sample. Closing a page doesn't stop workers, agents or services.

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

For a bundled entry, add the files to `apps/<id>/` here, the [catalog](../src/core/app-library.ts) and `files` in [package.json](../package.json). Use a stable page filename, simple lowercase script names and a `preview.webp` captured with sample data. The preview is served as a public UI asset. Keep credentials and live data out of the bundle.

For scheduled or event-driven work, use [an inline worker](../GUIDE.md#work-while-the-page-is-closed). For a continuously running service, show the scope and cost before starting. Claim `<id>/.active` exclusively before starting work, recheck that setup is still installed and release the file only after stopping. Library updates and removal claim the same file. A shared service can use its exact executable bytes as the marker for emergency stop. Provide a recovery path that doesn't require trusting a broken page.
