import { z } from "zod";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { resolveElementProps, validateSpec, VisibilityConditionStrictSchema, type Spec } from "@json-render/core";
import {
  actionDefinition,
  actions,
  canPropose,
  componentNames,
  definition,
  families,
  madeName,
  nonProposable,
  type ActionName,
  type ComponentDef,
  type proposable,
} from "./catalog.ts";
import { formats } from "./parse.ts";
import { parameters, recordInputError, taskInputError } from "../parameters.ts";

// json-render's own catalog.validate strips `state` and `on` and skips prop types, so the host checks the input
// strictly and renders the checked input itself. A value that is only known while the view runs (data, a repeat
// item, an action's live state) is checked when it renders, not here.

const pointer = z.string().startsWith("/");
const read = z.strictObject({ $state: pointer });
const value = z.union([z.string(), z.number(), z.null(), read]);
const path = z.union([z.string().min(1), read]);
const as = z.enum(formats).optional();
const kinds = {
  sql: z.strictObject({
    sql: z.string().min(1),
    params: z.array(value).optional(),
    from: z.array(z.string()).optional(),
  }),
  file: z.strictObject({ file: path, as }),
  files: z.strictObject({ files: path, as }),
  run: z
    .strictObject({
      run: z.string().min(1),
      args: z.array(value).optional(),
      every: z.number().positive().optional(),
      as,
      stream: z.literal(true).optional(),
      last: z.number().int().positive().optional(),
    })
    .refine((run) => !(run.stream && run.every), "a streamed command runs once; every is for one that ends")
    .refine((run) => !run.stream || run.as === undefined || run.as === "lines" || run.as === "jsonl", {
      message: "a streamed command's as is lines or jsonl",
      path: ["as"],
    })
    .refine((run) => run.stream || run.last === undefined, {
      message: "last is for a streamed command",
      path: ["last"],
    }),
};
export type Source = { [kind in keyof typeof kinds]: z.infer<(typeof kinds)[kind]> }[keyof typeof kinds];
// A source is told apart by its one key sql, file, files or run, so an error names what is wrong with that kind.
const source = z.custom<Source>().superRefine((value, context) => {
  const kind =
    value && typeof value === "object" ? (Object.keys(kinds) as (keyof typeof kinds)[]).filter((k) => k in value) : [];
  if (kind.length !== 1)
    return void context.addIssue({ code: "custom", message: 'a source has one of "sql", "file", "files" or "run"' });
  for (const issue of kinds[kind[0]!].safeParse(value).error?.issues ?? [])
    context.addIssue({ code: "custom", message: issue.message, path: issue.path });
});

const binding = z.strictObject({
  action: z.enum(Object.keys(actions) as [ActionName, ...ActionName[]]),
  params: z.record(z.string(), z.unknown()).optional(),
});

const envelope = z.strictObject({
  root: z.string().min(1),
  to: z.array(z.string().min(1)).optional(),
  state: z
    .record(z.string(), z.unknown())
    .refine((state) => !("data" in state), "state.data is where data sources load; name state something else")
    .refine(
      (state) => !("acts" in state),
      "state.acts is where the host puts this view's acts; name state something else",
    )
    .optional(),
  data: z.record(z.string().regex(/^[A-Za-z_][\w-]*$/, "a data name is letters, digits, _ or -"), source).optional(),
  elements: z.record(
    z.string(),
    z.strictObject({
      type: z.enum(componentNames),
      props: z.record(z.string(), z.unknown()),
      children: z.array(z.string()).optional(),
      visible: VisibilityConditionStrictSchema.optional(),
      repeat: z.strictObject({ statePath: pointer, key: z.string().optional() }).optional(),
      on: z.record(z.string(), binding).optional(),
    }),
  ),
});

const expressions: Record<string, z.ZodType> = {
  $state: z.strictObject({ $state: pointer }),
  $bindState: z.strictObject({ $bindState: pointer }),
  $item: z.strictObject({ $item: z.string() }),
  $index: z.strictObject({ $index: z.literal(true) }),
  $template: z.strictObject({ $template: z.string() }),
};

type Path = (string | number)[];
type Found = { errors: string[]; unknown: Path[]; items: Path[]; scoped: boolean };
const found = (): Found => ({ errors: [], unknown: [], items: [], scoped: false });
const isData = (path: string) => path === "/data" || path.startsWith("/data/");
const isActs = (path: string) => path === "/acts" || path.startsWith("/acts/");

// Every expression in a value: the unsupported ones as errors, and where the value is unknown until the view runs.
function scan(value: unknown, at: Path, live: boolean, found: Found) {
  if (Array.isArray(value)) return value.forEach((v, i) => scan(v, [...at, i], live, found));
  if (!value || typeof value !== "object") return;
  const dollar = Object.keys(value).filter((k) => k.startsWith("$"));
  if (dollar.length === 0) return Object.entries(value).forEach(([k, v]) => scan(v, [...at, k], live, found));
  const rule = dollar.length === 1 ? expressions[dollar[0]!] : undefined;
  if (!rule?.safeParse(value).success)
    return void found.errors.push(`${at.join("/")}: unsupported expression ${JSON.stringify(value)}`);
  recordExpression(value as Record<string, unknown>, at, live, found);
}

function expressionUnknown(expression: Record<string, unknown>, live: boolean) {
  if ("$item" in expression || "$index" in expression || "$template" in expression) return true;
  const state = expression.$state ?? expression.$bindState;
  return typeof state === "string" && (live || isData(state) || isActs(state));
}

function recordExpression(expression: Record<string, unknown>, at: Path, live: boolean, found: Found) {
  if ("$item" in expression) found.items.push(at);
  if ("$item" in expression || "$index" in expression) found.scoped = true;
  if (typeof expression.$bindState === "string" && isActs(expression.$bindState))
    found.errors.push(`${at.join("/")}: /acts is the host's; read it with $state`);
  if (expressionUnknown(expression, live)) found.unknown.push(at);
}

// Only task mutations and observations/links are human acts. The operation owns the
// required/allowed fields per branch; a dynamic task action is rechecked once resolved.
function branchError(operation: string, input: Record<string, unknown>, binding: boolean) {
  if (operation === "record") {
    if (Object.hasOwn(input, "decision")) return "A view does not propose decision updates.";
    if (input.relation === "allows-acts" || input.relation === "revokes-acts")
      return "A view cannot change direct-action permission. Use the host control instead.";
    return recordInputError(input);
  }
  if (operation !== "task" || (binding && expressive(input.action))) return;
  if (typeof input.action !== "string" || !["rename", "draft", "ready", "block", "close"].includes(input.action))
    return "A view proposes task actions rename, draft, ready, block or close.";
  return taskInputError(input);
}

// Check a binding before resolving expressions, then the actual act in the page and
// on the server. A resolved value is data, even if it contains keys starting with $.
function bindingProposalErrors({ operation, params = {} }: Record<string, unknown>, at: string): string[] {
  if (typeof operation !== "string" || !canPropose(operation) || !isParams(params)) return [];
  return proposalErrors(operation, params, at, true);
}

function proposalErrors(
  operation: (typeof proposable)[number],
  params: Record<string, unknown>,
  at: string,
  binding: boolean,
): string[] {
  const schema = parameters[operation];
  const fields = schema.properties as Record<string, TSchema>;
  const error = branchError(operation, params, binding);
  const errors = error ? [`${at}/params: ${error}`] : [];
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(params, key)) errors.push(`${at}/params: ${operation} needs ${key}`);
  }
  for (const [key, value] of Object.entries(params)) {
    if (!Object.hasOwn(fields, key))
      errors.push(`${at}/params/${key}: ${operation} takes ${Object.keys(fields).join(", ")}`);
    else errors.push(...fieldErrors(fields[key]!, value, `${at}/params/${key}`, binding));
  }
  return errors;
}

function isParams(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fieldErrors(field: TSchema, value: unknown, at: string, binding: boolean): string[] {
  const template = (value as { $template?: unknown })?.$template;
  if (binding && expressive(value)) {
    return typeof template === "string" &&
      /integer|number/.test(String((field as { type?: unknown }).type)) &&
      !/^\$\{[^}]+\}$/.test(template)
      ? [`${at}: a number; a $template here is one \${…}`]
      : [];
  }
  return [...Value.Errors(field, Value.Convert(field, value))].map((e) => `${at}${e.instancePath}: ${e.message}`);
}

// An act as a view proposes it while it runs: its parameters with the host's coercion, so a $template that reads as one
// number is that number, or the error that keeps it from the composer.
export function proposal(operation: string, params: unknown): { params: Record<string, unknown> } | { error: string } {
  if (!isParams(params)) return { error: "A proposal takes a JSON object." };
  if (!canPropose(operation)) {
    if (nonProposable.has(operation) || !madeName.test(operation))
      return { error: `A view does not propose ${operation}.` };
    // An operation an agent made takes any JSON; the host checks registration on commit.
    return { params };
  }
  const errors = proposalErrors(operation, params, operation, false);
  return errors.length
    ? { error: errors.join("; ") }
    : { params: Value.Convert(parameters[operation], params) as Record<string, unknown> };
}

const expressive = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(expressive)
    : !!value &&
      typeof value === "object" &&
      Object.entries(value).some(([k, v]) => k.startsWith("$") || expressive(v));

// A schema's issues, except those at or under a value that is only known while the view runs.
function issues(schema: z.ZodType, value: unknown, unknown: Path[], at: string) {
  const result = schema.safeParse(value);
  if (result.success) return [];
  const known = result.error.issues.filter((i) => !unknown.some((u) => u.every((key, n) => i.path[n] === key)));
  return known.map((i) => `${at}/${i.path.join("/")}: ${i.message}`);
}

// The sources a sql source reads with from: each one declared, and none that leads back to the source itself.
function inputErrors(data: Record<string, Source>): string[] {
  const inputs = (name: string) =>
    ("from" in data[name]! ? (data[name]!.from ?? []) : []).filter((input) => input in data);
  const back = (from: string, to: string, seen: Set<string>): string[] | null => {
    for (const input of inputs(from)) {
      if (input === to) return [input];
      if (seen.has(input)) continue;
      seen.add(input);
      const rest = back(input, to, seen);
      if (rest) return [input, ...rest];
    }
    return null;
  };
  return Object.keys(data).flatMap((name) => {
    const unknown = ("from" in data[name]! ? (data[name]!.from ?? []) : [])
      .filter((input) => !(input in data))
      .map((input) => `data/${name}/from: no source ${JSON.stringify(input)}`);
    const cycle = back(name, name, new Set());
    return cycle ? [...unknown, `data/${name}/from: cycle ${[name, ...cycle].join(" -> ")}`] : unknown;
  });
}

// The view state a source reads: each {"$state": pointer} in it, at any depth.
export const statePointers = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(statePointers)
    : value && typeof value === "object"
      ? "$state" in value
        ? [String(value.$state)]
        : Object.values(value).flatMap(statePointers)
      : [];

function cycleErrors(spec: Spec): string[] {
  const errors: string[] = [];
  const done = new Set<string>();
  const path: { key: string; children: string[]; next: number }[] = [];
  const onPath = new Set<string>();
  const visit = (key: string) => {
    if (onPath.has(key)) errors.push(`cycle: ${[...path.map((step) => step.key), key].join(" -> ")}`);
    else if (!done.has(key)) {
      done.add(key);
      onPath.add(key);
      path.push({ key, children: spec.elements[key]?.children ?? [], next: 0 });
    }
  };
  visit(spec.root);
  while (path.length) {
    const step = path.at(-1)!;
    if (step.next < step.children.length) visit(step.children[step.next++]!);
    else onPath.delete(path.pop()!.key);
  }
  return errors;
}

// Whether a source is a run or reads one, at any depth.
const runs = (data: Record<string, Source>, name: string, seen = new Set<string>()): boolean =>
  !seen.has(name) &&
  !!data[name] &&
  ("run" in data[name] ||
    ("from" in data[name] && (data[name]!.from ?? []).some((input) => runs(data, input, seen.add(name)))));

export type Option = { id: string; label: string };
export type View = Spec & { data?: Record<string, Source>; to?: string[] };

export function choiceOptions(spec: Spec): Option[] {
  return Object.values(spec.elements).flatMap((el) =>
    el.type === "Choice" ? (el.props as { options: Option[] }).options : [],
  );
}

// Whether a reference names a view: view:<name or path>, or file: of a view file.
export const namesView = (ref: string) => /^(view:|file:.*\/instruments\/[^/]+\.(json|html)\b)/i.test(ref);

// Each open action whose reference is written out and names a view, with where it is in the spec.
export const viewsOpened = (spec: Spec) =>
  Object.entries(spec.elements).flatMap(([key, el]) =>
    Object.entries((el as { on?: Record<string, { action: string; params?: { ref?: unknown } }> }).on ?? {}).flatMap(
      ([event, { action, params }]) =>
        action === "open" && typeof params?.ref === "string" && namesView(params.ref)
          ? [{ at: `elements/${key}/on/${event}/params/ref`, ref: params.ref }]
          : [],
    ),
  );

export type Validated = { ok: true; spec: View } | { ok: false; errors: string[] };

// Agent-authored input of any shape or depth becomes a result, never a throw. An inline view, written in a message, is
// frozen: it reads nothing live.
export function validateInstrument(text: string, inline = false): Validated {
  try {
    return check(text, inline);
  } catch (error) {
    return { ok: false, errors: [`could not be checked: ${(error as Error).message}`] };
  }
}

function inlineErrors(spec: View): string[] {
  return [
    ...(spec.data ? ["data: a view in a message shows what was written; live data needs a view file"] : []),
    ...Object.entries(spec.elements).flatMap(([key, el]) =>
      el.type in families.live ? [`${key}: ${el.type} reads the live workspace, which needs a view file`] : [],
    ),
  ];
}

// The closed ```view blocks of a text, in order, each with the line its fence opens on.
export function viewBlocks(text: string): { line: number; text: string }[] {
  const blocks: { line: number; text: string }[] = [];
  let open: { fence: string; view: boolean; line: number; body: string[] } | null = null;
  text.split("\n").forEach((row, index) => {
    const fence = /^\s*(`{3,}|~{3,})\s*(\S*)/.exec(row);
    if (!open) {
      if (fence)
        open = { fence: fence[1]!, view: fence[2] === "view" && fence[1]![0] === "`", line: index + 1, body: [] };
    } else if (fence && fence[1]![0] === open.fence[0] && fence[1]!.length >= open.fence.length && !fence[2]) {
      if (open.view) blocks.push({ line: open.line, text: open.body.join("\n") });
      open = null;
    } else open.body.push(row);
  });
  return blocks;
}

function check(text: string, inline: boolean): Validated {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`not JSON: ${(e as Error).message}`] };
  }
  const shape = envelope.safeParse(input);
  if (!shape.success) return { ok: false, errors: shape.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`) };
  return checkSpec(input as View, shape.data.elements, inline);
}

function checkSpec(spec: View, elements: Record<string, Element>, inline: boolean): Validated {
  const stateModel = spec.state ?? {};
  const sources = Object.fromEntries(Object.keys(spec.data ?? {}).map((name) => [name, []]));
  const errors = [
    ...validateSpec(spec.state ? { ...spec, state: { ...spec.state, data: sources, acts: [] } } : spec)
      .issues.filter((i) => i.severity === "error")
      .map((i) => i.message),
    ...cycleErrors(spec),
    ...inputErrors(spec.data ?? {}),
    ...(inline ? inlineErrors(spec) : []),
  ];
  const repeated = repeatedElements(spec);
  for (const [key, el] of Object.entries(elements)) errors.push(...elementErrors(key, el, spec, stateModel, repeated));
  if (!errors.length) {
    const ids = choiceOptions(spec).map((o) => o.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i)))
      errors.push(`option "${id}" appears more than once`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, spec: deepFreeze(spec) };
}

function repeatedElements(spec: Spec) {
  const repeated = new Set<string>();
  const below = Object.values(spec.elements).flatMap((el) => (el.repeat ? (el.children ?? []) : []));
  for (let key = below.pop(); key !== undefined; key = below.pop()) {
    if (!repeated.has(key)) {
      repeated.add(key);
      below.push(...(spec.elements[key]?.children ?? []));
    }
  }
  return repeated;
}

type Element = z.infer<typeof envelope>["elements"][string];
type Binding = z.infer<typeof binding>;

function choiceErrors(key: string, el: Element, data: View["data"]): string[] {
  const errors: string[] = [];
  if (expressive(el.props.options))
    errors.push(`${key}/props/options: written literally; the host records their labels`);
  const items = expressive(el.props.items) ? (el.props.items as { $state?: unknown }).$state : null;
  if (items === null) return errors;
  const source = typeof items === "string" && /^\/data\/[^/]+/.test(items) ? items.split("/")[2] : undefined;
  if (!source || !data?.[source])
    errors.push(
      `${key}/props/items: written in the view or {"$state": "/data/<source>"} of a declared source; the host reads them itself`,
    );
  else if (runs(data, source))
    errors.push(
      `${key}/props/items: read from a run source, which the host does not run to check a choice; use a sql, file or files source`,
    );
  return errors;
}

function bindingErrors(
  at: string,
  event: string,
  b: Binding,
  type: string,
  def: ComponentDef,
  stateModel: Record<string, unknown>,
  props: Found,
) {
  const errors: string[] = [];
  if (!def.events?.includes(event)) errors.push(`${at}: ${type} has no event "${event}"`);
  const only = actionDefinition(b.action).only;
  if (only && (type !== only.component || event !== only.event))
    errors.push(`${at}: ${b.action} is bound only to a ${only.component}'s ${only.event}`);
  const params = found();
  scan(b.params ?? {}, [], true, params);
  props.scoped ||= params.scoped;
  errors.push(
    ...params.errors.map((e) => `${at}/params/${e}`),
    ...issues(
      actions[b.action].params,
      resolveElementProps(b.params ?? {}, { stateModel }),
      params.unknown,
      `${at}/params`,
    ),
    ...actionErrors(at, b, params),
  );
  return errors;
}

function actionErrors(at: string, b: Binding, params: Found): string[] {
  const errors: string[] = [];
  if (actions[b.action].execution !== "state" && params.items.length)
    errors.push(`${at}/params: $item here gives the item's state path; pass a value with {"$template": "\${field}"}`);
  if (actions[b.action].execution === "state" && typeof b.params?.statePath === "string" && isActs(b.params.statePath))
    errors.push(`${at}/params/statePath: /acts is the host's; read it with $state`);
  if (b.action === "propose") errors.push(...bindingProposalErrors(b.params ?? {}, `${at}/params`));
  return errors;
}

function elementErrors(
  key: string,
  el: Element,
  spec: View,
  stateModel: Record<string, unknown>,
  repeated: Set<string>,
) {
  const errors: string[] = [];
  const def = definition(el.type);
  if (!def.children && (el.children?.length || el.repeat)) errors.push(`${key}: ${el.type} takes no children`);
  const props = found();
  scan(el.props, [], false, props);
  errors.push(
    ...props.errors.map((e) => `${key}/props/${e}`),
    ...issues(def.props, resolveElementProps(el.props, { stateModel }), props.unknown, `${key}/props`),
    ...(el.type === "Choice" ? choiceErrors(key, el, spec.data) : []),
  );
  for (const [event, b] of Object.entries(el.on ?? {}))
    errors.push(...bindingErrors(`${key}/on/${event}`, event, b, el.type, def, stateModel, props));
  if (props.scoped && !repeated.has(key))
    errors.push(`${key}: $item and $index work only below an element with repeat`);
  return errors;
}

// json-render fills in \${…} only inside {"$template": "..."}; in any other string of props or action params it is
// shown as written.
export function templateWarnings(spec: View): string[] {
  const warnings: string[] = [];
  const walk = (value: unknown, at: string) => {
    if (typeof value === "string" && /\$\{[^}]+\}/.test(value))
      warnings.push(
        `${at}: ${JSON.stringify(value)} is a plain string and is shown as written; {"$template": ${JSON.stringify(value)}} fills in \${…}`,
      );
    if (value && typeof value === "object" && !("$template" in value))
      Object.entries(value).forEach(([key, v]) => walk(v, `${at}/${key}`));
  };
  for (const [key, el] of Object.entries(spec.elements)) {
    walk(el.props, `${key}/props`);
    for (const [event, binding] of Object.entries(el.on ?? {}))
      [binding].flat().forEach((b) => walk(b.params ?? {}, `${key}/on/${event}/params`));
  }
  return warnings;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
