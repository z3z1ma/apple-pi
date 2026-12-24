import { Type, type Static } from "typebox";
import { claimRequestProperties, normalizeClaimRequest } from "./core/claim-request.ts";
import { defineOperation } from "./operations.ts";
import type { Store } from "./store.ts";

const parameters = Type.Object({
  ...claimRequestProperties,
  release: Type.Optional(Type.Boolean()),
  lease_ms: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647 })),
  transfer_to: Type.Optional(Type.String()),
});

function releaseOrTransfer(
  store: Store,
  args: Static<typeof parameters>,
  resources: string[],
  by: Parameters<Store["transferClaim"]>[2],
) {
  if (args.task !== undefined || args.mode !== undefined || args.lease_ms !== undefined)
    throw new Error("Omit task, mode and lease_ms when releasing or transferring.");
  if (args.transfer_to !== undefined) return transfer(store, args.transfer_to, resources, by, args.release);
  const result = store.releaseClaims(resources, by.actor);
  return {
    text: result.released
      ? `Released ${result.claims.map((c) => c.resource).join(", ")}.`
      : "No matching claims released.",
    ...result,
    claim: result.claims[0] ?? result.blockers[0] ?? null,
  };
}

function transfer(
  store: Store,
  targetName: string,
  resources: string[],
  by: Parameters<Store["transferClaim"]>[2],
  release?: boolean,
) {
  if (release || resources.length !== 1) throw new Error("Transfer exactly one resource, without release.");
  const target = targetName === "human" ? null : store.requireTrajectory(targetName).id;
  const result = store.transferClaim(resources[0]!, target, by);
  return {
    text: result.transferred ? `Transferred ${resources[0]} to ${targetName}.` : "Transfer refused.",
    ...result,
  };
}

export function claimOperation(store: Store, changed: () => void) {
  return defineOperation({
    name: "lock",
    description:
      "Atomic advisory claims on exact workspace names; exclusive by default. Reacquiring never renews. Survives restarts until release:true, lease expiry or retirement. transfer_to moves one holding unchanged to an agent or human. Wait via lock_available (compatible, not reserved) or lock_release (free). See active_claims.",
    parameters,
    run(caller, args) {
      const request = normalizeClaimRequest(args);
      const by = { actor: caller.trajectory?.id ?? null, ...caller.position() };
      if (args.release || args.transfer_to !== undefined) {
        const result = releaseOrTransfer(store, args, request.resources, by);
        changed();
        return result;
      }
      const result = store.acquireClaims(request, by, args.lease_ms);
      changed();
      return {
        text: result.acquired
          ? `Claimed ${request.resources.join(", ")}.`
          : `Blocked by ${result.blockers.map((c) => `${c.owner} (${c.resource})`).join(", ")}.`,
        ...result,
        claim: result.claims[0] ?? result.blockers[0] ?? null,
      };
    },
  });
}
