# Incident Command

Start an incident from an alert, assign checks, and give the next shift a brief with owners, deadlines and evidence. No service, model or monitoring integration is required. Open **Apps → App library → Incident Command**, add the page and review its source as a host owner.

![Incident timeline, impact readings, owners and next update](preview.webp)

## Start or join

- **Have an alert?** Paste redacted text under **New incident**. A local review opens on paste. You can also type a title and press Enter or **Review**. Shift+Enter adds a line.
- **Joining an incident?** Open **Shared rooms** to read this installation’s rooms. Pick a title to enter, or **Handoff** beside it to go straight to the shift brief. Neither action posts anything. On a cold start the app reads no incident history.

### What the review records

Plain text uses the first line for the title and the rest for impact. Supported shapes include Alertmanager or Grafana webhook alerts, PagerDuty Events v2 `payload`, incident objects or `event.data`, and CloudWatch alarm notifications with `AlarmName`. Use the inner notification, not a transport envelope. For a group or array of 1–50 alerts, choose one. Paste up to 120,000 characters. Only mapped fields enter the review, not the raw JSON. Check all text, including the source and shortened fields: **this is not a secret filter**.

Check severity, impact, the first update (15 minutes unless a workspace owner changes **First update for new incidents** in app settings) and who’s in command. Only explicit SEV 1–4 labels or titles are mapped; otherwise SEV 2 is suggested. A notification is not proof of customer impact or recovery. The incident starts in Investigating unless you change it. A generated operator name lets you start immediately; change it to a recognizable display name if useful. An empty commander field uses that name. Names are unverified.

- **Keep local** keeps an editable room in this window. Use **Rooms** to switch back to a local room. Reloading or closing loses it. It never syncs into shared history. Only **Open in composer** copies a review request out of a local room.
- **Create shared room** records the reviewed fields in workspace history. Others with workspace access may see them. No message, page, command or agent request is sent. The shared display name is reused in the session; change it in **Rooms** when entering a room.

## Run the shift

- Under **+ Entry**, **Check impact**, **Check changes** and **Check recovery** open editable assignments linked to the current room entry, with you as owner and 15 minutes to check. They do not perform checks. Choose a participant or **Other name…**, set a deadline, then **Add to timeline**. Notify assignees separately. **+ Draft** prepares internal text from the current incident, not a public post.
- **Update room** records changes to command, impact, severity, phase or the next update. Role, deadline and measure changes suggest a reason. Explain the evidence for an escalation, recovery or other material change. Times are UTC. Resolving a room does not close assignments or stop agents.
- **+ Entry** adds a note, reading, hypothesis, evidence, assignment, decision, mitigation or communication. Link exact entries. Include rationale for decisions, rollback criteria for mitigations and a receipt for **Reported sent**. These are records, not approvals, deploys or external sends.
- **All** shows history newest first. Category views show current versions; searching also finds historical versions. Select a row to inspect links, revise it or add a linked correction. On small screens **Desk ↓** jumps to roles and open work. A new-entry strip announces changes without replacing the timeline. **Show latest** jumps to new work; **Refresh** preserves the filter.
- Set one impact measure with its unit when creating or updating the room. The label locks on save. **+ Reading** accepts 1–180 nonnegative numbers, oldest first, a source, end time and whole-minute interval. The plot uses the last submitted value per measurement time, breaks across gaps and marks the last mitigation entry in range. Coincidence is not proof of causation.

## Hand off

**Handoff** opens an editable shift brief: impact, next update, current work including rollback plans, active tests, latest decision, communications and recent observations. **Detailed log** adds context and may include internal references. These are summaries, not complete exports. **Handoff through #…** on an entry uses only history through that number.

Each format keeps separate edits until closed. New activity flags an older snapshot without replacing your edits. Review and redact the selected version before **Copy text**. If automatic copy is blocked, use the system Copy command on the selected text. In shared rooms **Preview attachment** asks Apple Pi to attach it to the current composer. Only you send. Changing the brief does not transfer command: use **Update room** for that.

## Request an agent review

Choose **Ask responder** from a record or the timeline. The review starts with a proposed role and a short selection: for example a hypothesis and its evidence, or a mitigation and the decision behind it. Review the selection, change the role or add a question. Only the checked records (up to eight) are included; links do not expand automatically.

- **Choose agent…** opens the workspace roster. Review the request and choose **Open in composer** to draft it with the selected shared records’ references. Local records have no workspace references. You edit and send; this does not launch a responder or add a timeline entry.
- In a shared room **Review new agent…** shows the exact initial message for a new responder. Only **Start 1 agent** reserves the request in history and asks Apple Pi to launch an ordinary workspace agent on its default model.

This requires a configured model. The provider may receive the selected data and normal host context. Charges may apply. The app requests a single response using only the brief and `exit`; **those are instructions and an advisory budget, not a sandbox or spending cap**. Normal workspace agents have host access. Keep the page open until launch completes. Closing it doesn't stop a run; use the workspace agent controls.

Open the request under **Responders** and choose **Check response** to fetch its first run. Only a structured result citing selected entry numbers is offered for adaptation into a note or comms draft. Check the reasoning and sources yourself. Nothing is accepted automatically. A missing agent, interrupted launch or malformed result isn't evidence of success. Use **Check response** and inspect workspace runs before deliberately making a new request. The app never replays an uncertain launch.

## Storage and recovery

Leaving the app and coming back in the same window resumes the active room, timeline view, selected record, local rooms, and in-progress entry or handoff edits from bounded session memory. This is not durable storage. A reload, cache eviction or a different app or settings revision can clear that view. Raw alert inputs, room forms and agent confirmations are not restored. Reopen shared records from **Shared rooms** after a reload. No agent launch, send or write repeats on return.

The shared HTML page uses the native bridge, not shell scripts. Rooms are workspace history in the app’s own ledger. Use the **same shared filename and home**; moving or renaming creates a separate identity. Removing the page does not erase its history. Other workspace users and agents may read it. Do not include secrets, sensitive customer data or unredacted logs.

A guarded transaction appends one immutable `log/<room>/<sequence>` record and advances `room/<room>` together. Event numbers are commit order, not clock order. Times on the timeline come from contributors’ devices; the workspace ledger records receipt times. Independent additions can merge. Two edits to the same version require a comparison: keep editing, or explicitly supersede the newer version. An agent launch requires the exact reviewed room revision. Each request has its own ticket and is matched by the workspace-created agent’s initial purpose and first run.

If a save cannot be verified, reopen the room and check the latest records before entering it again. If a page revision has changed, copy any unsaved text, reopen and review the updated page. This app is for one operational room at a time; opening a room reads its history in batches. It is not a private messaging system, an audit-grade identity service or an incident notification service.
