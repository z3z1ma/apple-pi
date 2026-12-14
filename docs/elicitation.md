# Structured elicitation and consultation

The browser host supports two complementary coordination primitives: a structured question to the human, and a bounded consultation of agents. Neither dictates when the agents should ask for input; they provide a reliable way to collect it when it matters.

Try `npm run demo:decision` from the repository. Open the printed link, select Mira, then **Open workspace**. Toggle **Identity changed** in the reconnect simulator and compare the three agents’ arguments. The demo uses scripted responses in a temporary workspace, not live models. Stop it with Ctrl-C.

## Human decisions

An elicitation is an attributed, durable question containing one or more typed fields. It can be associated with a task. Pick lists identify alternatives by stable values; labels and descriptions explain them. Defaults and recommendations are distinct from an answer: the human must actually submit the form. The host validates the submitted values independently of the interface.

A question is a living **Decision** card in the requesting trajectory's conversation, anchored where it was created. You can answer a simple question there, expand a multi-question decision inline, or open its larger decision workspace. The latter shares the same draft with the conversation. **Needs you** (keyboard shortcut `n`) is the attention queue for outstanding decisions; the task page and searchable, paged decision history show the same durable records. Closing any of these views does not answer or cancel a question. The answer remains a structured record, not a model's interpretation of human prose. The originating agent can inspect the record and wait for resolution without consuming inference while waiting.

**Defer** moves just that item behind active questions for you. It stays pending, counted and visible in the rail. Use **Deferred** to revisit a specific item, or **Restore** to move it back. The mark survives reload in this browser and is saved with desktop workspace preferences; answer drafts stay only in the current page. **Next** (`n`, or `Option+N` while typing) simply steps through the queue. None of these actions sends a message, wakes an agent or records a decision.

For more evidence, choose **Ask [requester] to investigate**. **Send question** wakes that agent with the discussion text only, not your draft answer. **Open [requester]’s conversation** takes you to their replies; return through the rail to decide. Neither action authorizes work on the proposed choice.

**Dismiss** in **Needs you** permanently closes the question without sending an answer or waking an agent. A linked consultation closes with it, preserving completed advice and stopping any pending follow-up. The records remain available as `cancelled` with `dismissed: true`. Unlike ordinary cancellation, dismissal does not trigger `select`.

Both `elicit` and `consult` accept a top-level `to: "person:alex"` to direct a human decision to one configured person. Omit `to` or use `"human"` for a shared decision: the first eligible disposition wins, and stale submissions cannot overwrite it. A directed `consult` must request a linked form or a standalone decision. Its target applies to the entire deliberation and any linked form, including follow-ups. Members may cancel only an open human decision, not an independent or peer-review round. Other people can inspect the card and history but cannot answer, ask follow-ups, cancel, or dismiss it. The requesting trajectory can still withdraw its question, and task and retirement controls still apply. An already answered consultation cannot be cancelled by a competing human during decision review.

`targetPerson` records the intended person and `resolvedBy` the human who answered, cancelled or dismissed. Consultations can also have a human `requestedBy`, and follow-ups an `askedBy`. These are `{id, name}` snapshots, not live roster lookups. They come from the host directory and authenticated session, not a submitted author name. Older anonymous records do not acquire an author. Removing a person does not turn their question into a shared question.

Use an ordinary `send` request for unstructured conversation or an open-ended discussion; use an elicitation where the answer should conform to a specific choice or form.

### Ask a question

Call `elicit` from a trajectory. By default, its current task is associated with the question; pass `task` to associate a different open task. The result includes the question's `elicitation.id`. For example:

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
| `number` | Finite number | — |

Every field has a unique `id`, a human-readable `label`, and optional `description`, `required`, `default` and `recommended`. All fields are required unless `required:false`; omitted optional fields are not filled by the host. Choices have unique values and human-readable labels; optional descriptions explain trade-offs. Custom values are allowed only when explicitly enabled. A multi-choice answer defaults to at least one value if required, zero otherwise, and can specify stricter limits. An empty array is a valid answer when the minimum is zero. A ranking is a full ordering rather than a subset. Optional `refs` on the question point to supporting evidence.

### When an ordinary question gets a team review

By default, `elicit` starts a bounded consultation if the task is enabled, the requester is one of **2–4 participants**, and the question has a visual, a ranking, or choices with recommendations, descriptions or visual previews. This is a structural rule, not a judgment of importance. The usual two rounds cost up to two branch calls per participant before retries. Without these signals the question goes directly to the human.

Use `deliberate:false` for a routine preference. Use `deliberate:true` to require review even for a plain question or a larger team. Join the relevant task first: explicit review uses the consultation limits below, and a failed start does not leave a pending form. A one-person task gives just that one perspective. No extra agents are invented.

The original ID still works with `select` and `elicitation_get`. A reviewed question also returns `consultationId`. Open it in the conversation or task to **contribute before the agents finish**. The linked form only enters **Needs you** once review finishes. You can ask the requesting agent to investigate in their own conversation; this wakes the agent without submitting a decision or rewriting sealed advice.

For interactive alternatives, see [decision previews](decision-visuals.md). For implementation evidence, concerns and changed assumptions, see [following a decision](decision-updates.md).

### Wait and resume

The tool returns immediately, allowing unrelated work to continue. To suspend until an actual answer or cancellation, substitute the returned ID for 17:

```json op=browser:select
{"any":[{"elicitation":{"id":17}}]}
```

The terminal record has `status` (`answered` or `cancelled`) and `answer` (or `null`). An answer is an object keyed by field ID, for example `{"behavior":"accept","checks":["quoted","encoding"]}`. `elicitation_get({id:17})` reads the record at any time without waiting. `elicitation_answer` is a human-only HTTP operation used by the form; `elicitation_cancel({id:17})` is authorized for the requester or human. An answer may include optional `feedback` with a `rationale` and individual field comments (`fields`, keyed by field ID). Feedback is stored alongside, not inside, the typed answer. A second answer cannot overwrite an existing answer. Closing a question's task or retiring its requester cancels a pending question, rather than inventing a disposition. A host restart preserves the question and answer.

## Consultation

Consultation is advice, not a vote that transfers authority. The host takes a snapshot of relevant task participants and asks isolated consultation workers to weigh the question from each participant's perspective. Their ordinary work and context are not interrupted.

Independent recommendations precede peer review, which lets the workers revise their choices, explain disagreement, or abstain. An absent or failed participant is not an affirmative vote. A standalone consultation can inform an agent's own decision; a deliberative elicitation can present the advice to the human alongside the question. Optional post-decision review records objections, reservations and mitigation suggestions without overturning the human's answer.

No agreement count establishes correctness. Inspect the actual rationale, assumptions, uncertainty and dissent before acting. Related agents may share the same model or inherited assumptions. Deliberation is bounded to avoid unnecessary latency and expense, and partial results should not be mistaken for unanimity.

### Consult task participants

Call `consult` with an open task and a title, optionally a description. The requester must be a participant (or the human). It returns a consultation ID immediately. With the optional `elicitation` specification, the host collects typed recommendations using exactly the same fields and opens a question after deliberation. For example:

```json op=browser:consult
{
  "task": 27,
  "title": "Choose a rollout strategy",
  "description": "Compare release risk and operational cost using the evidence in your existing context.",
  "elicitation": {
    "title": "Which rollout strategy should we use?",
    "fields": [
      {
        "id": "rollout",
        "kind": "choice",
        "label": "Rollout strategy",
        "options": [
          { "value": "canary", "label": "Canary rollout" },
          { "value": "staged", "label": "Staged rollout" },
          { "value": "all", "label": "Single deployment" }
        ]
      }
    ]
  },
  "reviewDecision": true
}
```

Substitute the actual task ID. Without `elicitation`, the consultation collects written recommendations and peer review only. With `elicitation` and `askHuman:false`, it collects typed recommendations and vote counts without opening a linked human question. Set `reviewDecision:true` to ask the participants for another round after a decision. A consultation without a linked elicitation and with decision review enabled waits for the human to provide a standalone decision in **Needs you**. The optional review does not modify the recorded human choice.

A deliberative elicitation appears as a single collaborative decision in the requester’s conversation and on its task. The linked form is not a second conversation card. A consultation initiated directly by the human without a requesting trajectory appears on the task. The card shows the round's progress while agent judgments are sealed. Once published, each question brings its own agent recommendations, objections and changes of mind alongside the human's answer controls: option-level attribution, a shared scale for numbers, comparable rankings and text proposals. Expand a participant to inspect their reasoning; disagreement remains visible even when other participants agree. No recommendation selects the human's answer for them. After submission, the card records the choice and rationale and retains its deliberation. The durable record contains:

- The frozen participant identities, task, requester, question and phase.
- Independent judgments and peer reviews with each participant’s recommendation, rationale, confidence, assumptions, trade-offs, what might change their mind, alternatives and dissent where provided.
- Field-specific `fieldAdvice`, keyed by field ID, with reasoning, confidence, evidence, assumptions, option critiques, objections, and why advice changed (when supplied). A participant can explicitly abstain from a field; a field without a typed recommendation or abstention is missing advice, even when the human must answer it. Older prose-only and typed recommendations remain readable.
- Typed recommendations and vote counts for structured fields. Multi-select values count as sets; ranking order matters. Counts include the total participant roster and distinguish abstention, error and missing values. They do not automatically select the answer.
- The linked elicitation ID, actual human decision, optional human feedback, field-focused follow-up history and optional decision-review responses. The linked form and consultation share one decision in history; direct `elicitation_get` and `consultation_get` remain available.
- Progress counts during an unsealed round (`total`, `completed`, `running`), not the partial contents of that round.

Read `consultation_get({id:31})` during the process, or wait for a terminal result (`complete` or `cancelled`):

```json op=browser:select
{"any":[{"consultation":{"id":31}}]}
```

`consultation_cancel({id:31})` is available to the requester or human. It stops ongoing branches and cancels any linked, unanswered elicitation. Completed decisions remain on the task and requester records. A human can submit a standalone decision through `consultation_decide` (only while awaiting one).

### Contributing before a decision

During independent judgments or peer review, a human can contribute to a consultation, including a standalone one. For a directed consultation, only its recipient can contribute. For example:

```json op=browser:consultation_contribute
{"id":31,"fieldId":"rollout","kind":"constraint","text":"We can staff only one region this weekend."}
```

Choose `proposal`, `constraint` or `challenge`. Omit `fieldId` to address the whole question. Up to eight contributions of 4,000 characters each are recorded with their authors and timestamps. They are not votes, decisions or authorization to act. Independent branches never see them. Input received during independent judgments goes to every peer reviewer. Input received during peer review goes to a single additional round (`contribution_review`) after peer review seals, before the consultation completes or opens for a decision. This can add one model request per participant. The record preserves the original advice, `contributions` and any additional `contributionReviews` separately.

### Follow-up and decision feedback

While a structured consultation awaits the human's decision, the human can ask one or all of the original participants for a clarification or a reconsideration of an individual field using `consultation_followup`. For example:

```json op=browser:consultation_followup
{"id":31,"fieldId":"rollout","kind":"reconsideration","question":"How does the new capacity constraint change your advice?"}
```

Omit `participantIds` to ask all original participants, or supply one or more participant IDs from the consultation record. Clarification can explain evidence without casting another vote; reconsideration asks for a fresh recommendation and its reasoning. The human's question, targets, and sealed replies append to the decision history instead of overwriting independent judgments or peer review. A pending follow-up seals as a round before another follow-up or final answer can be submitted. Up to eight follow-ups are allowed. They use the original frozen context, previous sealed field advice, and the focused question; very long prior follow-up histories may be shortened in model input, but recorded advice remains intact.

When making a decision the human may add a rationale and field-specific feedback. Other participants receive a durable reference to the recorded human decision; substantive feedback wakes them, otherwise the notice is quiet. This is information, not a task assignment or automatic execution. The original requester receives the normal completion notification after any optional post-decision review. A linked elicitation continues to deliver its structured answer to the requester.

### Execution and bounds

Consultation forks are ephemeral model branches, not new long-lived agents in the team. Each receives a bounded copy of the participant's recorded context, its model and reasoning effort, and a dedicated deliberation prompt. No tools or parent message delivery are available to the branches; their recommendations cannot act on the workspace. Parent agents may continue their own runs. A round publishes its results together, so later independent participants cannot see earlier independent votes. The peer-review round receives the full first-round recommendations; the decision-review round receives both previous rounds and the human decision.

The host allows up to 12 participants per consultation, 12 active consultations, and four concurrent branch requests, also respecting the task's concurrency limit. Each model request has a 90-second timeout and a bounded output. A normal host restart resumes an unfinished round from the frozen input; interrupted attempts may incur model usage again. Progress from unsealed attempts resets on restart, with `restarted` indicating the retry. Sealed rounds are never recomputed. Completed rounds are retained, and the linked question is created once. Task budget readings include consultation branch attempts. Pausing task execution prevents new branch admissions; cancelling execution, closing the task, retiring the requester, or Stop all cancels the consultation. These limits bound a protocol, not an estimate of correctness or a promise of zero cost.

## Trust and scope

These features belong to the standalone browser host (including its desktop wrapper). The separate native Pi extension has its existing foreground `ask_human` tool and does not share the host's consultation or elicitation records. As elsewhere in Apple Pi, local agents are trusted OS processes, not sandboxed principals; protocol isolation is intended to reduce anchoring and preserve ordinary agent context, not protect secrets against malicious local code.
