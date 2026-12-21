// Installed alongside host.md and views.md. Examples are local to the reader's workspace.
export const decisionReference = `# Decisions

Use elicit to contact people. Ask with a title for a prose reply, or add options or fields for a structured answer. For a one-way update use elicit({notice:"The build is ready.",to:"person:alex"}). A notice accepts only notice, to, refs and task. It returns a message reference, not a decision to wait for. A view’s Choice control records in-place feedback only; it does not notify people, enter Needs you or answer a decision. No meeting, task or review is required. The host never starts a panel for you.

## Ask, read, wait

- elicit({title:"What should we call this release?"}) → text field answer.
- elicit({title:"Which region?",options:["US","Europe","Both"],to:"person:alex"}) → choice field choice, e.g. {"choice":"Europe"}.
- elicit({title:"Try the pilot?",fields:[{id:"pilot",kind:"boolean",label:"Enable for staff"}]}) → {"pilot":true} or {"pilot":false}.
- Omit to for shared attention. A named target controls who can decide, not who can read or advise. Use task to associate an open task; otherwise the current task applies if any. Closing the task cancels its pending questions.
- Substitute the returned id (elicitation.id in the structured HTTP response) for 42 below. decision:42 and elicitation:42 reference the same question. elicitation_get({id:42}) reads its status, spec, revision and room (revisions, contributions, invitations).
- select({any:[{elicitation:{id:42}}]}) waits for answer or cancellation. Silent dismissal does not wake this wait. Check status and the current revision before relying on the result. Only an answered record's top-level answer is the human choice. Feedback is separate. Neither a draft, a contribution's answer, a recommendation nor silence counts. Execution is separate; stay within the human's authorization.

To also wake on contributions use select({any:[{elicitation:{id:42,after:0}}],timeout_ms:60000}). Advance after to the last contribution ID seen, not the spec revision. A wake includes contributionRevision alongside the current revision; advice may be about an earlier question.

## Add perspectives when useful

Invite agents via peer mail. Example: send({to:["Kit"],message:"Check the peak load estimate in decision:42. Publish any objection there with evidence.",refs:["decision:42"],wake:true}). To point a person to the discussion without requiring a reply, use elicit({notice:"The rollout discussion is open.",to:"person:alex",refs:["decision:42"]}). Neither peer mail nor a notice publishes a contribution or populates room.invitations, which records invitations sent from the decision UI.

Read the question first. To publish as yourself on the rollout example below:

    send({to:["decision:42"],revision:1,message:"Start small: on-call coverage ends in six hours.",answer:{percent:10,hours:6},refs:["observation:18"]})

Use only the local decision destination, revision, message (1–12,000 nonblank characters) and optional refs, answer, replyTo or path. No wake, request or extra recipients. Optional answer uses field IDs and valid values; partial but not empty is fine. Include replyTo with a contribution ID on this revision to reply, or path with a self-contained HTML file (relative to your cwd) to contribute another presentation. Cite real evidence; don't attribute your summary to someone else. A contribution is shared advice, not a request, vote or approval. Use separate mail for a handoff.

If you want first impressions before discussion, spawn fresh agents with just the evidence and ask each to send you a written assessment before reading the others. Then ask them to publish in their own words. This is a convention, not enforced blindness or confidentiality. A fork inherits context. Bound expense and waits; missing responses aren't agreement. If advice must precede the question, gather it before elicit: a person can answer immediately.

## Author an interactive decision

Write decision.json and traffic.html side by side with Bash. Use elicit({path:"decision.json"}) if the files are in your trajectory cwd, otherwise pass an absolute path or one relative to that cwd. Do not combine path with inline title, description, refs, fields, visual or options. The host snapshots the resolved spec; later file edits don't change it.

~~~json
{
  "title": "How should we pilot the new search?",
  "description": "Estimate traffic at 800 queries/s. Zero percent keeps the pilot off.",
  "fields": [
    {"id":"percent","kind":"number","label":"Traffic (%)","min":0,"max":100},
    {"id":"hours","kind":"number","label":"Duration (hours)","min":1,"max":48}
  ],
  "presentations": [{"title":"Traffic model","path":"traffic.html"}]
}
~~~

~~~html
<label>Traffic (%) <input type="range" min="0" max="100" value="10"></label>
<output></output>
<button type="button">Propose a six-hour pilot</button>
<script>
  const slider = document.querySelector('input');
  function draw() {
    document.querySelector('output').textContent = slider.value + '% ≈ ' + (8 * slider.value) + ' queries/s';
  }
  slider.oninput = draw;
  draw();
  document.querySelector('button').onclick = () => {
    window.decision.propose({percent: Number(slider.value), hours: 6});
  };
  window.decision.onDraft(draft => {
    if (typeof draft.percent === 'number') { slider.value = draft.percent; draw(); }
  });
</script>
~~~

Presentations are untrusted, self-contained HTML with inline scripts and embedded data. No network, host operations, external libraries, file reads or credentials. No submission API. propose offers a nonempty answer (partial is fine) keyed by field ID for validation and review outside the frame. onDraft receives a snapshot of answer values each time the human chooses to share, not continuous edits; expect missing fields. It returns an unsubscribe function. Don't require sharing, imitate host controls, or auto-propose on draft changes. Keep the native form meaningful on its own. Label assumptions, units and estimates. Test keyboard, narrow widths and limits.

## Manifest contract

- Required title and fields (1–32). Optional description, refs (up to 32 evidence strings), presentations and visual. Each presentation has title and either html or path relative to the manifest. Use bounded UTF-8 regular files (up to 512 KiB per file; no final symlinks). The older visual:{title,html} on a question or option is a preview only, without a proposal bridge. Up to 16 visuals total, 64,000 Unicode code points per HTML, 128,000 UTF-16 units in the resolved JSON spec.
- Each field has a unique id (ASCII letter then up to 63 letters, digits, _ or -), label and kind. Optional description, required (defaults true), default and recommended. Defaults and recommendations use the answer type; neither decides. Titles, labels and refs up to 500 characters; descriptions and text values up to 12,000.
- text: nonblank string. boolean: true or false. number: finite, optional inclusive min and max. Fractions are valid; use choice with explicit values for a small discrete set.
- choice, multi_choice and ranked_choice require options, e.g. [{value:"a",label:"Plan A",description:"Lower cost"},{value:"b",label:"Plan B"}]. Supply 1–100 unique nonblank values, labels, optional descriptions and previews. Answers use values, not labels. choice takes one string. multi_choice takes distinct strings, optional min/max counts. Both accept allowCustom:true. ranked_choice takes every value once, best first.

## Change course

As requester, replace a pending spec with elicit({revise:42,revision:1,reason:"Capacity changed",path:"decision.json"}). Omit task and to when revising; the audience and task stay fixed. Use the revision you read, not the desired next number. Earlier specs and advice remain attributed to their revisions. On conflict, reread rather than blindly retry. To withdraw your pending request use elicitation_cancel({id:42,revision:2}).

After an answer, report evidence with decision_update({decision:"decision:42",kind:"outcome",body:"The pilot stayed under budget.",refs:["observation:19"]}). Other kinds: implementation, concern, revisited. Only revisited accepts and requires a successor: ask a new question first, then name e.g. successor:"decision:43". Updates don't overwrite the answer, execute work or alert anyone. See host.md for script access and views.md for general-purpose views.
`;
