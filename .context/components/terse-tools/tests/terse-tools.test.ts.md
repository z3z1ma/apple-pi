## file

Spacing tests render real Pi message and tool components through a Container. Cover intermediate tool-only turns and turns with hidden thinking, and assert the resulting transcript rows and expansion hint.
Why: classifying a sibling as transparent is an implementation choice, not the user contract. Either intermediate shape must leave adjacent tool rows with the hint on the final row; visible assistant text and thought cards retain their own separation.
Check that a notice renders compactly after registration and that rows returned by an earlier public render stay unchanged.
Why: Pi 1.7 reuses these rows, so the old mutation corrupts the earlier result even though the compact notice still appears. Pinned Pi 1.4 returns fresh rows and cannot distinguish this regression on its own.
Coupled: components/terse-tools/src/patch.ts, components/shared/src/compact-custom-message.ts, docs/terse-tools.md
Verify: components/terse-tools/tests/terse-tools.test.ts
