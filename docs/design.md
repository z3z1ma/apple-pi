# Interface design rules

These rules govern the human interface in `src/ui/`. The values live in `src/ui/tokens.css` and `src/ui/palettes.ts`; this page says what they mean. The agent-facing core (tools, prompt, host facts) is not covered here and is not changed by interface work.

## The one rule

**A reader can tell what the host recorded from what somebody wrote, before reading a word.**

- A fact is something the host recorded: a state, an id, a time, an exit code, a reading, a cost, command output, a host note, who sent what to whom, a choice the human made. Facts are set in the monospace face, small and quiet.
- Words are what an agent or a human wrote: prose, a message body. Words are set in the sans face at reading size, directly on the page.
- The difference is carried by typeface, size, weight, tone and spacing. It is never carried by a box, a tinted background or a dashed border around text.

## Say less

- Controls describe themselves through labels, layout and state. No tutorial copy, restated labels or preemptive caveats. Show a short status when it conveys an outcome, error or blocker the controls cannot.
- A label exists only where a value alone would be ambiguous. Keys live in the `?` sheet and on the control itself, not in sentences.
- Empty states say what is absent in a few words. They do not teach.
- Detail that few need (a revision, a file path, an id) is one step away, not on the face.

## History without bound

This is a daily tool. Its record only grows: agents, tasks, terminals, commands, messages, tokens. Nothing in the interface may get worse because the history got longer.

- No list on the face grows with history. What is on the face is bounded by what is live or what needs the human. Everything else is one folded count, its own page, or search.
- The page never asks the host for a whole history. It asks for what it shows.
- Every number has room to grow: a cost in thousands, tokens in billions, an age in weeks, an entry number in tens of thousands.
- A time axis shows the span the human is working in. Older time is reached by moving the span, not by squeezing it.
- A mark is not repeated down a list. If every row carries it, it says nothing and it goes.
- What the human comes back to after days away is what needs them and what changed, not everything that exists.

## Names, input and things that pile up

- Nobody is asked to name anything. The host derives every name. An agent has one short word, given by whoever started it or by the host, and a purpose line: the first line of the message that started it. A terminal is named by its agent and what runs in it. A task is named by its title; its description is `task.md` in its directory. A view is named by its file name in Title Case.
- A name is an address among the agents that can still run. It does not change after it is given. When an agent is retired its name is free again; in the record, a name means the agent that held it at that time. The supply of names has no end.
- Where a name is typed, case does not matter.
- The interface asks for input only when no obvious answer exists. A field has the obvious value filled in. A form that only restates what a message to an agent would say does not exist: a task is worked out with an agent or by agents, not typed into a box.
- Everything is found by one search: agents by name and purpose, tasks, views, terminals, commands, records.
- What has ended leaves the face by itself and stays reachable: a closed task and a done agent fold to one count; an exited terminal is found by search; a finished command stays in its agent's record and on the time axis. The machine shows only what runs.
- An agent that will not be needed again is retired: by the human, or by the agent that started it. Retiring reaches every agent it started. A retired agent cannot run again; its record stays and is found by search. The host does not retire anything by itself. An owner can authorize the connected browser to retire eligible inactive agents on Leave periodically; this is off by default.
- Tasks have their own page: one dense list grouped by state (in work, ready, blocked, draft), nested by parent, closed ones folded to a count. The rail holds only a link to it. A board is a view an agent can make.

## Look

- The default Apple Pi palette uses white, near-black and pure grey grounds. Named palettes can tint the grounds and ink. Use only semantic tokens in components so surfaces, signals, focus and selection stay coordinated.
- Preserve code syntax and Git’s visual vocabulary in both light and dark modes. Use color for branch paths, file status and change counts, and restrained diff highlights behind changed lines and words. Unchanged code and space outside the file stay on the page ground.
- Dark is designed, not inverted: three grounds (page, raised, edge) give depth, agent hues are lighter, and an agent-made view follows the theme.
- Ink is the accent. Edges are 1px hairlines. Corners are square. The only shadow is on layers that float above the page, and every floating layer has it.
- No dashed borders anywhere.
- Bold where it matters: primary actions and recorded marks are solid ink blocks. Everything else is quiet.
- Chrome is finished in detail: the host bar, meters, state rings, selection, key hints and counts are drawn with care, not left as plain text.

## Trust

- Host chrome (the top bar, Stop, host identity, the addressee in the composer, Needs You) looks different from anything an agent authored and keeps working when an agent-made view breaks.
- An agent-made view reads as part of the interface: a page with its own name, reached like any other place. It carries no "agent-made" label, no file suffix and no glyph. On its page the maker's own mark sits at the end of the host line; its file and its revision are one step away. Nothing it draws can reach the host chrome, and the host's own controls (Stop, the composer, Needs You, a recorded choice) are never drawn by a view.
- A pressed, picked, approved or sealed look is used only for something the host recorded.
- A human choice, a peer's endorsement or objection, and silence are separate attributed records. Nothing is tallied.
- Stop is always reachable: Stop all in the top bar, Stop on every agent.
- Every element shows something the host records. If the host does not record it, the element does not exist. An estimate is labelled as an estimate.

## Meaning of each visual device

Each device has one meaning. Do not use it for anything else.

| Device | Meaning |
|---|---|
| Saffron, as a small mark, never a background or a frame | Needs the human |
| Red, as a mark or a word, never a frame | Failure, Stop |
| Green | Live, exit 0 |
| An agent's hue | That agent's mark and its lane |
| The hues in order, in a chart that charts no agent | That chart's series, slices or tiles |
| Faint grey with a 2 px ink bar at the left edge | Chosen row or entry, in the record, the rail, tasks, the palette and views. A click chooses and never draws an outline; Escape, a second click or a click on empty space clears it; selecting text does not choose. Keyboard focus draws an inset ink edge |
| Ink bar at the left edge of a navigation row | The place you are in |
| A drawn icon | A built-in place in the navigation. Each is different; a place an agent made has none |
| Ink tick on the score | A checkpoint |
| Hatched fill | Pending or not recorded (a queued command, a private interval) |
| Solid ink block | Recorded by the host, or the primary action. A count is never a block |
| Solid ink disc | The human. Agents are square marks in their hue |
| Motion | Work in progress |

Agent hues are distinct from each other and stay away from saffron, signal red and signal green. Keyboard focus stays visible on the control itself; it does not outline the whole surrounding surface.

## Places

- **The score** is one strip under the top bar on every view: a thin lane per agent in its hue and a lane for the human, over the trailing 24 hours. It marks only what matters at a glance: a wait for the human (saffron tick), a failure (red tick), a checkpoint (ink tick), a fork. Messages between lanes and labels appear on hover and in the full Time view. Its height is fixed; lanes share it. The trailing window advances even while idle. The Time view can widen or narrow it with a window selector, or pan and zoom to an exact historical range; the score stays on the trailing day. A click opens the entry.
- **The floor** is a grid of desks that fills the view: one agent gets the whole floor, six get three by two. A desk has a fixed frame; its live text is anchored to the bottom and clipped from the top, so its controls never move.
- **Needs You** is a solid ink tile in the top bar at every width when something waits, and it is still when nothing does. The `n` key opens the oldest item as a sheet over the current view, with its evidence and the host's own controls to answer, choose or open the terminal; answering moves to the next item.
- **The record** is one column of entries. Output hangs on a hairline rail with line numbers in the gutter, the exit state as a mark at the rail's end and the fold count on the rail. Output has no fill.

## Words

- The interface says **agent**. "Trajectory" is a word for the code, never for a human.

## Attention at scale

The workspace must read as well with a thousand historical agents as with two. The rail and floor show the human's working set, derived from host facts and local attention preferences:

- An agent is **quiet** when it is settled, asks nothing, and the human has seen everything it wrote. Everything else is **active**.
- **The rail** is a tree by origin: an agent sits under the agent that started or forked it; the agents the human started are the top level. A parent row carries a roll-up of its descendants (how many work, how many are quiet, and a saffron mark with a count if any of them asks). A subtree in which everything is quiet, or with five or more visible descendants, folds to its roll-up line by default unless a descendant is pinned; the human can open it. The path to the current record remains visible, and Needs You remains independent of folds.
- **The floor** holds desks for active agents. The order is set when the human arrives: what asks them, what failed, what was cut off, what works, then the rest. While they look, a desk already there never moves and a new one takes the next free cell. The floor has two densities, desks and rows; in rows forty agents fit one screen. The first row is never empty while agents remain in the working set: its free cells hold the quiet agents that worked most recently, drawn as quiet desks. Other quiet agents sit on **the bench**: one line of marks with names under the desks, each a link to its record.
- **A pin** is the human's own mark on an agent. A pinned agent keeps its desk and its rail row whatever its state. Pins are recorded by immutable agent id in the workspace, like view pins, and survive host restarts and new browser origins.
- **The score** is the Time view's lanes at the strip's height: a lane for each agent that worked in its span, in the rail's order. One crosshair runs through all lanes at the pointer.
- An agent becomes quiet only through the human's own act (reading it) and becomes active through real work. Quiet is not a prerequisite for automatic leave.
- **Leave** is a reversible presentation state, not retirement, deletion, or a read receipt. Delegated workers age out after one hour of settled inactivity even if unread. Agents started or directly addressed by the human age out after four hours if read, or eight hours if unread. Pins, live work, requests, pending choices, failures, and interruptions protect agents from automatic leave. Automatic aging is reevaluated every 30 seconds while connected, on navigation, and when the application regains focus; the open record remains visible and real new activity brings an agent back immediately. Agents on leave remain searchable and can be restored. The records, tasks, addresses, and execution semantics do not change. You can put stopped, idle agents on leave even with messages queued on hold; running agents, unheld queued work, live commands, terminals, requests and choices stay visible. Restore brings the same agent back without resuming or marking it read.
- **Retire** is permanent: the agent and the agents it started can no longer run. Their names are free, private directories removed, task participation ends, and their records remain searchable by immutable id. Both actions are available from the agent menu; the rail footer provides Leave (resumable agents) and Retired (read-only records). Whether the human has addressed an agent affects only automatic leave timing, not which action is available.

## Writing to agents

- The composer is one field. `@` opens a typeahead (agents with their live state, tasks, files, a new agent); arrows and Enter pick, Escape closes.
- A mentioned agent receives the message. Recipients are shown as chips above the field, and Send names them. There is no separate recipient field.
- Starting an agent is writing its first message to "a new agent". A name is optional; the host gives a short distinct one.
- Evidence the human picked (lines, entries, files) shows as chips and travels as exact references. File completion accepts relative paths (`@./`) and absolute paths (`@/`) within the host’s allowed directories.
- A draft survives leaving the view and returns with its addressee. Up in an empty field recalls the human's last message to that addressee.

## Agent-made views

- A view is a place in the interface, named by its file name in Title Case without the suffix and opened as a page.
- A view has one of two homes. A view in a task's folder is a tab on its task's page and a name in its task's row. A view in an agent's own folder stands for the whole workspace: it sits in the primary navigation after the host's own places, and more than fit go behind one overflow control. It leaves when its owner is retired.
- A view an agent writes as a `view` block in a reply or message is a statement, not a place: it is drawn in place in the words, frozen, in a quiet frame it cannot leave, with no label. Its choices and drafts go to its author; its proposals always wait in the composer.
- A view is a tool, not a document. It can fill the height of its frame, with regions that scroll inside, and it can take the whole page under the top bar and the score.
- A component adapts to the width of its own frame, never to the window. The two widths are narrow (under 30rem) and medium (under 56rem). The same view reads in a pane, beside a record and on a full page.
- Nothing a view draws leaves its page.
- What the human does in a view is a draft until they send it: a comment, an edited cell, a moved card and a filled form are drawn hatched, and one control places them in the composer. After Send, each becomes a recorded mark that carries its message.
- A view can propose an act: one call of a host operation by the human. The composer prints it in the mono face from the operation and its parameters, never from the view's words, hatched until the human commits; then it is a recorded mark. A proposal is never drawn as a choice.
- A message sent from a view reaches the agents on its task, or the agent that created the task; from an agent's own view it reaches that agent. A view can name other recipients. The composer shows them and the human can change them before Send.
- A series, a span or a node that stands for an agent uses that agent’s hue and mark. In a chart where agents are charted, the other series are ink and greys, told apart by line style; in a chart with no agent, series, slices and tiles take the product’s hues in order, the same hues agents take.
- There is no hollow square mark. An agent’s state is its mark with the state ring.

## Stillness

- The only motion is for work in progress: an inference in flight, streaming text, a running command. Waiting, including waiting for the human, is drawn still.
- Nothing the human is reading or about to click moves. Live regions append or change a value in place. Images sit in fixed frames.
- Rows never re-sort on activity. Agents are in creation order with forks under their parent. Needs You is oldest first.
- Menus, dialogs and the side panel appear by opacity only. Under `prefers-reduced-motion` nothing animates.
- One exception: an item the human was just brought to fades from a faint tint, once.
- When the host does not answer, everything is grey and still, states read "last known", and the screen gives the one thing to do.

## The closed system

- Type: two families (sans and mono), at most three sizes each, plus one display size. Nothing below 11px.
- Spacing: 4, 8, 12, 16, 24, 32.
- One line weight. One shadow, only on floating layers.
- Uppercase monospace micro-labels at one size and one letter-spacing.

A component that needs a value outside the token sheet is wrong.

## Interaction

- Every interactive element has rest, hover (instant), focus-visible, pressed, selected, busy and disabled states.
- Platform features carry behavior: `<dialog>`, the Popover API, the History API. There is no component library.
- View state lives in the URL, so a reload or a shared link opens the same view.
- Keys are printed where they are used.

## Record grammar

- Every entry names its author: the human, or the agent with its mark.
- A tool call is one printed past-tense line with its facts, then its output on a thin rail. Long output folds on the rail with a printed count and expands in place.
- A command call (`bash` or `monitor`) prints its command, exit and time; a monitor prints its pid and opens to where its output goes, and its lines and end follow as host lines. A `terminal` call prints what it did and links to the terminal; it opens to the screen it returned.
- A Stop is one printed host line that names who stopped what. It is not drawn as a failure.
- A reference is shown by what it points to ("Inez #6 · stdout 2-3"), with the target in a preview on hover. Raw ids and hashes stay in the detail.
- A message between agents is one printed line (sender, recipient, message id) with the body beneath as words.
- The **Record detail** button shows an empty speech bubble (Conversation), then two lines (Tools) or three (Full). Click to cycle through the levels. Your choice carries across agents and reloads. Search results and exact links open Full without changing that preference. **Conversation** (default) shows human messages, agent replies and direct sends/requests to the human, with all intervening routine tool work, peer coordination and monitor lines folded into one counted activity disclosure per gap between visible messages, failures counted, and critical host errors/stops visible. **Tools** reveals ordinary tool work while keeping adjacent peer-only and monitor-driven turns, and runs of peer messages and monitor lines within human turns, in counted Agent coordination, Monitor activity, or mixed Background activity disclosures. **Full** restores the detailed turn-and-entry view. Disclosures expand in place, a delegated worker with no human exchange still shows its latest settled reply, and links to entries or output lines open Full automatically. Search indexes every entry; counted disclosures count as observed activity when seen. No underlying message is changed or removed.
- A line of readings sits at every inference, with the control that opens exactly what the model was sent.

## Attention

- Rail rows say what the agent is doing in plain words built from host facts. The agent's own latest sentence is words and is set as words.
- What needs the human is reachable from every view, counted in the tab title, and announced by a desktop notification only when the page is not visible.
- Final prose from an agent the human has messaged and non-quiet messages explicitly addressed to the human play a short sound, even when the page is visible. Settings on the rail and in the palette offer a sound choice, preview, mute, desktop notification permission, and a color gallery. Every palette has System, Light and Dark modes. The top-bar switch keeps the palette. Search for a theme by name to select it directly. Preferences belong to the browser or desktop workspace.
- The interface shows what is new since the human last looked. Opening a conversation defaults to its latest entries, not the first unread entry. Explicit entry links and saved reading positions take precedence.
