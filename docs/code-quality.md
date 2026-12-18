# Code quality

The source quality gate is `npm run quality`. It is intended to run on a developer's machine without model credentials, a browser, or a native desktop build. Install the locked JavaScript tools with `npm ci` (Node 26 or newer). Run `npm run format` to apply formatting, then rerun the gate.

For the full gate, including native tooling, dependency advisories and tests, run `npm run quality:all`. It requires ShellCheck, Rust with `rustfmt` and `clippy`, `cargo-audit`, Chrome, and the Tauri build prerequisites described in [desktop build instructions](desktop.md). Before the first native check, build the desktop sidecar using the desktop instructions (Tauri validates the presence of its target-specific external binary). The optional formal verification engines are described in the [host reference](host-reference.md#formal-verification-shared-with-the-pi-extension).

## GitHub Actions

On pull requests and pushes to `main`, [CI](../.github/workflows/ci.yml), [Desktop](../.github/workflows/desktop.yml) and [Linux ARM64 CLI](../.github/workflows/linux-arm.yml) run independently. CI and Desktop can also be run manually. New commits cancel obsolete branch and PR runs.

| Job | Coverage | Local command |
| --- | --- | --- |
| Fast tests | Browser-free tests for SQLite, context, network, UI models, releases and other core contracts. No UI build or Rust compilation. | `npm run test:fast` |
| Static checks | The source quality gate used by pre-commit, plus ShellCheck, workflow linting and release version consistency. | `npm run quality`, `npm run check:shell`, `actionlint`, `node scripts/release.mjs check` |
| Integration and browser | Every other `test/*.test.ts` file, including Chrome journeys, scale and network tests, across three parallel runners. | `npm run test:integration` or e.g. `npm run test:integration -- --test-shard=1/3 --test-concurrency=2` |
| Desktop | Apple silicon and Intel Macs, Linux and Windows builds, Rust tests, rustfmt and Clippy, standalone smoke tests and platform-specific checks. | `npm run build:desktop`, `npm run check:rust`, `npm run test:rust`, `node scripts/smoke-native.mjs` |

The [suite selector](../scripts/test-suite.mjs) assigns new test files to integration by default. Promote small, deterministic files to the fast list; removing a listed file without updating the list fails CI. `npm test` still runs both groups together. Tests with extra prerequisites such as real model credentials, optional verification engines or WebKit can skip; CI does not provide provider secrets. Dependency audits remain separate from these gates.

Use [Release](../.github/workflows/release.yml) for an on-demand packaging rehearsal. It reuses all three workflows, then verifies the complete artifact set and generates checksums and both Homebrew packages. Only a matching tag push publishes a [prerelease](releases.md).

## Tool choices

| Command | Tool | Purpose |
|---|---|---|
| `npm run check:types` | TypeScript 7 | Strict compiler checks, including explicit overrides and complete return paths. `npm run check` remains a compatibility alias. |
| `npm run lint` | Oxlint + native TypeScript-aware linting | Fast correctness and semantic rules across application, tests, extensions, examples and scripts. |
| `npm run format:check` | Oxfmt | Consistent TS, JS, CSS, JSON and configuration formatting. Generated output, lockfiles and intentionally authored test fixtures are excluded. |
| `npm run lint:docs` | markdownlint-cli2 | Structural Markdown checks, preserving long prose lines. |
| `npm run check:docs` | Markdown AST and actual registries | Local links, complete JSON and marked shell examples, generated [operation schemas](reference-schemas.md). |
| `npm run lint:css` | Stylelint + recommended config | CSS syntax, values, selectors and declarations. |
| `npm run check:dead` | Knip | Unused files, exports and dependencies, accounting for dynamic entry points. |
| `npm run check:cycles` | Knip | Static runtime import cycles (type-only and dynamic import edges excluded). |
| `npm run check:complexity` | Oxlint + Oxc parser | Cyclomatic complexity and control-flow nesting, with a per-function debt baseline. |
| `npm run check:duplicates` | jscpd | Token-based production TypeScript and TSX duplication (at least 80 tokens and 6 lines; no clones allowed). |
| `npm run check:shell` | ShellCheck | Shell correctness and portability. |
| `npm run check:rust` | rustfmt + Clippy | Hub and desktop formatting and lint diagnostics; warnings fail the check. |
| `npm run check:audit` | npm audit | Dependency advisories, with moderate or higher severity failing the gate. |
| `npm run check:audit:rust` | cargo-audit | RustSec advisories for the hub and desktop lockfiles. |
| `npm run test:coverage` | Node test runner + V8 coverage | Test coverage of the TypeScript source loaded by Node; not a measurement of browser execution. |

Oxlint and Oxfmt use native implementations and work with TypeScript 7, making full-project checks inexpensive. Knip complements the compiler with whole-project reachability and dependency-graph analysis, using the same entry-point configuration for unused code and static import cycles. Cycles are configured as errors. These tools serve different purposes; adding multiple overlapping generic lint engines is less useful than enforcing a well-understood set of checks. The lockfile fixes tool versions for reproducibility.

## Formatting and markup scope

- Oxfmt formats supported source files with two-space indentation, double quotes, semicolons and a 120-column target. It also rejects malformed JSON, so no separate JSON syntax checker is needed for those files. The generated npm lockfile, ignored state, build outputs and intentionally authored test fixtures are excluded.
- Markdownlint checks `README.md`, `docs/**/*.md` and `examples/**/*.md`, not fixture documents. It allows long prose lines, varied table layout, list numbering and bold labels, retaining the existing writing style.
- ShellCheck checks the maintained shell scripts in `scripts/`, `src-tauri/` and `src-tauri/icons/`.
- Stylelint checks CSS under `src/` using the recommended correctness rules rather than the standard preset, which adds many stylistic rules that overlap with or conflict with Oxfmt. Specificity and repeated-selector checks are disabled because the UI intentionally uses layered overrides and separate state rules. The narrow property-value exception, `position-visibility: anchors-visible`, is valid CSS anchor positioning ahead of the linter grammar data.
- Formatting and linting do not replace application schema validation or behavioral and visual browser tests.

## Documentation checks and updates

- Run `npm run check:docs` without credentials or Chrome. It checks Markdown in the Git index and new non-ignored files, using exact tracked path spelling and checking that targets exist. Markdown headings use an approximate GitHub-style slug (lowercase, punctuation removed, spaces mapped to hyphens, repeated headings numbered); quoted HTML anchor IDs/names are recognized. External URLs and non-Markdown fragments are not resolved. Editorial relevance, Unicode slug corner cases and external link health still need review.
- A complete `json` fence must parse. Add `op=browser:NAME` or `op=native:NAME` after the language to validate an operation's arguments against its actual declaration, with normal argument preparation/coercion. Use `json fragment` for deliberately incomplete JSON. Mark shell examples `sh runnable` (or `bash runnable`) for `bash -n` syntax checking, and `sh template` for intentional placeholders; historical unmarked shell fences are not checked. No documented shell command is executed by this lightweight gate.
- Run `npm run docs:generate` to refresh the committed schema/inventory appendix after a registry or migration change. The browser model declarations come from the exact fixture checked by the compose test, HTTP and native declarations from their registries. Discovery and parameters do not prove caller authorization; the corresponding integration tests check refusals and lifecycle behavior.
- Run `npm run test:docs` for the isolated SQL example fixtures and Chrome first-result smoke of the actual scripted demo (not its full seeded `ready` state). It builds the UI and uses no paid model or external service. These tests also run in `npm test`. The view and native package behavior suites cover their separate examples and contracts.

## Git hook (optional)

Install [pre-commit](https://pre-commit.com/) and the npm dependencies, then run:

```sh runnable
pre-commit install
pre-commit run --all-files
```

The hook checks the whole source graph, not just staged filenames, because unused exports, types and cycles are cross-file properties. Native Rust formatting and ShellCheck run when their corresponding files are modified. The hook does not rewrite code, download packages, audit the network or run the full test suite. Use the full gate separately before integrating a substantial change.

## Policy and limitations

- Fix diagnostics at the source. Narrow exceptions should explain why the code is correct; avoid file-wide suppressions or disabling a rule just to make a check pass.
- TypeScript is strict. `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are enabled across production, extensions, examples and tests. Model required lookups and optional fields accurately; do not substitute broad assertions for validated invariants. `noPropertyAccessFromIndexSignature` remains off for dynamic schema access. `skipLibCheck` remains enabled because installed SDK declarations currently fail the full dependency declaration check.
- Dependency audits are not proof of security. The latest audit still reports a low-severity transitive KaTeX advisory through `micromark-extension-math` (used by `remark-math` and the Markdown linter). npm's proposed repair would downgrade `remark-math` across major versions; track upstream compatible updates instead. RustSec reports the transitive `chrono` crate as unmaintained. A narrow override updates the SDK's pinned `minimatch` to a patched version; remove it when the SDK updates its pin.
- New functions must stay at cyclomatic complexity 10 or below and block depth 3 or below. Existing violations are recorded in `scripts/complexity-baseline.json` by source file and lexical function identity (including occurrence numbers for repeated anonymous callbacks), not line number. The baseline stores each measured complexity and a sorted list of over-depth blocks, so a regression in one function cannot be offset by improvements elsewhere. `node scripts/check-complexity.mjs --report` prints current measurements. Remove or reduce obsolete allowances when improving a function; do not add allowances or raise them to accommodate new complexity. Review identity changes from moved or renamed functions explicitly rather than replacing the baseline wholesale. The baseline is reviewed like source code.
- Initial measurements found 228 over-complex functions and 35 over-depth blocks across 234 function entries. The largest existing functions are UI components (`Composer`, `Plot`, `TrajectoryView`), with substantial debt in request routing, context validation, instrument validation and timeline scoring. All 234 recorded allowances have now been eliminated through module-specific refactoring and regression tests. Cyclomatic complexity and block depth are not cognitive-complexity measurements.
- Coverage and complexity are signals for improving behavior, not targets for mechanical refactoring. Browser, integration and scale tests are particularly important for changes to the host or UI.
