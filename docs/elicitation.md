# Structured elicitation and consultation

The browser host supports two complementary coordination primitives: a structured question to the human, and a bounded consultation of agents. Neither dictates when the agents should ask for input; they provide a reliable way to collect it when it matters.

## Human decisions

An elicitation is an attributed, durable question containing one or more typed fields. It can be associated with a task. Pick lists identify alternatives by stable values; labels and descriptions explain them. Defaults and recommendations are distinct from an answer: the human must actually submit the form. The host validates the submitted values independently of the interface.

Open **Needs you** (keyboard shortcut `n`) to inspect and answer pending questions. Dismissing the sheet does not answer or cancel a question. The answer remains a structured record, not a model's interpretation of human prose. The originating agent can inspect the record and wait for resolution without consuming inference while waiting.

Use an ordinary `send` request for unstructured conversation or an open-ended discussion; use an elicitation where the answer should conform to a specific choice or form.

## Consultation

Consultation is advice, not a vote that transfers authority. The host takes a snapshot of relevant task participants and asks isolated consultation workers to weigh the question from each participant's perspective. Their ordinary work and context are not interrupted.

Independent recommendations precede peer review, which lets the workers revise their choices, explain disagreement, or abstain. An absent or failed participant is not an affirmative vote. A standalone consultation can inform an agent's own decision; a deliberative elicitation can present the advice to the human alongside the question. Optional post-decision review records objections, reservations and mitigation suggestions without overturning the human's answer.

No agreement count establishes correctness. Inspect the actual rationale, assumptions, uncertainty and dissent before acting. Related agents may share the same model or inherited assumptions. Deliberation is bounded to avoid unnecessary latency and expense, and partial results should not be mistaken for unanimity.

## Trust and scope

These features belong to the standalone browser host (including its desktop wrapper). The separate native Pi extension has its existing foreground `ask_human` tool and does not share the host's consultation or elicitation records. As elsewhere in Apple Pi, local agents are trusted OS processes, not sandboxed principals; protocol isolation is intended to reduce anchoring and preserve ordinary agent context, not protect secrets against malicious local code.
