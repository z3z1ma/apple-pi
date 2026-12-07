import { z } from "zod";
import { resolveElementProps, validateSpec, VisibilityConditionStrictSchema, type Spec } from "@json-render/core";
import { actions, componentNames, definition, type ActionName } from "./catalog.ts";
import { formats } from "./parse.ts";

// json-render's own catalog.validate strips `state` and `on` and skips prop types, so the host checks the input
// strictly and renders the checked input itself. A value that is only known while the view runs (data, a repeat
// item, an action's live state) is checked when it renders, not here.

const pointer = z.string().startsWith("/");
const read = z.strictObject({ $state: pointer });
const value = z.union([z.string(), z.number(), z.null(), read]);
const path = z.union([z.string().min(1), read]);
const as = z.enum(formats).optional();
const kinds = {
  sql: z.strictObject({ sql: z.string().min(1), params: z.array(value).optional() }),
  file: z.strictObject({ file: path, as }),
  files: z.strictObject({ files: path, as }),
  run: z.strictObject({ run: z.string().min(1), args: z.array(value).optional(), every: z.number().positive().optional(), as }),
};
export type Source = { [kind in keyof typeof kinds]: z.infer<(typeof kinds)[kind]> }[keyof typeof kinds];
// A source is told apart by its one key sql, file, files or run, so an error names what is wrong with that kind.
const source = z.custom<Source>().superRefine((value, context) => {
  const kind = value && typeof value === "object" ? (Object.keys(kinds) as (keyof typeof kinds)[]).filter((k) => k in value) : [];
  if (kind.length !== 1) return void context.addIssue({ code: "custom", message: 'a source has one of "sql", "file", "files" or "run"' });
  for (const issue of kinds[kind[0]].safeParse(value).error?.issues ?? []) context.addIssue({ code: "custom", message: issue.message, path: issue.path });
});

const binding = z.strictObject({ action: z.enum(Object.keys(actions) as [ActionName, ...ActionName[]]), params: z.record(z.string(), z.unknown()).optional() });

const envelope = z.strictObject({
  root: z.string().min(1),
  to: z.array(z.string().min(1)).optional(),
  state: z
    .record(z.string(), z.unknown())
    .refine((state) => !("data" in state), "state.data is where data sources load; name state something else")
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

// Every expression in a value: the unsupported ones as errors, and where the value is unknown until the view runs.
function scan(value: unknown, at: Path, live: boolean, found: Found) {
  if (Array.isArray(value)) return value.forEach((v, i) => scan(v, [...at, i], live, found));
  if (!value || typeof value !== "object") return;
  const dollar = Object.keys(value).filter((k) => k.startsWith("$"));
  if (dollar.length === 0) return Object.entries(value).forEach(([k, v]) => scan(v, [...at, k], live, found));
  const rule = dollar.length === 1 ? expressions[dollar[0]] : undefined;
  if (!rule?.safeParse(value).success) return void found.errors.push(`${at.join("/")}: unsupported expression ${JSON.stringify(value)}`);
  const expression = value as Record<string, unknown>;
  if ("$item" in expression) found.items.push(at);
  if ("$item" in expression || "$index" in expression) found.scoped = true;
  const state = expression.$state ?? expression.$bindState;
  if ("$item" in expression || "$index" in expression || "$template" in expression || (typeof state === "string" && (live || isData(state)))) found.unknown.push(at);
}

const expressive = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(expressive) : !!value && typeof value === "object" && Object.entries(value).some(([k, v]) => k.startsWith("$") || expressive(v));

// A schema's issues, except those at or under a value that is only known while the view runs.
function issues(schema: z.ZodType, value: unknown, unknown: Path[], at: string) {
  const result = schema.safeParse(value);
  if (result.success) return [];
  const known = result.error.issues.filter((i) => !unknown.some((u) => u.every((key, n) => i.path[n] === key)));
  return known.map((i) => `${at}/${i.path.join("/")}: ${i.message}`);
}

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
    if (step.next < step.children.length) visit(step.children[step.next++]);
    else onPath.delete(path.pop()!.key);
  }
  return errors;
}

export type Option = { id: string; label: string };
export type View = Spec & { data?: Record<string, Source>; to?: string[] };

export function choiceOptions(spec: Spec): Option[] {
  return Object.values(spec.elements).flatMap((el) => (el.type === "Choice" ? (el.props as { options: Option[] }).options : []));
}

export type Validated = { ok: true; spec: View } | { ok: false; errors: string[] };

// Agent-authored input of any shape or depth becomes a result, never a throw.
export function validateInstrument(text: string): Validated {
  try {
    return check(text);
  } catch (error) {
    return { ok: false, errors: [`could not be checked: ${(error as Error).message}`] };
  }
}

function check(text: string): Validated {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`not JSON: ${(e as Error).message}`] };
  }
  const shape = envelope.safeParse(input);
  if (!shape.success) return { ok: false, errors: shape.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`) };
  const spec = input as View;
  const stateModel = spec.state ?? {};
  const sources = Object.fromEntries(Object.keys(spec.data ?? {}).map((name) => [name, []]));
  const errors = [...validateSpec(spec.state ? { ...spec, state: { ...spec.state, data: sources } } : spec).issues.filter((i) => i.severity === "error").map((i) => i.message), ...cycleErrors(spec)];
  const repeated = new Set<string>();
  const below = Object.values(spec.elements).flatMap((el) => (el.repeat ? (el.children ?? []) : []));
  for (let key = below.pop(); key !== undefined; key = below.pop()) if (!repeated.has(key)) repeated.add(key), below.push(...(spec.elements[key]?.children ?? []));
  for (const [key, el] of Object.entries(shape.data.elements)) {
    const def = definition(el.type);
    if (!def.children && (el.children?.length || el.repeat)) errors.push(`${key}: ${el.type} takes no children`);
    const props = found();
    scan(el.props, [], false, props);
    errors.push(...props.errors.map((e) => `${key}/props/${e}`), ...issues(def.props, resolveElementProps(el.props, { stateModel }), props.unknown, `${key}/props`));
    if (el.type === "Choice" && expressive(el.props.options)) errors.push(`${key}/props/options: written literally; the host records their labels`);
    const items = el.type === "Choice" && expressive(el.props.items) ? (el.props.items as { $state?: unknown }).$state : null;
    if (items !== null && !(typeof items === "string" && /^\/data\/[^/]+/.test(items) && spec.data?.[items.split("/")[2]]))
      errors.push(`${key}/props/items: written in the view or {"$state": "/data/<source>"} of a declared source; the host reads them itself`);
    else if (items !== null && "run" in spec.data![items.split("/")[2]]) errors.push(`${key}/props/items: read from a run source, which the host does not run to check a choice; use a sql, file or files source`);
    for (const [event, b] of Object.entries(el.on ?? {})) {
      const at = `${key}/on/${event}`;
      if (!def.events?.includes(event)) errors.push(`${at}: ${el.type} has no event "${event}"`);
      if (b.action === "choose" && el.type !== "Choice") errors.push(`${at}: choose is bound only to a Choice's select`);
      const params = found();
      scan(b.params ?? {}, [], true, params);
      props.scoped ||= params.scoped;
      errors.push(...params.errors.map((e) => `${at}/params/${e}`), ...issues(actions[b.action].params, resolveElementProps(b.params ?? {}, { stateModel }), params.unknown, `${at}/params`));
      if (!b.action.endsWith("State") && params.items.length) errors.push(`${at}/params: $item here gives the item's state path; pass a value with {"$template": "\${field}"}`);
    }
    if (props.scoped && !repeated.has(key)) errors.push(`${key}: $item and $index work only below an element with repeat`);
  }
  if (!errors.length) {
    const ids = choiceOptions(spec).map((o) => o.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`option "${id}" appears more than once`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, spec: deepFreeze(spec) };
}

// json-render fills in \${…} only inside {"$template": "..."}; in any other string of props or action params it is
// shown as written.
export function templateWarnings(spec: View): string[] {
  const warnings: string[] = [];
  const walk = (value: unknown, at: string) => {
    if (typeof value === "string" && /\$\{[^}]+\}/.test(value))
      warnings.push(`${at}: ${JSON.stringify(value)} is a plain string and is shown as written; {"$template": ${JSON.stringify(value)}} fills in \${…}`);
    if (value && typeof value === "object" && !("$template" in value)) Object.entries(value).forEach(([key, v]) => walk(v, `${at}/${key}`));
  };
  for (const [key, el] of Object.entries(spec.elements)) {
    walk(el.props, `${key}/props`);
    for (const [event, binding] of Object.entries(el.on ?? {})) [binding].flat().forEach((b) => walk(b.params ?? {}, `${key}/on/${event}/params`));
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
