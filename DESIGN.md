# Designing Apple Pi

**Make the workspace familiar enough that the work can be surprising.** Someone following twenty agents should notice the one question that needs them. Someone reading one answer should be able to forget the other nineteen.

![One agent’s record, inline charts and composer beside a spatial view of its collaborators](media/split.png)

Read this example from the outside in. Both panes have quiet edges and stable controls. The left margin connects the agent to its work; the small activity trace leaves room for the answer. A flow diagram belongs in the answer. The spatial view next door gets a whole canvas. Replacing these with matching stacks of cards would make them more alike and less useful.

## Where to be consistent

| Layer | Preserve | Room to invent |
| --- | --- | --- |
| Environment | Pane boundaries, navigation, identity, focus, selection, keyboard paths, escape and return | Change shared behavior at its source, not in one pane. |
| Working surfaces | How to find the subject, what changed, who needs you and where the evidence lives | A [record](media/chat.png) reads in sequence; a [code workspace](media/codebase.png) keeps parallel context. Don't give them the same layout. |
| Invented software | Clear ownership, legible controls, safe boundaries, honest data and a way back | The representation. Use native views when they fit. A simulation, type specimen or spatial instrument can own its typography, palette and interaction model. |

Start with the human action. If the question is “when did this change?”, put the change in time and let the reader inspect the event. Don't add a dashboard just to give a number a home. Prefer a useful view in the answer to a new permanent destination.

## The visual grammar

- **Identity, activity, attention and selection are different facts.** [Marks](src/ui/marks.tsx) give an agent a seeded emblem and a human an ink disc. A fork inherits family resemblance. A moving arc means inference, a still ring waiting, an amber dot a human need. Don't paint the entire row amber or use agent hue as success. Provide words too; marks are decorative.
- **Focus can leave a selection.** Use [base controls](src/ui/base.css) and the appropriate current, selected or pressed semantics. A chosen row has a faint fill and straight ink edge (`--select`, `--chosen`, radius zero). A pressed button has an ink border. Tab away: the keyboard outline must move, not the selection. Don't make hover the only way in.
- **Spend contrast on the work.** Use `--fg` for the subject, `--fg-2` for supporting copy, `--fg-3` for metadata. Let alignment and space group related things before adding a line, fill or shadow. Keep unknown, zero, failed and disconnected distinct. See [usage](src/ui/usage-visuals.tsx): hatching and text distinguish incomplete readings.
- **Protect reading position.** New activity shouldn't steal focus, move the target under a pointer or drag someone back to the latest entry. Keep the subject and safe action reachable when details grow. Reveal evidence without destroying the path back.

## Dimensions follow relationships

[Tokens](src/ui/tokens.css) are the source of values. Reuse the nearest component first. Geist for reading and interaction; Geist Mono for identifiers, counts and technical detail. Start with `--sans` for controls, `--sans-l` for reading, `--mono-s` for compact metadata. Don't shrink below the text scale to fit. Constrain prose with `--prose`, not charts or code.

| Relationship | Start with |
| --- | --- |
| Very close detail, icon and label | `--s1`, or `--icon-label-gap` inside a control |
| Adjacent controls, then related groups | `--s2`, then `--s3` |
| Section padding, then changes of subject | `--s4`, then `--s5` or `--s6` |
| Standard field and button | `--control-height`, `--control-radius`; grow the hit area for touch |

These are starting relationships, not a snapping grid. A hairline, a plotted coordinate or the offset that centers a glyph is local geometry. Don't turn every number into a token. Promote a relationship when its uses should change together.

**Adapt to the pane.** Use container queries where the content stops fitting. In [usage](src/ui/usage-visuals.css), charts stack at 51rem and ranking bars move below their labels at 30rem. Those are not global device breakpoints. Keep actions reachable before trimming secondary text; let a wide table scroll locally. Use viewport rules for the shell and input queries for hit targets. A narrow desktop split still has a keyboard. Respect reduced motion, zoom, palettes and forced colors.

## Try it in this checkout

```sh
draft=$(mktemp -d)
node scripts/build-design.mjs > "$draft/Design.html"
```

Open the file in a browser or copy it into your own Apple Pi `instruments/` directory. Rebuild after source changes. The [reference](src/ui/design-reference.tsx) embeds real marks, base styles, fonts and the usage overview, not a host session. Its controls, sample rows and inspector are local. No workspace reads or writes.

Try **480px → Compare spacing → Stress**. Which label wraps first? Is the saved height worth the tighter grouping? Tab between the marks, switch metrics and use Shift + arrows in the chart. The study changes three spacing steps locally; it isn't a second theme. Compare the result with the actual surface before changing shared defaults.

For changes, follow the [visual review workflow](.agents/skills/apple-pi-ui/SKILL.md). The reference is a starting point, not proof that a different screen works.
