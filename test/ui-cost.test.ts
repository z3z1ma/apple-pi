import assert from "node:assert/strict";
import { test } from "node:test";
import { dollars } from "../src/ui/cost.ts";

test("live spend keeps four places only for positive amounts below one cent", () => {
  assert.deepEqual([0, 0.00015, 0.00999, 0.01, 1234.567, -0.004].map(dollars), [
    "$0.00",
    "$0.0002",
    "$0.0100",
    "$0.01",
    "$1,234.57",
    "$-0.00",
  ]);
});
