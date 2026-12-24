import assert from "node:assert/strict";
import { test } from "node:test";
import { staticFile } from "../src/server-assets.ts";
import { paths, place } from "../src/ui/route.ts";

test("observation evidence keeps its permalink without a workspace register", () => {
  assert.equal(staticFile("/observations"), undefined);
  assert.deepEqual(place("/observations"), place(paths.home));
  assert.equal(paths.observation(17), "/observations/17");
  assert.equal(staticFile("/observations/17"), staticFile(paths.home));
  assert.deepEqual(place("/observations/17"), { view: "observation", id: 17 });
});
