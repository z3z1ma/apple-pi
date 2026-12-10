import { Type, type Static } from "typebox";

export const claimRequestProperties = {
  resource: Type.Optional(Type.String()),
  resources: Type.Optional(Type.Array(Type.String(), { minItems: 1, maxItems: 100 })),
  task: Type.Optional(Type.Integer()),
  mode: Type.Optional(Type.Union([Type.Literal("exclusive"), Type.Literal("shared")])),
};
export const claimRequestSchema = Type.Object(claimRequestProperties, { additionalProperties: false });
export function normalizeClaimRequest({ resource, resources, task, mode }: Static<typeof claimRequestSchema>) {
  if ((resource === undefined) === (resources === undefined))
    throw new Error("Provide exactly one of resource or resources.");
  const names = resources ?? [resource!];
  checkResources(names);
  return { resources: names, task: task ?? null, mode: mode ?? "exclusive" } as const;
}

export type ClaimMode = "exclusive" | "shared";
export interface ClaimRequest {
  resources: string[];
  task: number | null;
  mode: ClaimMode;
}
export function checkResources(resources: string[]) {
  if (!resources.length || resources.length > 100 || resources.some((r) => !r.trim() || r.length > 2048))
    throw new Error("Provide 1–100 resources, each with 1–2048 characters.");
  if (new Set(resources).size !== resources.length) throw new Error("Duplicate resources.");
}
