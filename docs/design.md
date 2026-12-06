# Interface design rules

These rules govern the human interface in `src/ui/`. The values live in `src/ui/tokens.css`; this page says what they mean. The agent-facing core (tools, prompt, host facts) is not covered here and is not changed by interface work.

## The one rule

**Facts are printed. Claims are drawn.**

- A fact is something the host recorded: a state, an id, a time, an exit code, a reading, a cost, a host note, who sent what to whom, a choice the human made. Facts use the monospace face, square corners, solid 1px lines, and cool surfaces.
- A claim is something an agent or a human wrote: prose, a message body, an agent-made view. Claims use the serif face on warm paper, with the one drawn radius. A frame around agent-authored content is dashed and carries a tab that says who made it.
- Interface labels and the human's own controls use the sans face.

A reader must be able to tell which of the two they are looking at before reading a word.

## Trust

- Host chrome (the top bar, Stop, host identity, the addressee in the composer, Needs You) looks different from anything an agent authored and keeps working when an agent-made view breaks.
- A pressed, picked, approved or sealed look is used only for something the host recorded. Agent-authored content cannot produce it. The host's mark for a human choice sits on or outside the agent's frame, never inside it.
- A human choice, a peer's endorsement or objection, and silence are separate attributed records. Nothing is tallied.
- Stop is always reachable: Stop all in the top bar, Stop on every trajectory.
- Every element shows something the host records. If the host does not record it, the element does not exist. An estimate is labelled as an estimate.

## Meaning of each visual device

Each device has one meaning. Do not use it for anything else.

| Device | Meaning |
|---|---|
| Saffron | Needs the human |
| Red | Failure, Stop |
| Green | Live, exit 0 |
| An agent's hue | That agent's mark and the one edge that identifies its desk, lane or record |
| Ink outline over a faint tint | Selected |
| Dashed outline | Authored by an agent or a human (a claim, a draft) |
| Hatched fill | Pending or not recorded (a queued command, a private interval) |
| Solid filled mark | Recorded by the host |
| Warm surface | Someone's words |
| Motion | Work in progress |

Agent hues stay away from saffron, red and green. No other color is used. Focus is a solid halo, never dashed.

## Stillness

- The only motion is for work in progress: an inference in flight, streaming text, a running command. Waiting, including waiting for the human, is drawn still.
- Nothing the human is reading or about to click moves. Live regions append or change a value in place. Images sit in fixed frames.
- Rows never re-sort on activity. Trajectories are in creation order with forks under their parent. Needs You is oldest first.
- Menus, dialogs and the side panel appear by opacity only. Under `prefers-reduced-motion` nothing animates.
- One exception: an item the human was just brought to fades from a faint tint, once.
- When the host does not answer, everything is grey and still, states read "last known", and the screen gives the one thing to do.

## The closed system

- Type: at most three sizes per face, plus one display size. Nothing below 11px.
- Spacing: 4, 8, 12, 16, 24, 32.
- Radii: 0 for printed things, one radius for drawn things.
- One line weight. One shadow, only on layers that float above the page.
- Uppercase monospace micro-labels at one size and one letter-spacing.

A component that needs a value outside the token sheet is wrong.

## Interaction

- Every interactive element has rest, hover (instant), focus-visible, pressed, selected, busy and disabled states.
- Platform features carry behavior: `<dialog>`, the Popover API, the History API. There is no component library.
- View state lives in the URL, so a reload or a shared link opens the same view.
- Keys are printed where they are used.

## Record grammar

- A tool call is one printed past-tense line with its facts ("● Ran … · exit 1 · 2.4s · expected success"), then its output on a thin rail. Long output folds on the rail with a printed count and expands in place.
- A message between trajectories is one printed line (sender, recipient, message id) with the body drawn beneath.
- A line of readings sits at every inference, with the control that opens exactly what the model was sent.
- One frame level per entry.

## Attention

- Rail rows say what the agent is doing in plain words built from host facts. The agent's own latest sentence is a claim and is drawn separately.
- What needs the human is reachable from every view, counted in the tab title, and announced by a notification only when the page is not visible.
