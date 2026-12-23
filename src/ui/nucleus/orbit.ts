import type { Contact as Route, OrbitContext as Context } from "../../core/orbit.ts";
export { orbit, type Tie } from "../../core/orbit.ts";
export type Contact = Route & { delivery?: { entry: string; at: number } };
export type OrbitContext = Omit<Context, "contacts"> & { contacts?: Contact[] };
