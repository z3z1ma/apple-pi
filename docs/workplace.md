# Workplace

Workplace is Agent Workplace's interface for people, conversations, team setup, local code, repository knowledge and Jira issues. It uses the same real people, sessions, tasks, threads and runtime as the World view; it is not a separate messaging service or organization store.

## Open Workplace

Run `/workplace` in a root Pi session. The app opens in Workplace's **Chat** view. Use the persistent left rail to switch views, including **World** for the visual world and **Chat** to return to conversations. When the window is too short for every app, the ones that do not fit move under **More**, which shows the open app's icon when it is one of them. Opening the app while it is already running brings its window forward.

The **Theme** switch selects light or dark appearance. It starts with your OS preference and remembers an explicit choice. This appearance choice is separate from the World view's art theme. Compact toolbar and tab icon buttons retain tooltips and accessible action names.

Drag the visible dividers to resize content sidebars, profiles, Org details, Code's Files pane, Git's branch and detail panes, the Reviews list, and the terminal's height. The narrow icon navigation rail stays fixed. Focus a divider and use arrow keys to move it in that direction; Home and End select its current minimum and maximum. Escape cancels a drag. Sizes stay local to the app across view switches, with bounds that keep the adjacent content usable; stacked narrow layouts hide dividers that no longer apply.

## Workspaces

Each organization (a root session with everyone who reports to it, at any depth) is its own workspace, like being signed in to several Slack workspaces. Click the mark at the top of the rail, which shows the current organization's initials, to switch; each workspace in the menu shows its unread count. The choice is remembered on this device.

The menu also shows whether the current organization is incorporated. An organization that is not incorporated dissolves after its root deliberately quits inside Pi or the operator explicitly chooses dissolution when sending it home; **Incorporate this organization** keeps it, and also stops a dissolution that is waiting. While one waits, the menu names each person it waits on and why.

**Leave <organization>…** at the bottom of the same menu lets every lasting person in the current organization go, through the ordinary Let go dialog with no handoffs selected: it is permanent, needs a reason and explicit consent, and is refused for anyone with unfinished work until that work is finished or reassigned.

Chat, Mail, Org, Reviews and the Desk show only the current workspace: its people, their DMs, the channels and mail they take part in, and the reviews they requested or own. A conversation that includes people from two organizations appears in both. Code, Git, Knowledge's .context and .wiki modes, and Issues do not change with the workspace. Knowledge's `work` mode is scoped to the selected organization. Code, Git and Knowledge share one current repository on this device: changing any of their repository pickers changes all three. Opening a file reference in Code also changes this shared choice. Each view keeps its own picker and retained view state; Reviews keeps its separate **All repositories** filter. There is one desk: it works in the workspace whose organization holds its coordinator, and every other workspace's Desk says where it is run from, with **Go there** and **Run the desk from here**.

People started for one job, such as review or program peers, carry a **temp** badge wherever they appear; in a review, an existing person reviewing in a fork of their own conversation carries **worker**.

Closing the app leaves Pi sessions running. Switching views, including World, retains team plans, message drafts, open Code buffers, embedded terminals and per-issue delegation drafts. World stays loaded after its first visit, even while another tab is selected. Reloading or quitting discards this memory. Unsaved Code edits, retained team plans and live embedded terminals share one native leave confirmation; choosing to leave discards the drafts and hangs up those terminals. Cancelling preserves them. Already prepared people and their work remain real. Display-name and appearance preferences persist separately.

A page reload updates the renderer, not the main process or backend. After main-process/backend changes, fully quit and relaunch Agent Workplace to load the new APIs, including work history. Relaunching Agent Workplace leaves Pi sessions running but loses the same memory-only drafts. This is separate from restarting the shared session-state daemon, which requires explicit approval and may stop headless people. See [Agent Workplace](agent-workplace.md) for installation, credentials, external integrations and removal.

## Work graph

Open **Knowledge** in the rail (under **More** on a shorter window), then choose **work** in **Knowledge mode** alongside **.context** and **.wiki**. It uses the same canvas, pan, zoom, dragging, fit and neighborhood highlighting as the repository graphs. The workspace switcher selects the organization instead of the repository picker. **Refresh** reads the current `link` records and keeps your filters and selections that still exist. If the selected relation disappears, its filter returns to **All relations**. If the read fails, the last successful result stays visible with a warning. This is a read-only view, with no new relationship store, automatic recording or acknowledgment of messages.

**Overall** shows the workspace's recorded relationships. The search list stays open with or without a query. It matches labels and entity IDs, ordered by the latest link creation or resolution that names the entity, including recorder references. Select a node, then choose **Explore from here** for a one-hop neighborhood. The **Task**, **Person** and **Activity / evidence** perspectives offer matching starting nodes. Person shows links that name that person or were recorded by them; it is not an assignment chart and being a recorder is not a contribution or verification claim. Activity means linked threads, messages, commits, PRs, files and checks, not the Outside feed. Nodes exist only where records name them (including recorders), so absent links do not establish absence of dependencies or work.

Filter by relation, unresolved/resolved status, or explicit/inferred evidence. Arrows retain **first → relation → second**: for `blocks`, the first waits on the second, not the reverse. Dashed lines indicate inferred links; resolved links fade. The reader lists every matching incident record, including incoming links, parallel relations, its reason, recorder, confidence, creation time and resolution. Relation definitions come from the native vocabulary. A recorded `verifies` link is an assertion, not an independently passing check; resolved is a link state, not a task-completion claim.

Graph reads use the same current organization ownership as native link resolution, including merged anchors and recoverable legacy rows. Historical rows naming a task, person or organization in another organization are omitted rather than exposing that other endpoint's metadata. External artifact names remain literal recorded references, not filesystem-read or URL-open authority. Task names/status use existing cached work-history metadata; unavailable metadata falls back to the recorded ID. Graph exploration reads no message bodies, task documents or transcript content and changes no read cursors. Switching workspaces clears the reader and rejects late replies from the old scope.

The first version adds a main/preload API. After updating, fully quit and relaunch Agent Workplace through its normal guarded lifecycle; a renderer-only refresh cannot install that bridge. The graph shows a relaunch message if it finds the older bridge. It needs no session-state daemon restart or Pi `/reload`.

## Org plans teams and changes reporting

Org shows the current workspace's organization: its name, people count and recent work above a conventional top-down reporting chart, with the **People** directory beside it. The directory's compact rows show identity and role, status and manager, with a filter and explicit profile, message and person-menu actions; selecting a person in either the chart or the directory highlights them in both. It reuses the existing profile panel rather than opening a separate detail screen. In the chart, drag empty space to pan, use **Zoom in**, **Zoom out** or **Fit**, and collapse or expand reports. Zoom and pan stay local to the focused chart. Each tree's **head** has no manager; a **branch** is one person and everyone reporting to them, at any depth. **Lasting people** are ordinary Pi sessions, as distinct from temporary peers created for a program. Temporary program peers and departed people stay outside the editable roster. A real person's card opens their existing profile without reading or acknowledging their conversation; a planned position shows catalog role and goal details, not an invented personal history.

### Names are local display preferences

Right-click the workspace or organization name and choose **Rename**. With the name focused, **Shift+F10** or the keyboard's context-menu key opens the same menu. Up/Down or Home/End move between menu actions; Enter or Space activates the focused action. Escape closes the menu and returns focus to its trigger. The inline editor appears only after choosing Rename. **Save name** persists the display preference on this device; **Cancel** or Escape leaves it unchanged. A blank name restores the default. The workspace heading is independent of any person; organization names are keyed by the real head's stable ID. None of these actions renames Pi sessions, changes reporting or rewrites task/thread history.

Chat presents whole-organization channels as `org-<name>` and direct-report channels as `team-<name>`, with lowercase, hyphenated labels. Right-click a channel row to rename its head's organization display preference without opening or reading the channel. Related organization and channel labels update together. Their stable runtime IDs, membership and unread cursors remain unchanged.

### Work gives each team context

The organization heading shows a compact work summary: a recent task title and counts of open/completed work. Click the organization's name to open its recorded work in a bounded modal, with independently scrollable task list and detail. Right-click the same name for **Rename**. On person profiles with recorded work, **View all** sits at the right of the **Work** heading and opens the same history modal. A task's **anchor** is the organization head recorded when that task was registered. Team history groups tasks by that recorded head, not by where their participants report today; moving a person does not rewrite their earlier team's work history.

Profiles show **Recorded work** from that person's actual assignments, including tasks from other organizations, labelled with their recorded organization. Assignment outcomes such as assigned, assignment finished and unassigned remain separate from the task's own status: finishing one person's assignment does not mean the whole task is completed. Empty history and unavailable history have distinct messages. Select a task title in the history modal to read its task document; browsing metadata alone does not read task content, transcripts or channel history. **Close** dismisses the profile.

Use **Search people, teams, and work** within the current workspace. People match names, roles, current task and team; work matches recorded task metadata, including work recorded in another organization by someone here. Results open a profile or explicitly **Read task**. This is not a search through conversations or task-document bodies. **Close search results** or Escape closes the results.

### Change reporting without changing work

Drag a branch onto an eligible manager, or open the person's profile and select a manager in **Reports to**. Selecting a different value opens confirmation directly; choose **Independent** in the same selector to make the branch its own organization. Dropping on ordinary empty space does not split a team. Review **Change reporting?** and choose **Confirm move**, or **Cancel** to restore the current manager selection. The dialog keeps any refusal visible and blocks duplicate submission while applying. The branch's internal reporting lines remain intact.

These are operator actions. An agent's native `move` remains within its organization. The runtime validates the current lasting branch against the people shown when the change was proposed. An unexpected new lasting report makes the operation stale; review and retry. A temporary person cannot be selected as the branch head or new manager, but temporary descendants follow their existing parent and still participate in cycle and work-safety checks.

A move preserves identities, roles, hire dates, assignments and focus. A task keeps its originally recorded organization head as its **anchor**; its current organization is the tree that anchor now belongs to. If a move would newly separate an unfinished assignee from their task's organization, it is refused with the blocking task IDs. Finish the work or explicitly hand it off through the existing assignment tools first. Moving an entire organization under another head keeps its recorded task anchor with its assignees, so it does not create that separation. Existing invalid assignments are not silently repaired or used to block an otherwise safe move.

An independent branch remains independent on reconnect or call-in: a recorded null manager wins over an old launch flag. Runtime reporting, prompt identity, channel membership and later close notices follow the recorded tree.

### Person actions

Right-click a DM, VIP or sleeping row for its person actions; with the name button focused, Shift+F10 or the keyboard's context-menu key opens the same menu. The sidebar has no extra menu buttons. DM headers, profiles and People directory rows retain their person-menu buttons. In the Org chart, right-click a real person's card, or focus it and press Shift+F10, for the same actions. Opening the menu does not read or acknowledge a conversation. Organization-name work history and Rename remain separate controls.

**Send home** preserves members and incorporated roots, including their history and reports. An unincorporated root instead requires a choice: **Incorporate and send home**, or **Send home and dissolve** after acknowledging permanent organization removal. Dissolution lets the settled tree go without handoffs and deletes owned raw sessions. Busy-turn interruption is a separate confirmation, not dissolution consent; the backend and runtime enforce that distinction. A person who becomes busy after selection can require fresh interruption confirmation.

**Call in** includes the selected person and any absent managers up to the organization head, including absent ancestors above a manager who is already awake. It never calls in their reports. When additional people would start, review their names and confirm once; a single-person call-in starts immediately. Managers start highest-first. Ordinary call-in can resume existing focused work or queued mail; it does not invent a task or promise that everyone stays idle. An attached tmux terminal must be available for these sessions; without one, Call in refuses before starting anyone.

The result lists each affected person's observed state. A failed or uncertain manager blocks remaining starts, while people already called in stay running. **Retry call in** reconciles the same operation and approved people rather than blindly opening replacement sessions. If reporting or the approved scope is stale, close the result and review a new call-in preview. This is a Workplace action, not a new automatic cascade in the native agent tool or standalone World's existing Call in control.

**Let go** is permanent departure, not reversible Send home. The operator can also let independent or unroled people go; an agent still cannot let an organization head go. The action requires a reason and an explicit permanent-removal acknowledgment. First finish or reassign unfinished work, move reports and settle active delegations. **Request a final handoff** is checked by default. Clear it to skip the final model turn and file, without waking a sleeping person; a running person's current turn can be stopped. The runtime checks responsibilities again before committing departure in either case. Acceptance means the departure request was received, not that cleanup finished; later runtime updates report the outcome. The UI does not remove the person optimistically or let go of their reports.

### Let several people go

In Org's full **People** directory, select individual checkboxes or **Select all people**, then choose **Let go**. Selection includes only the people currently listed; later arrivals are not automatically selected. The confirmation freezes the named people and shows a handoff choice for each:

- **All selected people** (default): each person writes a final handoff.
- **Managers only**: people with a managing role or current reports when the preview opens write handoffs. This uses the same recorded manager classification as the World, not a guess from a title.
- **None**: skip final model turns and handoff files; sleeping people are not awakened.

Enter one reason and confirm permanent removal. Current turns may be stopped. The app sends ordinary operator departure commands, with selected reports first, and waits for each report's completed cleanup before its selected manager. Unfinished work, unselected reports and active delegations still block removal. The batch never adds people, moves reports, reassigns work or rolls back completed departures.

The result retains every selected name, even after the person disappears from the roster. **Accepted** and **cleanup pending** are not **Removed**. Refusals, blocked managers and uncertain outcomes stay visible per person; independent departures can still proceed after another branch fails. **Check and continue** after uncertainty reconciles the same command identities and continues the same confirmed selection, rather than making a fresh removal request. A definite refusal needs its blocker resolved and a newly confirmed batch.

**Hide** retains the batch; **Departure progress** reopens it. Keep the app open while it runs. Switching views preserves it. Reloading loses the memory-only display while the main process can continue the confirmed batch; quitting stops unsent requests. Already accepted departures continue in the runtime in either case. Pending or uncertain batches participate in the existing reload/quit warning. No separate batch daemon or durable batch queue is created.

### Add one person immediately

Use **Add person** in the Org chart's toolbar when the organization's head is awake and manages people. Choose the catalog **Role** and **Repository**, with optional **Name**, **Specialization** and **Goal**. Role details show its mandate and whether it manages, writes or advises. Submitting starts an ordinary Pi session immediately under the selected running manager; a blank name uses native automatic naming. A supplied goal assigns initial work. An omitted or blank goal creates no task and withholds the automatic opening turn: the person is ready for later instructions. It is not a position waiting for Start team.

A refusal before any start remains editable. Once a start has a session identity, an accepted, failed or uncertain response can still have saved that person and their goal. The form retains the identity for inspection and prevents another submission from creating a duplicate. Closing is disabled while the request is in flight. A confirmed person is selected from the actual team; this does not open or acknowledge their conversation.

Specialization is an optional creation-time focus within the fixed role, not a new role or a source of extra capabilities. It persists for that person's lifetime and is visible in their profile. Moving or waking an existing person keeps it unchanged; existing teammates' specialization is read-only when planning.

### Plan first, then Start team

**New team** instead plans positions first and applies them only through Start team.

**New team** is an unstarted plan: choose **Repository** and **Head role**, and optionally supply a **Team task**. Use **Role to add** and **Add role** repeatedly for several positions of the same role, or choose an **Existing teammate** and **Add teammate**. Selecting an existing manager includes their branch. Each new position has optional name, **Specialization** and **Position goal** fields, plus **Reports to**. Existing teammates retain their current work and have no initial-goal field. The head and other planned managers must be able to manage. Planning opens no processes or model turns, and staging an existing person leaves their current reporting line unchanged. Drafts survive tab switches but not a page reload or app restart.

**Start team** validates the plan and prepares managers before reports. Each new person receives a real role through an ordinary runtime start. Initial work depends on the goals you supplied:

- With a team task, each new person receives their position goal or the team task, with the automatic opening prompt withheld. The kickoff addresses only the head, who coordinates the reports through normal instructions and assignments.
- Without a team task, a new person with a position goal receives that work and starts normally. New people with no goal start idle.
- With no goals, setup creates no tasks or automatic model turns. It prepares the people and channel, then reports **Team ready** without a kickoff or readiness post.

Existing people keep their work; retries use recorded identities and command receipts rather than creating replacement people or duplicate goals. Preparation is progressive: applied hires, wakes and reporting changes remain real if a later position fails. There is no automatic rollback. A preflight refusal remains editable only when the runtime journal records no earlier setup action for that plan. Once preparation has begun, keep the same identities and plan: changing a prepared new person's role, directory or goal is refused rather than silently rewriting their work.

Before Start team, the interface discloses that the operator joins the resulting whole-tree channel as a pull participant. Joining does not read its history or advance its cursor. This membership lets normal operator-authored readiness posts use the existing channel access rules.

Withholding the opening prompt is not a universal pause. Replayed startup mail rides a later turn, but new live mail and deliberate Chat or terminal instructions can still start work. Someone already working is shown as active, not interrupted or claimed to be held.

When a team task is supplied, the controller waits for everyone to be ready before sending one kickoff to the head. **Start with ready teammates** explicitly permits a subset once the head is ready. The kickoff is operator mail addressed only to that head, containing the team goal and the IDs of the initially ready teammates. Later successful retries post an aggregate readiness update in the shared channel and explicitly notify only the head. Names in prose are not notification targets; report names and IDs stay out of the aggregate body. It is not a second kickoff. Readiness compares people with that recorded initial roster and earlier notices, not their process start times: a later-arriving existing person can be announced, while restarting an already-ready person does not announce them as new.

After starting, progress and recovery actions appear before the immutable **Setup plan** disclosure. Rows identify each position and any known actual person. **Close team plan** hides it; **Resume setup** or **Resume team plan** returns to the same plan and retry identities. **New team** asks before replacing a retained plan and warns that prepared people and work remain. **Open team channel** navigates to its actual shared channel. Sending the team task to the head means they coordinate the reports; it does not claim the work is finished.

Progress distinguishes pending, preparing, ready, active, blocked, failed and uncertain positions. A missing bridge or an unresolved start receipt is uncertainty, not proof that a person is at home or safe to launch again. Reconcile the recorded process/receipt before retrying. Closing the app leaves prepared people and their work intact. An old runtime without whole-tree channels is refused before preparation with an explicit restart warning; the controller does not restart it.

## Chat works with live sessions

### The desk, Threads and Activity

Chat opens at the **Desk**: a topic channel where the operator talks to the whole organization and a dispatching coordinator listens. Every post there notifies that coordinator, who is on call, so an away coordinator wakes for it. The desk is the runtime's `desk` preference (`{thread, person}`); without one, Chat offers to open the desk with a root coordinator, or to hire one. The desk's channel is not repeated under Channels. Above the conversation, **In flight** shows each task someone holds now; choosing one opens its task thread beside the desk.

**Threads** lists every task conversation, live work first, then open, then closed, by latest change; opening one shows it in the side panel, where the operator's reply reaches everyone working on it. **Activity** collects what needs the operator, most blocking first: open questions, escalations, unseen results and unread mail. Below them, **Outside** lists his Slack, GitHub, Jira, Azure DevOps, calendar and email activity as the runtime reads it, one row per PR, issue or Slack thread with the desk's decision on it; source chips and Undecided only filter it, Sources chooses how each source is followed and lists the rules, a row opens its page, and its menu makes a rule (hide a person or place, stop triaging a kind there, always triage a place). **Notes** lists what the organization learned and the threads the scout connected, with search. **Canvases** are his own pages, as in Notion or Slack: a searchable list beside the open page, Markdown underneath, `/` at the start of a line for headings, to-dos, lists, quotes, code and dividers, autosave, pin and delete. When someone else wrote in the open canvas since he loaded it, he chooses Load theirs or Keep mine. Conversations group consecutive messages from one author, separate days, and keep search, page size and catch-up behind compact header controls.

The sidebar lists channels, **VIPs**, direct messages and sleeping people's retained histories. VIPs are the heads of organizations with at least four current lasting people, counting the head and people at home. Those heads appear only in VIPs, including when asleep; selecting one opens the same ordinary DM or retained history. Grouping uses organization metadata without reading conversations. A small **Working** activity icon beside an awake person's name follows their current working status in both VIPs and ordinary DMs; idle, asking and sleeping people have no working icon. It is separate from the presence dot and unread indicator. Search filters the available names and channels; it is not a server-side transcript search.

A direct conversation is the person's actual Pi session. Its transcript, streamed replies, questions, instruction timing and receipts use the same conversation machinery as World. What you send depends on its current state:

| State | Controls |
| --- | --- |
| Idle | Send an instruction |
| Working | Redirect now, Tell it after this, or Stop with confirmation |
| Asking you | Answer the structured question; terminal-only questions say so |
| Sleeping or retained former history | Read-only history |

The DM header's [person menu](#person-actions) also exposes Send home, Call in and eligible permanent departure without leaving the conversation.

Consecutive agent responses share a header only while each response is less than five minutes after the previous one and on the same local calendar day. A gap of five minutes or more starts a new header, as does the first unread response in a DM. World **Talk to** uses the same time/day grouping for the same session. Your messages still have individual headers; matched tool results stay inside their calls and do not extend the response grouping window.

A single streamed response stays whole, even if later text arrives after a long pause. Its initial time is the first received text; when it finishes, the saved entry's timestamp replaces that time and grouping is recalculated without moving the paragraph you are reading. Separate responses within a group retain their own text blocks under the first response's header and time.

When a person opens a browser page (`explain_change`, `sign_off_code`, `sign_off_document`, `sign_off_task`), its DM shows a small page card with **Open here**, even with tool calls off. **Open here** shows the live page in place of the transcript, with **Back to conversation** and **Open in browser**, while the rest of Workplace stays as it is. The page opens in Workplace's light or dark appearance and follows the light/dark toggle while open, without reloading, so quiz answers, tutor chat and annotations stay. A page that has closed (a sign-off that was submitted, or an explanation whose session ended) says so instead. While Workplace has focus, these tools do not also open the system browser.

**Tool calls off** shows only written assistant/user text. Thoughts, calls/results, mail, notifications and historical diagnostics remain in the underlying history and are available with details on. Current operation failures still appear where you can act on them. The compact activity line shows tool detail only while a tool actually runs; a retained old command is not current activity.

### Unread updates respect where you are reading

A running person's bold name and small round dot indicate an unread session update. This is a run-level update flag, not a count of individual messages. The Chat rail counts unread conversations: DMs with an unread update and channels with unread posts.

An embedded DM acknowledges a result only after its current newest page loads successfully, the window is focused/visible, and you are at the latest reading position. Incoming replies keep an older reading position still. A New boundary and Jump to latest control help you return. A failed read leaves the update unread; leaving Chat stops the hidden reader from acknowledging later results. An inline browser page also leaves replies unread behind it. **Back to conversation** restores your reading position and acknowledges only when the usual latest, focus and history-read conditions hold.

### Profiles are observation, not conversation reads

Names in messages open the identified person's conversation. Avatars open profiles. Identity comes from the recorded session ID, not a guessed display name; unavailable authors and the human operator are not invented as Pi sessions.

Profiles show observed role, status, focused work and record. Record and each Self field have independent 200-character previews with See more/See less controls. Full Self loads only when requested by a profile, grouped under My story, How I work, What I hold myself to, and The people I work with. Opening a profile does not read a transcript or mark a conversation seen.

**Hired** means the runtime recorded a successful new hire. Unknown historical hire dates stay unknown; **First seen** is the separately labelled earliest runtime observation, not a reconstructed hiring date. Known hire dates survive reconnects, reopening and manager changes. Avatar colors follow the stable identity across views and name changes.

## Channels distinguish reading from joining

Manager channels (`team:<manager-id>`) include that manager and their direct reports. Whole-tree channels (`organization:<head-id>`) include a head and its lasting descendants, including people at home. A whole-tree channel stays anchored to its original head after a merge; a later split reuses that head's existing channel, or creates one when absent. The larger organization also gains the incoming branch as ordinary members. Messages stay in their original channel; reporting changes copy no history. Explicit invitations survive moves.

Use the Channels header control to discover channels by purpose, scope, following or archive state, or create a topic channel with an explicit organization scope. Topic channels preserve that recorded branch through reporting changes; discovery and inspection do not join. The sidebar includes followed topic channels beside the existing structural channels.

Access, following and attention are separate. People in a topic's recorded scope can read and post without following. **Join** adds it to catch-up; **Leave** stops following while preserving scope-derived access and explicit invitations. Invitations grant retained-history access and join the invitee. Removing an invitation reports any access that remains through organization scope. Neither membership change reads the conversation or launches a sleeping person.

As in Slack, a conversation is read when the operator looks at it: while the window has focus and the conversation shows its end, its newest message counts as seen, including posts that arrive as he watches. Reading older pages and searching mark nothing; new posts then wait behind **New messages - jump to latest**. Shift+Escape still marks every conversation read. The New messages boundary comes from the recorded cursor, never unread-count arithmetic: sequences are global, and a channel post does not advance the sender's cursor.

Channel posts are quiet by default. Select explicit **Notify** recipients when their attention is needed; names in prose are just text. Mail replies still address current members. Enter sends and Shift+Enter adds a line. Channel Markdown keeps raw HTML and unsafe links inert, does not fetch remote images, and uses the same explicit opener policy as session conversations.

The conversation's **Actions** expose invitations, removal and permitted lifecycle changes. A message's pin action makes that ordinary authored message the current-context reference. Archive records a conclusion without claiming consensus or completed work; reopen records a reason. Archived channels remain inspectable and their pins can be changed by authorized participants. Task conversations and structural channels retain their own audience/lifecycle rules.

While focused at the latest posts, the reader can inspect new arrivals; reading older content or losing focus leaves them behind the explicit latest control. A pending or uncertain send keeps its original attempt and draft. **Check outcome** looks up that attempt without sending again. A missing record is not proof that an earlier invocation never arrived; preparing a fresh attempt requires an explicit duplicate-risk acknowledgment.

## Mail is durable correspondence

Mail uses the operator's actual inbox and thread readership. It is not a live session instruction surface.

- **Inbox** lists participating nonchannel threads and their unread-message counts. Shared channels stay in Chat rather than appearing twice.
- Opening a thread shows its recent messages and, when its end is in view, marks them read. Reply sends to the current members through the same recorded communication path.
- **Compose** sends a new thread to the selected person, awake or asleep, with the fixed subject `Message from the operator`. Its attempt identity, recipient and body remain available for receipt recovery; a retry does not invent another thread. Recipient and body stay while closing/reopening Compose during this app lifetime.
- **Sent** shows outgoing delivery records. **Activity** shows organization delivery traffic. These records are not fabricated complete threads.
- Mail search filters available subjects and delivery text.

Sending, posting, answering or instructing is a real operator action. The interface shows the existing accepted/delivered/applied/failed receipts; accepting a command is not proof that its task completed. Disconnection retains the last snapshot, marks the connection state and disables operations that require the runtime.

## Code edits local files explicitly

Choose **Code** and a known repository, or enter an absolute local directory. The file tree opens existing UTF-8 text files in Monaco. Explicitly opening a non-text file, including a PDF document, or a file with unsupported text encoding uses the default system application instead; executable/script targets retain the existing Finder reveal protection. Missing, unreadable or unsafe paths remain errors. Metadata checks and background refresh never open another application. Open-file tabs and unsaved buffers remain when switching Workplace views or repositories; they are not saved to disk merely by changing selection. Use a tab's close icon, or right-click for **Close**, **Close others**, **Close all** and **Copy relative path**. Closing dirty files requires an explicit discard confirmation; cancelling preserves them. Bulk close applies to the current repository only.

Use the file-search action or Cmd+P/Ctrl+P while Code is active for **Quick Open**. It ranks filenames and relative paths, not file contents; choose a result to open it in the existing editor. The **Linked worktree** selector opens another existing working directory for the same Git repository. It does not check out a branch or create a worktree. Each opened directory keeps its own open buffers.

Use **Save** or Cmd+S/Ctrl+S to write the selected file. Saves compare the disk version with the version you read. If another process changed it, saving is blocked and your draft stays intact. **Review disk version** shows the competing content. **Keep my draft** accepts that reviewed disk version as the comparison base while retaining your text; it writes nothing. A later **Save** can replace that version, but still refuses any newer disk change. **Discard draft and use disk version** instead replaces the draft with the reviewed content. A refresh or focus check can load disk changes when the buffer is clean. Symlink/path checks keep access within the chosen workspace, and saving through a symlink is refused. The editor handles existing text files; its controls do not create or delete files.

**Files** in the toolbar shows or hides the file tree. The editor's own command palette (F1) holds editor commands such as **View: Toggle Word Wrap** (Alt+Z; wrap starts off). It also holds four agent actions, which are on the right-click menu too:

- **Agents: Ask the Desk** mails your question to the desk person.
- **Agents: Ask Whoever Wrote This** mails the agent session that last edited or wrote the file and is still in the organization, found from recorded tool calls. A person at home reads it when called back in.
- **Agents: Review This** captures a working-tree review scoped to the file, owned by the desk person, with your text as intent.
- **Agents: Fix or Change This** mails the desk person a change request to hand to an engineer.

Each action sends the file path and line range, plus the selected code when there is a selection. Its thread opens inline under those lines: replies (or the review's findings) appear there, you can reply in place, and the same thread is in Mail. Inline threads stay with their file while Workplace runs.


### File references

Recognized local file paths in DMs, mail and task-history views receive a subtle wavy underline once the file is validated. Activate one to open text in Code or a non-text file in its default system application, retaining existing editor buffers and drafts. Activating a task-history path closes that modal; text files receive editor focus. Normal web links keep their existing behavior. Inline-code and quoted paths can contain spaces. Plain-text mail keeps its surrounding quotes or backticks; Markdown keeps its normal inline-code formatting.

Absolute paths and `~/` paths do not depend on Code's currently selected repository. Relative paths need an explicit source working directory, such as the DM person's directory or a task's project; unknown or ambiguous contexts stay plain text. Relative paths remain inside that directory. Conventional `:line[:column]` references select that editor location, while a real filename containing the suffix takes precedence. Validation checks regular files and containment without reading their contents or crawling directories; content is read only after activation. A file removed afterward produces the existing Code read error.

### Embedded terminal

Choose **New terminal** in Code to start a real local pseudo-terminal in the selected directory, using your configured interactive login shell. Opening Code or showing an empty terminal panel starts no shell. Sessions retain their own directories when you switch repositories, Workplace views or hide the panel; the selected directory is only the default for the next new terminal. The terminal viewport uses one high-contrast dark palette in both light and dark app appearances; its surrounding controls follow the app theme. These shells are not Pi people, do not attach to existing tmux sessions and are not restored after the app restarts.

The close/trash action hangs up that terminal. Switching to World retains terminals just like the other tabs. Reloading the page or closing the app hangs them up only after you confirm leaving. A page crash also closes its terminals. Live sessions participate in the existing native leave warning, while exited tabs do not. Hangup follows ordinary terminal semantics: foreground work normally ends, but deliberately detached or `nohup` jobs may survive. Commands run with your local user permissions and can change files or other system state.

## Git manages a repository

Choose **Git** for one repository or worktree at a time: pick a known repository, a linked worktree, or enter an absolute path. Everything runs the machine's `git` as you, with your configuration, credentials and hooks. The view refreshes when it opens and when the window regains focus.

- The **graph** lists commits newest first with lanes, merge curves and branch, remote and tag labels; **Load more history** pages further back. A **Working changes** row sits on top while anything is uncommitted.
- The **sidebar** lists local branches with ahead/behind counts, each remote's branches, tags, stashes and worktrees, with a filter. Double-click a branch to check it out; checking out a remote branch creates a tracking branch. Right-click a branch to merge it, rebase onto it, branch from it or delete it (when Git refuses because of unmerged commits, a second confirmation offers a force delete); right-click a stash to apply, pop or drop it, and a tag to delete it.
- Select **Working changes** to stage, unstage or discard files (discard asks first and removes untracked files) and to commit with a summary and description, optionally amending; Cmd+Enter commits. Select a commit to see its message, author, parents and files; a file opens its diff with old and new line numbers, and Escape returns to the graph.
- Right-click a commit to check it out detached, branch or tag from it, cherry-pick, revert, copy its SHA, or reset the current branch to it (soft, mixed, or hard after confirmation).
- The toolbar fetches, pulls and pushes (a branch without an upstream is pushed to `origin`, or the first remote, and tracks it), creates a branch, and stashes or pops. During a merge, rebase, cherry-pick or revert a banner offers **Continue** and **Abort**.

Network commands use SSH in batch mode, so a key that needs a passphrase prompt fails with Git's message instead of waiting. Failures show Git's own output.

## Knowledge explores repository context and wiki links

Choose **Knowledge** and a repository, or enter an absolute directory. Switch between **.context** and **.wiki** in its toolbar:

- **.context** shows a node for each context file's source path. **Coupled**, **Verify** and `[[wiki]]` links have distinct edge colours. A linked source with its own context selects that context; other targets remain selectable file nodes. Hollow nodes mark missing or unavailable targets.
- **.wiki** shows pages and resolved `[[slug]]` or `[[slug#Heading|label]]` links. It uses the same case-insensitive slug, heading and ambiguity rules as the [wiki tools](wiki.md). Warnings report unresolved or unsafe links rather than choosing an ambiguous page.

The graph is drawn like Obsidian's graph view: nodes grow with their number of links, folder clusters share a colour (in dark appearance they glow, so dense clusters read as nebulae), and links are faint threads. When it opens, the layout blooms from a spiral and the view follows it until you move it. Labels never overlap: the overview names the biggest hubs, and more names fade in as you zoom. Folders add no tree edges. Drag empty space to pan, scroll or use **Zoom in** and **Zoom out**, and drag nodes to rearrange them. **Fit graph** brings the whole graph back into view. Hover or select a node to light its neighbours and their names and dim everything else. Use **Find a node** to search full paths and select a result.

Selecting a node opens the Markdown reader with incoming and outgoing **Links** that select their targets. For context nodes and available source-file targets, **Open source in Code** uses the existing file-reference route and retains Code's other buffers. The reader uses the same escaped Markdown renderer as conversations; raw HTML and remote images do not execute or load. A target without context has a clear no-document message.

Knowledge mounts on its first visit and retains its mode, graph, camera and reader across app switches. The force simulation pauses while hidden. Repository and mode changes read the new graph; **Refresh** rereads the current one after files change. There is no filesystem watcher or backend cache. Graph and content APIs are query-only, validate repository containment, and follow no context or wiki symlinks. Missing `.context` or `.wiki` directories show empty states. Reloading the app discards the in-memory graph; the shared repository choice remains on the device.

## Reviews shows the captured code-review queue

Choose **Reviews** for the same durable assessment queue as `/reviews`. The red number on its rail icon counts reviews whose state changed since you last saw them (a new review counts too); selecting a review marks it seen, and **Mark seen** clears the rest. Updated cards carry a dot and their previous state.

The list shows a card per review: state, title, repository and branch, findings, elapsed time (or pass progress while reviewing), cost and owner. **All repositories** shows every review; pick one repository to narrow it, and **Hide addressed** drops reviews whose findings all have a response. The selected review shows its owner, cost and assessment, a progress line from queued through planning, inspecting, merging duplicates and settled, and tabs for the summary, findings, mail (with a comment box), the running passes' log and the retained evidence (target, source, plan, coverage, attempts, decisions, configuration, freshness). **Analytics** shows cost by model and phase. Cancel and Resume ask first; **Ask for more** authorizes a concrete additional question against the same capture.

**New review** captures first: choose the repository, the target (working tree, staged, commit, range or branch), an owner from the roster and optional intent, preview without reviewers, then **Queue this captured identity**, which authorizes reviewer cost and binds admission to that digest. An uncertain capture can retry only its original request. Closing the app does not undo runtime work.

Browser approval displays and binds the captured digest, assessment revision and limits. A later edit does not inherit that approval, and only the human browser verdict can record operator sign-off. See [Captured code review](code-review.md) for source/configuration boundaries, recovery and evidence limits. An old runtime needs updating before the new queue reader becomes available.

## Issues reads Jira, GitHub or Azure DevOps and delegates work

In **Settings > Connections**, choose the **Issues source**: Jira, GitHub or Azure DevOps. The explicit choice stays on this device across reloads. Without a saved choice, Atlassian sign-in selects Jira; otherwise Issues uses GitHub. Azure DevOps is never selected for you. Only one service is shown at a time. Switching sources retains each service's current query, selected issue and delegation drafts during this app lifetime.

Choose **Issues** for unfinished issues **Assigned to you**, or switch to **Search all** and submit a title or key to search accessible issues regardless of assignee. Typing alone sends no request. Jira reuses Agent Workplace's existing Atlassian sign-in; missing credentials open **Connect Jira**. GitHub reads through the existing `gh` CLI sign-in, lists up to 50 results ordered by latest update, and supports GitHub search qualifiers. GitHub keys include the repository, such as `owner/repo#7`. Azure DevOps uses the organization and projects from Settings and the existing Azure CLI sign-in; it does not store a token on disk. Assigned work is unfinished items whose state is not Closed, Done, Removed or Completed, up to 50, newest change first. A process that uses a different completed state name can still list that item. Search matches the title, and a work item id is opened even when the title search would miss it. Keys are the work item id, such as `42`. Selecting an issue loads its description and comments, with **Open in Jira**, **Open in GitHub** or **Open in Azure DevOps** opening its service in your browser. GitHub issue descriptions and comments are shown as plain text; this view makes no GitHub issue writes. Azure DevOps descriptions are HTML; comment HTML is shown only when the service rendered it, and markdown comments stay plain text.

To delegate, choose an actual **Person or team head**, enter **Goal and context**, then **Send instruction**. This sends that Pi person an instruction containing the issue context; it does not assign the issue in Jira or GitHub or automatically choose a coordinator. Accepted, delivered and applied receipts describe instruction delivery, not completion of the requested work. **Open conversation** takes you to that person's existing Chat.

Recipient/goal drafts and in-flight receipt tracking remain when switching issues, closing the detail or changing Workplace tabs during this renderer lifetime. Jira status changes, and Azure DevOps comments and status changes, use the service's current transitions and require **Send as you** in the confirmation dialog. Cancelling or leaving an unsent confirmation sends nothing; an already-sending write retains its result. Azure DevOps rechecks the configured organization and the item's project before sending; a changed connection or moved item requires fresh approval. Saving or clearing a connection retires its cached sign-in and pending approvals, even when the same values are saved again. If the connection changes after a write was attempted, check the described work item before retrying; the remote write may already have completed. State changes also test the revision read when preparing confirmation, so an intervening edit is refused. Comments keep the modern Comments API: a project move in the short interval after its final check can still put the comment on that same item in its new project. Delegation itself does not write to Jira, GitHub or Azure DevOps.

## Ownership and development

The session-state runtime remains the database's only writer. Agent Workplace's backend reads it query-only and sends commands over the existing socket. Pi transcripts own session history; runtime threads own mail/channel history and cursors; assignments and task files own work. Workplace adds no mirror database or parallel delivery engine.

Code uses `web/workplace-code.tsx`, `web/workplace-monaco.ts` and the query/file boundary in `src/backend/workspace.ts`; its editor and language workers ship in the built assets, without a CDN download. Git lives in `web/workplace-git.tsx` over `src/backend/git.ts`; Reviews in `web/workplace-reviews.tsx`, its badge in `web/workplace-review-updates.ts`. Quick Open uses `web/workplace-quick-open.tsx`; the embedded terminal uses `web/workplace-terminal.tsx` and `src/backend/embedded-terminal.ts`. Ghostty's JavaScript and WASM ship in built renderer assets; `@lydell/node-pty` remains an external runtime npm dependency so its native platform addon resolves normally. Issues lives in `web/workplace-issues.tsx` and reuses the Jira/GitHub/Azure DevOps/sign-in/delegation APIs. Connections lives in `web/workplace-connections.tsx`; `web/workplace-issues-source.ts` shares its device-local source choice with the retained Issues readers. Local display names live in `web/workplace-names.ts`.

The React entry is `apps/agent-workplace/web/entry.ts`; Workplace lives in `web/workplace.tsx` and `web/workplace.css`. Org's view lives in `web/workplace-org.tsx`, its team overview/hierarchy in `web/workplace-org-chart.tsx`, reporting confirmation in `web/workplace-org-confirm.tsx`, and immediate recruitment in `web/workplace-add-person.tsx`. `web/workplace-work-history.tsx` presents recorded work, while `web/workplace-org-search.tsx` searches snapshot metadata. Its query-only command controller is `src/backend/org.ts`, with public DTOs in `src/org.ts`. Profiles live in `web/workplace-people.tsx`; session rendering remains shared with World. All pages use the narrow typed preload API. Electron allows only the exact internal World/Workplace routes and delegates explicit external link opening through the existing policy.

Build with `npm run build:workplace`; committed `dist/` must match source. See [development](development.md#agent-workplace) for focused browser/backend checks. Historical design and evaluation evidence remains in the ledger; this page owns current product behavior.
