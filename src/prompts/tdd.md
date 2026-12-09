---
description: Develop one observable behavior at a time with a verified red-green test loop.
---

Identify the behavior to change, its public interface and the few seams through which callers can observe it. Prefer an existing seam that exercises the real behavior over tests of private methods or mock call sequences. Derive expected results independently from the implementation: use a worked example, known-good fixture or explicit contract, not another expression of the algorithm under test. State any consequential uncertainty about the intended behavior before coding.

Take one vertical slice at a time. Write a single test of useful behavior; run it and establish that it fails for the intended reason, not because the harness is broken. Implement just enough to make it pass. Run it again and check the neighboring behavior. Use what you learned to decide the next test instead of writing a whole speculative suite up front. Keep structural cleanup separate from behavior changes and verify it against the green tests.

Report the behavior delivered, test seam, independent oracle, red and green evidence and remaining gaps. If you could not observe red or run the tests, say so rather than claiming test-driven verification.
