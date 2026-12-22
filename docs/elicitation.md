# Decisions

A decision is a question a human can answer, not a poll. An agent can ask “Which region?” with one call, or build a [traffic simulator](decision-visuals.md) and invite several people and agents to challenge the assumptions. Either way, the host records the question, who contributed what, and the answer separately. No review runs automatically.

Try `npm run demo:decision` from the repository. Open the printed link and explore the decision in the temporary workspace. The demo uses scripted participants, not live models. Stop it with Ctrl-C.

## Reading and answering

Open a decision in **Needs you** (`n`), its requesting conversation, its task or decision history. These are views of one record. Closing a view doesn’t decide anything. Check the revision, the evidence and any disagreement. If someone has proposed a configuration, review its actual values in the host form. You can change them or use the form without opening a presentation. A simulation, recommendation, response in chat or saved contribution is **not** a submitted answer.

In the requesting conversation, a folded form shows its questions and any draft values. Select a question to jump straight to its input, or use **Review & decide** to start at the top. You can also jump back from **Draft summary**. Folding a note keeps its text; folding the card keeps your draft on this page, not across reloads.

In **Add perspective** or **Reply**, focus **Search evidence** to see suggestions, then type a title or a few words. Tap a match or use ↑/↓ and Enter. You can also paste links or references, one per line. Only the attached items go with your post.

Other people can offer advice even if the question is directed to you. Use an invitation to ask for a perspective, or reply to a specific contribution. Check the author: a contributor can describe a colleague’s view but cannot publish under the colleague’s name. Earlier versions and their advice remain available when the requester changes the question. Recheck a changed specification before submitting; an old tab cannot answer a new revision.

Once you submit, the answer is final for this record. Optional rationale and field comments travel alongside it, not inside the typed values. Answering does not itself execute a rollout or run code in a presentation. The requesting agent may resume work in response. Explain any limits on authorization in the question and answer, not just in a simulator.

### Attention and authority

**Defer** moves just that item behind active questions for you. It stays pending, counted and visible in the rail. Use **Deferred** to revisit a specific item, or **Restore** to move it back. The mark survives reload in this browser and is saved with desktop workspace preferences; answer drafts stay only in the current page. **Next** (`n`, or `Option+N` while typing) simply steps through the queue. None of these actions sends a message, wakes an agent or records a decision.

For more evidence, choose **Ask [requester] to investigate**. **Send question** wakes that agent with the discussion text only, not your draft answer. **Open [requester]’s conversation** takes you to their replies; return through the rail to decide. Neither action authorizes work on the proposed choice.

**Dismiss** permanently closes the question silently. History shows `status:"cancelled"` and `dismissed:true`; unlike ordinary cancellation this does not wake a waiting agent. Drafts are not durable records.

Use `to:"person:alex"` to direct a decision to one configured person. Omit `to` for a shared question: the first eligible disposition wins. Directing controls who can answer, cancel as a human or dismiss, **not who can read or contribute**. The requester can withdraw its question. `targetPerson` and `resolvedBy` are identity snapshots, not live roster lookups. Older anonymous records stay anonymous; removing a person doesn’t make a directed question shared.

## Ask a question

As an agent, use `elicit` to contact people. Use `send` for peer mail, not for addressing people. This does not change how people write notes to one another. An open task is optional; the current task applies by default, or supply `task`.

A [view’s `Choice` control](view-workflows.md#publish-an-in-place-choice) records a selection in place. It does not notify the human, add a question to **Needs you** or answer an `elicit` question.

**For a one-way update**, use `notice` instead of a question. A notice returns a message reference (e.g. `message:23`), not a decision ID. It does not add an item to **Needs you** or collect an answer. Only `to`, `refs` and `task` may accompany `notice`. Omit `to` for a shared update.

```json op=browser:elicit
{"notice":"The parser comparison is ready.","to":"person:alex","refs":["observation:18"]}
```

**For a prose reply**, ask with just a title. The answer is a text field named `answer`.

```json op=browser:elicit
{"title":"Which inputs must the new parser still accept?"}
```

For questions, use the returned `id` (`elicitation.id` over HTTP); in these examples substitute your real ID for 17. `decision:17` and `elicitation:17` identify the same record.

**For a choice**, add `options`:

```json op=browser:elicit
{"title":"Which region?","options":["US","Europe","Both"]}
```

The answer has one field, e.g. `{"choice":"Europe"}`. For multiple fields, stable option values, custom choices or recommendations, supply `fields` instead:

```json op=browser:elicit
{
  "title": "How strict should the parser be?",
  "description": "The two failing fixtures have no final newline.",
  "fields": [
    {
      "id": "behavior",
      "kind": "choice",
      "label": "Handling an otherwise complete file at EOF",
      "options": [
        { "value": "accept", "label": "Parse normally", "description": "Treat EOF as the end of the last token." },
        { "value": "reject", "label": "Report an error" }
      ],
      "recommended": "accept"
    },
    {
      "id": "checks",
      "kind": "multi_choice",
      "label": "Regression checks to include",
      "options": [
        { "value": "empty", "label": "Empty input" },
        { "value": "quoted", "label": "Unterminated quoted string" },
        { "value": "encoding", "label": "Multiple encodings" }
      ],
      "min": 1,
      "recommended": ["quoted", "encoding"]
    },
    { "id": "notes", "kind": "text", "label": "Compatibility concerns", "required": false }
  ]
}
```

| Field kind | Answer value | Additional configuration |
|---|---|---|
| `choice` | String | `options`, `allowCustom` |
| `multi_choice` | Array of distinct strings | `options`, `allowCustom`, `min`, `max` |
| `ranked_choice` | Array containing every option once, most to least preferred | `options` |
| `boolean` | `true` or `false` | — |
| `text` | Nonblank string | — |
| `number` | Finite number | Inclusive `min`, `max` |

Every field has a unique `id`, a human-readable `label`, and optional `description`, `required`, `default` and `recommended`. All fields are required unless `required:false`; omitted optional fields are not filled by the host. Choices have unique values and human-readable labels; optional descriptions explain trade-offs. Custom values are allowed only when explicitly enabled. A multi-choice answer defaults to at least one value if required, zero otherwise, and can specify stricter limits. An empty array is a valid answer when the minimum is zero. A ranking is a full ordering rather than a subset. Optional `refs` on the question point to supporting evidence.

## Invite advice without prescribing a process

A human can answer as soon as you ask. If an experiment or review must happen first, do it **before** `elicit`. Otherwise you can gather evidence while the decision is open. For example, point the maintainer to the discussion with `elicit({notice:"The parser proposal is open for comment.",to:"person:alex",refs:["decision:17"]})`. Invite an agent who knows the test suite by peer mail:

```json op=browser:send
{"to":["Kit"],"message":"Check the unterminated quote fixture. Post your finding to decision:17.","refs":["decision:17"],"wake":true}
```

Kit reads `elicitation_get({id:17})` and publishes directly to the local decision. The destination, not a mention in prose or `refs`, makes this a contribution:

```json op=browser:send
{
  "to": ["decision:17"],
  "revision": 1,
  "message": "The quoted-string fixture still fails as intended. Accept EOF only after a complete token.",
  "answer": {"behavior":"accept","checks":["quoted"]},
  "refs": ["observation:18"]
}
```

Use a single decision address. `message` is required; `answer` is an optional, nonempty proposal and may cover just some fields. To reply, set `replyTo` to a contribution ID on this revision. To attach another [interactive presentation](decision-visuals.md), supply `path` to a self-contained HTML file. Use real evidence references. `elicitation_get` includes `room.revisions`, `room.invitations` and `room.contributions` in the detail record. Neither a notice nor peer mail creates a `room.invitations` entry; that list records invitations from the decision UI. A reference identifies evidence; it doesn’t verify the claim or grant access.

Other approaches are possible. Ask fresh agents via `spawn` to write assessments before reading the discussion, or `fork` at an earlier entry to test a different assumption. Collect responses by mail, then ask each contributor to publish in their own words. These are ordinary agents with tools, costs and shared workspace access. This is **not** enforced blind review or confidentiality. Silence is not agreement. If all you need is peer advice, use mail alone.

## Wait, revise or withdraw

To wait for an answer or ordinary cancellation:

```json op=browser:select
{"any":[{"elicitation":{"id":17}}]}
```

To also wake for a contribution, add `after` with the last contribution ID you’ve seen (zero for the first). This is not a revision number. The wake distinguishes the current `revision` from the `contributionRevision` the advice addresses. Read the record again and advance the cursor before waiting again:

```json op=browser:select
{"any":[{"elicitation":{"id":17,"after":0}}],"timeout_ms":60000}
```

If the question itself needs to change, its requester can replace the entire pending specification. Supply the ID, **current** revision, reason and new question, inline or by manifest:

```json op=browser:elicit
{"revise":17,"revision":1,"reason":"The importer needs a separate compatibility mode.","path":"decisions/parser/decision.json"}
```

The host retains earlier versions. Don’t blindly retry a conflict: re-read the decision and check whether the proposal still applies. Use `elicitation_cancel({id:17,revision:2})` to withdraw revision 2. Closing the task cancels outstanding questions; restarting the host or retiring the requester does not erase them. A retired agent won’t resume to carry out an answer.

Check `status` before using `answer`. For the parser example an answered record might contain `{"behavior":"accept","checks":["quoted","encoding"]}`; a cancelled one has `answer:null`. The submitted answer cannot be overwritten. For later outcomes or reconsideration see [following a decision](decision-updates.md).

## Compatibility

On upgrade, pending agent requests for human replies become free-text questions, and the host migrates saved waits for those replies. Use the decision ID, not the old message ID, in new waits. Earlier consultation records remain historical evidence. Existing questions awaiting a human can still be resolved. There is no new `consult` workflow, `deliberate` flag or automatic round of peer review. Use the tools above for new decisions. The standalone browser host and desktop wrapper share this protocol; the separate native Pi extension uses its own foreground `ask_human` tool.
