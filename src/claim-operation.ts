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
    name: "claim",
    description:
      "Atomically acquire advisory claims on exact workspace-global resource names (resource or resources). Exclusive by default; shared permits other shared owners. On contention none are acquired; blockers lists conflicting holdings. Repeated same-owner/task/mode acquisition is idempotent and does not renew or convert holdings. Optional lease_ms expires at a durable deadline. release:true releases your matching claims (human clears all); transfer_to moves one holding to an active trajectory or human, retaining mode, task and deadline. Claims survive idle runs and restarts, and retirement releases them. Use select claim_available to wait for compatible acquisition (not a reservation); claim_release waits for a completely free resource. Query active_claims and claims history.",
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
