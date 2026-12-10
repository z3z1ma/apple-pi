import { claimOperation } from "./claim-operation.ts";
import type { Store } from "./store.ts";
import { taskStateOperation } from "./task-state-operations.ts";

export function coordinationOperations(store: Store, changed: () => void) {
  return [taskStateOperation(store, changed), claimOperation(store, changed)];
}
