import type { DatabaseSync } from "node:sqlite";
import { claimsSchema, claimsStore } from "./claims.ts";
import { taskStateSchema, taskStateStore } from "./task-state.ts";

export const taskCoordinationSchema = `${taskStateSchema}${claimsSchema}`;
export function taskCoordinationStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  return { ...taskStateStore(db, transaction), ...claimsStore(db, transaction) };
}
