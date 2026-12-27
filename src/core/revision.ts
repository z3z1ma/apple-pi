import { Type } from "typebox";
import { scopePattern } from "./state-ref.ts";

export const stateScopeSchema = Type.String({ pattern: `^${scopePattern}$` });
// Even a 200-character key made entirely of percent-encoded UTF-8 must fit.
export const maxReferenceLength = 2048;
export const expectedPins = Type.Array(Type.String({ maxLength: maxReferenceLength }), { minItems: 1, maxItems: 128 });
