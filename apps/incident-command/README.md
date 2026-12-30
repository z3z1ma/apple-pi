# Incident Command

A shared incident log for people working in the same Apple Pi installation. Put impact, the next update and outstanding work next to the evidence. Keep proposed changes separate from what actually happened.

![Incident Command with synthetic checkout errors and rollback in progress](preview.webp)

## Try the room

Open **Apps → App library → Incident Command** as a host owner. Add the page and review its source. No service, credentials, model or background worker is needed to use the room.

The first screen is a local exercise. Its clock is fixed at 14:25 UTC; all edits disappear when the page reloads. Nothing is copied into a shared room. Try this sequence:

1. Move along the red trace or use the arrow keys. Click a measurement or press Enter to inspect its source. Open **Verifying #12** to see the mitigation and what would undo it.
2. Open **#15** and follow the link to hypothesis **#3**. Add challenging evidence, or revise the theory after testing. The previous version stays in **All**.
3. Look in **Responders**. Inspect the illustrative Safety review and adapt it into a note. **Ask responder** in the sample only previews a request.
4. Open **Handoff** to prepare a shift change. From a specific entry, choose **Handoff through #…** to reconstruct what the room had recorded up to that point. **Rooms → Reset local sample** starts over.

## Run a shared incident

- **Rooms → New shared room** starts an empty incident. Set your display name, impact, severity, commander and next update. Use UTC for every time field. **Update room** records phase changes, ownership transfers, new deadlines and the reason for the change. Marking a room resolved does not close assignments or stop agents.
- Other authorized owner sessions open the same installed page, choose **Rooms → Load shared rooms**, enter a name and open the incident. The new-entry strip shows the latest change without replacing the timeline under your pointer. Choose **Show latest** to jump to new work, or **Refresh** to keep the current filter. There is no offline write queue. A draft isn't saved until the app confirms the change.
- **+ Entry** adds a fact, hypothesis, assignment, decision, mitigation or communication. Link exact entries to preserve context. Record a rationale for decisions, rollback criteria for mitigations, and where a message was sent before marking it **Reported sent**. These are records, **not** approvals, pages, deploys or external posts. Names are supplied by participants, not verified identities. Communicate with the people you assign outside the app.
- **All** shows the append history, newest first. Category views show current versions; searching also finds historical versions. Select a row to inspect links, review its provenance or revise the item. Add a linked note to correct an observation. On small screens **Desk ↓** jumps to on-call roles and outstanding work.
- Set one impact measure, including its unit. The label locks once recorded. **+ Reading** accepts 1–180 nonnegative measurements, oldest first, with a source, end time and whole-minute interval. This is manual evidence, not a monitoring connection. The plot uses the last submitted value at each measurement time, breaks across gaps, and marks the last mitigation entry within the time range. Coincidence is not proof of causation.
- **Handoff** prepares an editable text snapshot. Review and redact the whole thing, including internal references. **Preview attachment** asks Apple Pi to attach it to the current composer. Only you send the message.

## Request an agent review

Choose **Ask responder** from a record or the timeline. Pick an Investigator, Safety reviewer or Writer. Select up to eight records, add a question, then review the exact initial message. Unselected linked records are not expanded. Only **Start 1 agent** reserves the request in history and asks Apple Pi to launch an ordinary workspace agent on its default model.

This requires a configured model. The provider may receive the selected data and normal host context. Charges may apply. The app requests a single response using only the brief and `exit`; **those are instructions and an advisory budget, not a sandbox or spending cap**. Normal workspace agents have host access. Keep the page open until launch completes. Closing it doesn't stop a run; use the workspace agent controls.

Inspect the first run from **Responders**. Only a structured result citing selected entry numbers is offered for adaptation into a note or comms draft. Check the reasoning and sources yourself. Nothing is accepted automatically. A missing agent, interrupted launch or malformed result isn't evidence of success. Use **Check response** and inspect workspace runs before deliberately making a new request. The app never replays an uncertain launch.

## Storage and recovery

The shared HTML page uses the native bridge, not shell scripts. Rooms are workspace history in the app’s own ledger. Use the **same shared filename and home**; moving or renaming creates a separate identity. Removing the page does not erase its history. Other workspace users and agents may read it. Do not include secrets, sensitive customer data or unredacted logs.

A guarded transaction appends one immutable `log/<room>/<sequence>` record and advances `room/<room>` together. Event numbers are commit order, not clock order. Times on the timeline come from contributors’ devices; the workspace ledger records receipt times. Independent additions can merge. Two edits to the same version require a comparison: keep editing, or explicitly supersede the newer version. An agent launch requires the exact reviewed room revision. Each request has its own ticket and is matched by the workspace-created agent’s initial purpose and first run.

If a save cannot be verified, reopen the room and check the latest records before entering it again. If a page revision has changed, copy any unsaved text, reopen and review the updated page. This app is for one operational room at a time; opening a room reads its history in batches. It is not a private messaging system, an audit-grade identity service or an incident notification service.
