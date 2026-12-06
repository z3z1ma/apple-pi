import { z } from "zod";
import { resolveElementProps, validateSpec, type Spec } from "@json-render/core";
import { catalog } from "./catalog.ts";

// json-render's own catalog.validate strips `state` and `on` and skips prop types, so the host checks
// the input strictly against the catalog and renders the checked input itself.

type ComponentDef = { props: z.ZodType; events?: string[] };
const components = catalog.data.components as Record<string, ComponentDef>;
const actionNames = Object.keys(catalog.data.actions) as [string, ...string[]];

const binding = z.strictObject({ action: z.enum(actionNames), params: z.record(z.string(), z.unknown()).optional() });

const envelope = z.strictObject({
  root: z.string().min(1),
  state: z.record(z.string(), z.unknown()).optional(),
  elements: z.record(
    z.string(),
    z.strictObject({
      type: z.enum(catalog.componentNames as [string, ...string[]]),
      props: z.record(z.string(), z.unknown()),
      children: z.array(z.string()),
      on: z.record(z.string(), binding).optional(),
    }),
  ),
});

const pointer = z.string().startsWith("/");
const allowedExpressions: Record<string, z.ZodType> = {
  $state: z.strictObject({ $state: pointer }),
  $bindState: z.strictObject({ $bindState: pointer }),
};

function expressionErrors(value: unknown, at: string): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => expressionErrors(v, `${at}/${i}`));
  if (!value || typeof value !== "object") return [];
  const dollar = Object.keys(value).filter((k) => k.startsWith("$"));
  if (dollar.length === 0) return Object.entries(value).flatMap(([k, v]) => expressionErrors(v, `${at}/${k}`));
  const rule = dollar.length === 1 ? allowedExpressions[dollar[0]] : undefined;
  return rule?.safeParse(value).success ? [] : [`${at}: unsupported expression ${JSON.stringify(value)}`];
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

export function choiceOptions(spec: Spec): Option[] {
  return Object.values(spec.elements).flatMap((el) => (el.type === "Choice" ? (el.props as { options: Option[] }).options : []));
}

export type Validated = { ok: true; spec: Spec } | { ok: false; errors: string[] };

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
  const spec = input as Spec;
  const state = spec.state ?? {};
  const errors = [...validateSpec(spec).issues.filter((i) => i.severity === "error").map((i) => i.message), ...cycleErrors(spec)];
  for (const [key, el] of Object.entries(shape.data.elements)) {
    const def = components[el.type];
    errors.push(...expressionErrors(el.props, `${key}/props`));
    const props = def.props.safeParse(resolveElementProps(el.props, { stateModel: state }));
    if (!props.success) errors.push(...props.error.issues.map((i) => `${key}/props/${i.path.join("/")}: ${i.message}`));
    for (const [event, b] of Object.entries(el.on ?? {})) {
      if (!def.events?.includes(event)) errors.push(`${key}/on/${event}: ${el.type} has no event "${event}"`);
      errors.push(...expressionErrors(b.params, `${key}/on/${event}/params`));
    }
  }
  if (!errors.length) {
    const ids = choiceOptions(spec).map((o) => o.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`option "${id}" appears more than once`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, spec: deepFreeze(spec) };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
