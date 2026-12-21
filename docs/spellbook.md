# The Spellbook

What’s the most useful thing you’ve ever said to a machine?

Maybe you knew exactly how to fix a problem and gave exceptionally clear instructions. Or maybe an agent had been working on the wrong thing for an hour and you asked one question:

> What would have to change for nobody to need the solution I’m asking for?

That question travels. You could ask it about a migration script, a weekly meeting or a form your customers keep getting wrong. The answer might be a patch, a conversation with the person who needs the numbers, or the discovery that you already have the information you’ve been making people type in.

There’s a piece of language worth keeping here, even if you never need the script again.

**A spell is a small piece of language that changes what a capable intelligence will attempt.**

Open **Spells** beside the composer to read the book. Browse by situation, preview the words, or type `/` to find a spell by name. Choosing one puts its words in your draft. They’re yours to change.

## Four ways to remember a thought

Some people remember the verb. Some remember what they’d say to a colleague. Some remember the idea. Some prefer a little magic.

| Verbs | Conversation | Concepts | Magic |
| --- | --- | --- | --- |
| [/aspire](../src/prompts/aspire.md) | `/think-bigger` | `/moonshot` | `/ascend` |
| [/consult](../src/prompts/second-opinion.md) | `/fresh-eyes` | `/independent-judgment` | `/summon` |
| [/distinguish](../src/prompts/witness.md) | `/how-can-we-tell` | `/crucial-experiment` | `/reveal` |
| [/compose](../src/prompts/compose.md) | `/what-else-could-it-do` | `/composability` | `/alchemy` |
| [/notice](../src/prompts/notice.md) | `/look-again` | `/habituation` | `/awaken` |

Choose **Settings → Spellbook language**. You can still find every name in the table. The four names on a row call up the same words. Your choice of name never becomes an extra instruction for the agent.

## Read across the shelves

### When you can feel yourself agreeing too quickly

An agent has explained a failure so well that you’re ready to let it fix the code. You have at least three interesting choices.

- [/challenge](../src/prompts/challenge.md) asks the agent to resist **your** confidence. “Don’t borrow my confidence. If I’m steering us wrong, tell me while it’s still cheap to turn.”
- [/consult](../src/prompts/second-opinion.md) asks for a judgment independent of **both of you**. The second thinker should encounter the evidence before learning the favored answer.
- [/distinguish](../src/prompts/witness.md) asks for a case in which two explanations predict different outcomes. Perhaps you’ve had enough opinions.

The distinction matters. An excellent critique of an answer you’ve already seen can’t tell you whether you would have arrived there on your own.

### When you’ve been working on it too long

Suppose an agent has written a clever search algorithm. It’s made the algorithm faster eleven times. The last three improvements were tiny. There’s now a small industry of scripts in the working directory for tuning that particular algorithm.

What should the next mind inherit?

[/brief](../src/prompts/handoff.md) preserves the explanation, the failed attempts and the reasons behind the choices. You might want it if a colleague is about to maintain the code.

[/relay](../src/prompts/relay.md) asks for almost the opposite. Keep the best verified result, but let someone encounter it without the old theories *or the tools built around those theories*. A clean conversation in a room full of tuning scripts still offers a powerful suggestion about what to try next.

[/reimagine](../src/prompts/reimagine.md) goes further. If we were starting today, would we even build a search algorithm? Perhaps the right data structure makes the search unnecessary.

There’s no reset button hiding in these spells. They’re requests. If independence matters, ask what the next thinker actually saw. A different directory isn’t a security boundary, and a request for restraint isn’t a spending cap. See [workspaces](task-workspaces.md) and [execution limits](task-accounting.md).

### When the thing works but doesn’t sing

Try [/polish](../src/prompts/polish.md) on something you use often:

> Make this a pleasure to live with. Pay particular attention to the tiny demands it makes of someone who uses it a hundred times a day. I’d gladly trade a spectacular first impression for a small kindness they’ll feel every time.

Now read [/inhabit](../src/prompts/inhabit.md). It asks you to surrender the advantage of knowing what the thing means because you made it. It’s possible for the same interface to be kind to an expert and bewildering to everyone else. The two spells give you a way to articulate that tension.

### When you want to stay in the conversation

[/listen](../src/prompts/listen.md) asks the agent to leave room for a thought that isn’t finished. [/predict](../src/prompts/predict.md) asks it to keep the answer from you long enough for you to make a guess. Neither needs to produce a document. Sometimes a particularly good response ends a sentence sooner than it otherwise would.

## Put two ideas in the same room

Suppose you’re replacing the part of a program that saves someone’s work. Select [/aspire](../src/prompts/aspire.md) and [/preserve](../src/prompts/preserve.md) in the same draft, leaving a blank line between them. Add:

> People keep asking for a better recovery dialog. What I really want is for them to stop worrying about losing work. We have ten years of files in the wild. Stay at the design stage.

One spell invites a much larger ambition. The other asks what you owe the people who have trusted you so far. Your sentence tells the agent where the tension lives. Read the result and cut anything that gets in the way.

That’s composition. No special syntax, no prescribed order of operations. A reasoning process can decide what the two thoughts mean together.

## Write for the next intelligence

After an unusually good exchange, try [/distill](../src/prompts/distill.md):

> What could I have said at the beginning that would have made the best part of this work more likely?

Look for the point where the work changed direction. It may be a sentence you almost didn’t send. Try it on a different problem. Does it still change what the agent notices, attempts, or refuses to compromise?

Keep the hard-won distinction. Lose the choreography. “Get another opinion” loses something essential if you wanted independence. “Start three agents and ask each for a five-point report” makes decisions that a better intelligence might make differently. The part worth keeping is that the next thinker should form a judgment before seeing yours.

Sometimes the best thing to save is a test or a program, and sometimes it’s a question. [Adding a spell](workspace-reference.md#spellbook) takes one Markdown file. It costs nothing in another conversation’s working context until someone chooses to use it.
