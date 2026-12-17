import assert from "node:assert/strict";
import { test } from "node:test";
import { staticFile } from "../src/server-assets.ts";
import { paths, place } from "../src/ui/route.ts";

test("home opens Nucleus and Floor has its own reloadable address", () => {
  assert.deepEqual(place("/"), { view: "nucleus" });
  assert.equal(paths.floor, "/floor");
  assert.deepEqual(place(paths.floor), { view: "floor" });
  assert.deepEqual(staticFile(paths.floor), staticFile("/"));
});

test("Nucleus and agent deep links reload into the workspace and round-trip one address segment", () => {
  assert.equal(paths.nucleus(), "/nucleus");
  assert.deepEqual(place(paths.nucleus()), { view: "nucleus" });
  assert.deepEqual(staticFile(paths.nucleus()), staticFile("/"));
  for (const name of ["Ada", "1ef315ae-4d7f-41bb-a0c4-8a4d267bf7f4", "A/B #1?"]) {
    const path = paths.nucleus(name);
    assert.equal(path, `/nucleus/${encodeURIComponent(name)}`);
    assert.deepEqual(place(path), { view: "nucleus", name });
    assert.deepEqual(staticFile(path), staticFile("/"));
  }
  assert.equal(staticFile("/nucleus/A/B"), undefined);
  assert.deepEqual(place("/nucleus/A/B"), { view: "floor" });
});
