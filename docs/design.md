# Interface design rules

These rules govern the human interface in `src/ui/`. The values live in `src/ui/tokens.css`; this page says what they mean. The agent-facing core (tools, prompt, host facts) is not covered here and is not changed by interface work.

## The one rule

**A reader can tell what the host recorded from what somebody wrote, before reading a word.**

- A fact is something the host recorded: a state, an id, a time, an exit code, a reading, a cost, command output, a host note, who sent what to whom, a choice the human made. Facts are set in the monospace face, small and quiet.
- Words are what an agent or a human wrote: prose, a message body. Words are set in the sans face at reading size, directly on the page.
- The difference is carried by typeface, size, weight, tone and spacing. It is never carried by a box, a tinted background or a dashed border around text.

## Look

- Grounds are neutral: white and near-black, with pure greys between. No tan, beige, cream or any warm tint on any surface, in the interface or in the demo's fixtures.
- Ink is the accent. Edges are 1px hairlines. Corners are square. The only shadow is on layers that float above the page.
- No dashed borders anywhere.
- Bold where it matters: primary actions and recorded marks are solid ink blocks. Everything else is quiet.
- Chrome is finished in detail: the host bar, meters, state rings, selection, key hints and counts are drawn with care, not left as plain text.

## Trust

- Host chrome (the top bar, Stop, host identity, the addressee in the composer, Needs You) looks different from anything an agent authored and keeps working when an agent-made view breaks.
- An agent-made view (a JSON view or an HTML page shown in a frame) has a hairline boundary and a printed label that says it is agent-made, with its file and revision. Nothing it draws leaves that boundary.
- A pressed, picked, approved or sealed look is used only for something the host recorded. The host's mark for a human choice sits on or outside the agent's boundary, never inside it.
- A human choice, a peer's endorsement or objection, and silence are separate attributed records. Nothing is tallied.
- Stop is always reachable: Stop all in the top bar, Stop on every trajectory.
- Every element shows something the host records. If the host does not record it, the element does not exist. An estimate is labelled as an estimate.

## Meaning of each visual device

Each device has one meaning. Do not use it for anything else.

| Device | Meaning |
|---|---|
| Saffron, as a small mark, never a background | Needs the human |
| Red | Failure, Stop |
| Green | Live, exit 0 |
| An agent's hue | That agent's mark and its lane |
| Ink outline over a faint grey | Selected |
| Hatched fill | Pending or not recorded (a queued command, a private interval) |
| Solid ink block | Recorded by the host, or the primary action |
| Motion | Work in progress |

Agent hues are distinct from each other and stay away from saffron, signal red and signal green. Focus is a solid halo.

## Stillness

- The only motion is for work in progress: an inference in flight, streaming text, a running command. Waiting, including waiting for the human, is drawn still.
- Nothing the human is reading or about to click moves. Live regions append or change a value in place. Images sit in fixed frames.
- Rows never re-sort on activity. Trajectories are in creation order with forks under their parent. Needs You is oldest first.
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
- A message between trajectories is one printed line (sender, recipient, message id) with the body beneath as words.
- A line of readings sits at every inference, with the control that opens exactly what the model was sent.

## Attention

- Rail rows say what the agent is doing in plain words built from host facts. The agent's own latest sentence is words and is set as words.
- What needs the human is reachable from every view, counted in the tab title, and announced by a notification only when the page is not visible.
- The interface shows what is new since the human last looked.
