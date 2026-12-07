# json-render: validation-to-render path (experiment)

**Status:** experiment result, 2026-12-06. Resolves the caveat in [json-render.md](json-render.md) and [spec.md](spec.md#task-local-decision-surfaces). Since then the validator (`src/instruments/validate.ts`) also accepts top-level `data` sources, `repeat`, `visible`, `$item`, `$index`, `$template` and the state actions; a value known only while the view runs is checked when it renders. The agent-facing description is generated from the registry into `<state>/reference/views.md`. Spike (outside this repo): `/private/tmp/claude-502/s/605852170980/scratchpad/json-render-spike`. The spike is in a scratch folder and can be lost; copy what you need. The paths `src/validate.ts` and `src/catalog.ts` below are the spike's; the host's are `src/instruments/validate.ts` and `src/instruments/catalog.ts`. The host's actions are `choose`, `draft`, `open`, `setState`, `pushState` and `removeState`; the host validates the state actions, so the "Not proven" list below about `repeat`, `visible` and `$template` is out of date.

## Versions tested

- `@json-render/core` and `@json-render/react` **0.23.2**. This is the latest npm release (`npm view`, published 2026-11-19). Because it is also the version in the report, there is no difference between versions to check.
- `react`/`react-dom` 19.3.1 (React peer `^19.2.3`; this repo declares `^19.3.1`), `zod` 4.6.7 (core peer `^4`), Node 26.7, Playwright 1.65.2 with Chromium.

## Both reported discrepancies: reproduced

`node checks/repro.mjs` (uses `schema` from `@json-render/react/schema`):

| Case | Observed |
|---|---|
| One-component catalog, `summary: z.string()`, literal `"mira:42"` | `success: true` |
| Same catalog, `summary: {"$state":"/summary"}` | `success: false`, `elements/e/props/summary: expected string, received object` |
| `Choice` with top-level `state`, element `on` and `watch` | `success: true`; top-level keys `[state,root,elements]` become `[root,elements]`; element keys `[type,props,children,on,watch]` become `[type,props,children]` |

Cause (installed `core/dist/index.mjs`, `buildZodType`): the React spec schema declares only `root`, `elements.{type,props,children,slots,visible,repeat}`. It builds with `z.object`, and `z.object` silently strips unknown keys. `propsOf` uses the component's own props schema **only when the catalog has exactly one component**, so `$state` fails against `z.string()`.

Additional gaps found in the same run:

- When the catalog has two or more components, `propsOf` becomes `record(string, unknown)`. `Text` with `text: 123, bogus: true` gives `success: true`, so `catalog.validate` does not check prop types.
- An unknown action name (`"rm -rf"`) gives `success: true`. The `on` field is stripped, so its content is never checked.
- `catalog.validate` accepts a missing child. `validateSpec` rejects it (`missing_child`).
- The renderer is lenient (`checks/cycle-ssr.tsx`, unvalidated spec). For a missing child or an unknown type, it renders the rest of the spec and only writes a console warning. Output: `<div class="stack"><p>still rendered</p></div>`. `validateSpec` does not detect a child cycle (a→b→a). When rendered, the cycle ran `renderToString` out of heap: `FATAL ERROR: Reached heap limit` after about 44 s.
- From reading the source (not run): `ActionProvider` looks up `handlers[name]` on a plain object, so names such as `constructor` resolve to `Object.prototype` members. Built-ins (`setState`, `pushState`, `removeState`, `push`, `pop`, `validateForm`) run without any host handler. `onSuccess`/`onError` can chain to more actions. `watch` runs actions when state changes, without a click. `createRenderer(..., { onAction })` wraps the handlers in a `Proxy` that sends **every** action name to `onAction`.

**Conclusion:** `catalog.validate(...).data` is not safe to render, and `catalog.validate(...).success` does not mean the spec is safe to render.

## Recommended path

File text → `validateInstrument(text)` → either a fallback that lists the errors, or `<JSONUIProvider initialState={spec.state} handlers={hostHandlers}><Renderer spec={spec} /></JSONUIProvider>`.

`validateInstrument` (`src/validate.ts`, 89 lines) gets its schema from the same json-render catalog (`src/catalog.ts`). It does these checks in order:

1. `JSON.parse`.
2. A **strict** envelope schema: `strictObject` everywhere, with `type ∈ catalog.componentNames` and `action ∈ catalog actions`. Only the keys `root`, `state`, `elements.{type,props,children,on}` are allowed. Any other key (`watch`, `repeat`, `visible`, `slots`, `onSuccess`, `confirm`, extra top-level keys) causes a rejection, not a silent strip.
3. Core `validateSpec`: root and missing child.
4. A host check for child cycles.
5. For each element: props can use only `{"$state":"/ptr"}` or `{"$bindState":"/ptr"}` expressions (any other `$` key causes a rejection). The host resolves the props against `spec.state` with core `resolveElementProps`, then parses them with the component's strict props schema. Upstream `experimental_composeSpec` uses the same method (`validateCandidate`). The host also checks that the event name is in the component's `events`.
6. On success, the function returns **the parsed input itself**, deep-frozen. It does not return a parser's output. Because step 2 is strict, it cannot remove any field, so the validated value is the rendered value.

Action handling: the host passes its own `handlers` object to `JSONUIProvider`, not `createRenderer`'s `onAction`. The host's handler checks `params` again with the catalog's action schema. The host's handler also adds the **revision that the host loaded**, not a revision written in the spec. Because built-ins are not in the action enum, the agent cannot use them.

```ts
const shape = envelope.safeParse(input);              // strictObject; type/action are enums
const errors = [...validateSpec(spec).issues.filter(e => e.severity === "error"), ...cycleErrors(spec)];
for (const [key, el] of Object.entries(shape.data.elements)) {
  errors.push(...expressionErrors(el.props, key));    // only $state / $bindState
  const r = components[el.type].props.safeParse(resolveElementProps(el.props, { stateModel: spec.state ?? {} }));
  // plus: every key of el.on must be in components[el.type].events
}
return errors.length ? { ok: false, errors } : { ok: true, spec: deepFreeze(input) };
```

## Evidence for each requirement

`npm test` in the spike runs 20 node tests and then the Playwright journey. All pass.

| Requirement | Check | Observed |
|---|---|---|
| Rejects unknown type, missing child or root, cycle, non-JSON, wrong or unknown prop, `$state` to a missing path or wrong type, `$computed`, `watch`, extra top-level key, unknown, `constructor` or `setState` action, `onSuccess`, an event the component does not emit, bad ref target | `checks/validate.test.ts` | 20/20 pass |
| `state`, `$state`/`$bindState` and `on` survive | same test: `deepEqual(result.spec, JSON.parse(file))` and asserts on `state`, `pick.on`, `pick.props.selected` | pass |
| `$state` bound to a `z.string()` prop is accepted when it resolves to a string | same test | pass |
| A click calls the host handler once with the exact option and revision | `checks/browser.mjs` | `[{ optionId: 'B', revision: 1, author: 'operator' }]`, server POST count 1 |
| Typing into the bound input, two host re-renders, and a reload (StrictMode on) fire nothing | same | POST count stays 1; after reload `operator chose B on revision 1` appears once |
| An absent action binding executes nothing, and the page still works | `instruments/no-action.json` | selection shown (`aria-pressed=true`), POST count unchanged |
| Malformed spec, unknown action or missing file shows a readable fallback, nothing renders or runs, and host controls stay | same | e.g. `This instrument cannot be shown … Element "page" references child "ghost" …`; `… action: Invalid input: expected "chooseOption"`; `cannot load: HTTP 404` |

Click path: the `Choice` component calls `useBoundProp` setter (writes `/choice`), then `emit("select")`. The binding params `{"optionId":{"$state":"/choice"}}` resolve from the live store when the event fires, and the browser test shows the new value.

## Costs observed

- Bundle, esbuild minified production: React only 223 kB (69 kB gz). React + zod 678 kB (162 kB gz). Full spike page 751 kB (185 kB gz). json-render itself adds about 73 kB min (about 23 kB gz): core 43.5 kB, react 22.1 kB. Zod 4 (`import { z }`, required by core) is the largest part, at 443 kB min in the bundle. This repo does not declare zod directly today.
- For the six-component spike catalog, `catalog.prompt()` is 15,989 characters (144 lines). It teaches features that the host validator rejects (`repeat` 27×, `visible` 19×, `watch` 6×, `setState` 5×). Agents should read a short catalog file written by the host, on demand, not this generated prompt. The generated `catalog.jsonSchema()` (563 characters) has the same multi-component `propsOf` gap as `catalog.validate`.
- `defineRegistry` requires `actions` when the catalog declares actions. The spike passes `actions: {} as never` and gives the real handlers to `JSONUIProvider` for each load.

## Not proven

- A `$state` expression is checked only against the **initial** `spec.state`. Later state values are user input from `$bindState`. They are not checked again, except that the host handler checks action params again.
- `repeat`, `visible`, `slots`, `$template` and other expressions are rejected, not supported. Each one needs its own check before it can be allowed.
- The spike does not test: the integration with the real host or Pi, authorship and attribution beyond a constant `operator`, objections, side discussions, forks, saved-view compatibility when the catalog changes, outdated-revision handling, accessibility, behavior in a browser other than Chromium, and the renderer's runtime behavior with a cyclic spec in a browser (only SSR was run).
- I did not run the prototype-name and `Proxy` behaviors of the unvalidated library path. They come from reading the source. The validator blocks them, and that blocking is tested.
