# Incident Command

Start an incident from an alert, assign checks, and give the next shift a brief with owners, deadlines and evidence. No service, model or monitoring integration is required. Open **Apps → App library → Incident Command**, add the page and review its source as a host owner.

![Incident Command showing the triage field and a local practice incident](preview.webp)

## Start or join

- **Have an alert?** Paste redacted text in **Start triage**. A local review opens on paste. You can also type a title and press Enter or **Review**. Shift+Enter adds a line. For a blank start choose **Elevated errors**, **High latency** or **Service unavailable**.
- **Joining an incident?** Open **Shared rooms** to read this installation’s rooms. Pick a title to enter, or **Handoff** beside it to go straight to the shift brief. Neither action posts anything. Opening the app itself does not load shared rooms.
- **Practicing?** The checkout incident below the starter is a separate sample, fixed at 14:25 UTC. Select the trace with the pointer or arrow keys; click or press Enter for its source. Inspect **Verifying #12** for rollback criteria. From **#15**, follow the link to hypothesis **#3**. Try **Sample handoff** or **Reset**.

### What the review records

Plain text uses the first line for the title and the rest for impact. For JSON, try this synthetic alert:

```json
{
  "alerts": [{
    "labels": { "alertname": "GatewayLatency", "service": "checkout", "severity": "SEV 2" },
    "annotations": { "summary": "Checkout latency rising", "description": "p95 over 2 seconds" },
    "status": "firing"
  }]
}
```

Supported shapes include Alertmanager or Grafana webhook alerts, PagerDuty Events v2 `payload`, incident objects or `event.data`, and CloudWatch alarm notifications with `AlarmName`. Use the inner notification, not a transport envelope. For a group or array of 1–50 alerts, choose one. Paste up to 120,000 characters. Only mapped fields enter the review, not the raw JSON. Check all text, including the source and shortened fields: **this is not a secret filter**.

Check severity, impact, the default 15-minute update and who’s in command. Only explicit SEV 1–4 labels or titles are mapped; otherwise SEV 2 is suggested. A notification is not proof of customer impact or recovery. The incident starts in Investigating unless you change it. A generated operator name lets you start immediately; change it to a recognizable display name if useful. An empty commander field uses that name. Names are unverified.

- **Keep local** keeps an editable room only in the current page. Use **New incident** to switch back to a local room. Reloading or closing loses it. It never syncs into shared history. Agent requests here are previews only.
- **Create shared room** records the reviewed fields in workspace history. Others with workspace access may see them. No message, page, command or agent request is sent. The shared display name is reused while the page stays open; change it in **Shared rooms** when entering a room.

## Run the shift

- **Check impact**, **Check changes** and **Check recovery** open editable assignments linked to the current room entry, with you as owner and 15 minutes to check. They do not perform checks. Choose a participant or **Other name…**, set a deadline, then **Add to timeline**. Notify assignees separately. **Draft update** prepares internal text from the current incident, not a public post.
- **Update room** records changes to command, impact, severity, phase or the next update. Role, deadline and measure changes suggest a reason. Explain the evidence for an escalation, recovery or other material change. Times are UTC. Resolving a room does not close assignments or stop agents.
- **+ Entry** adds a note, reading, hypothesis, evidence, assignment, decision, mitigation or communication. Link exact entries. Include rationale for decisions, rollback criteria for mitigations and a receipt for **Reported sent**. These are records, not approvals, deploys or external sends.
- **All** shows history newest first. Category views show current versions; searching also finds historical versions. Select a row to inspect links, revise it or add a linked correction. On small screens **Desk ↓** jumps to roles and open work. A new-entry strip announces changes without replacing the timeline. **Show latest** jumps to new work; **Refresh** preserves the filter.
- Set one impact measure with its unit when creating or updating the room. The label locks on save. **+ Reading** accepts 1–180 nonnegative numbers, oldest first, a source, end time and whole-minute interval. The plot uses the last submitted value per measurement time, breaks across gaps and marks the last mitigation entry in range. Coincidence is not proof of causation.

## Hand off

**Handoff** opens an editable shift brief: impact, next update, current work including rollback plans, active tests, latest decision, communications and recent observations. **Detailed log** adds context and may include internal references. These are summaries, not complete exports. **Handoff through #…** on an entry uses only history through that number.

Each format keeps separate edits until closed. New activity flags an older snapshot without replacing your edits. Review and redact the selected version before **Copy text**. If automatic copy is blocked, use the system Copy command on the selected text. In shared rooms **Preview attachment** asks Apple Pi to attach it to the current composer. Only you send. Changing the brief does not transfer command: use **Update room** for that.

## Request an agent review

Choose **Ask responder** from a record or the timeline. Pick an Investigator, Safety reviewer or Writer. Select up to eight records, add a question, then review the exact initial message. Unselected linked records are not expanded. Only **Start 1 agent** reserves the request in history and asks Apple Pi to launch an ordinary workspace agent on its default model.

This requires a configured model. The provider may receive the selected data and normal host context. Charges may apply. The app requests a single response using only the brief and `exit`; **those are instructions and an advisory budget, not a sandbox or spending cap**. Normal workspace agents have host access. Keep the page open until launch completes. Closing it doesn't stop a run; use the workspace agent controls.

Inspect the first run from **Responders**. Only a structured result citing selected entry numbers is offered for adaptation into a note or comms draft. Check the reasoning and sources yourself. Nothing is accepted automatically. A missing agent, interrupted launch or malformed result isn't evidence of success. Use **Check response** and inspect workspace runs before deliberately making a new request. The app never replays an uncertain launch.

## Storage and recovery

The shared HTML page uses the native bridge, not shell scripts. Rooms are workspace history in the app’s own ledger. Use the **same shared filename and home**; moving or renaming creates a separate identity. Removing the page does not erase its history. Other workspace users and agents may read it. Do not include secrets, sensitive customer data or unredacted logs.

A guarded transaction appends one immutable `log/<room>/<sequence>` record and advances `room/<room>` together. Event numbers are commit order, not clock order. Times on the timeline come from contributors’ devices; the workspace ledger records receipt times. Independent additions can merge. Two edits to the same version require a comparison: keep editing, or explicitly supersede the newer version. An agent launch requires the exact reviewed room revision. Each request has its own ticket and is matched by the workspace-created agent’s initial purpose and first run.

If a save cannot be verified, reopen the room and check the latest records before entering it again. If a page revision has changed, copy any unsaved text, reopen and review the updated page. This app is for one operational room at a time; opening a room reads its history in batches. It is not a private messaging system, an audit-grade identity service or an incident notification service.
