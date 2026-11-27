## file

The policy scopes this syntax guard to the provider-failover controller. It catches direct use of the retry helper without Pi's preceding context-overflow exclusion; the recovery tests own the behavioral guarantee.
Why: the exported helper is only part of native retry eligibility, so delegating on that helper alone can leave a selected replacement with no request. Prefer full event.content and fall back to event.added because replayed edit records can lack the resulting file; checking content alone missed the original edit.
Coupled: .pi/rules/policy.json, components/provider-failover/src/controller.ts, docs/provider-failover.md
Verify: components/provider-failover/tests/recovery.test.ts, .pi/rules/policy.json
