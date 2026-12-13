import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { buildRelay, relayAsset } from "../src/hub-binary.ts";

copyFileSync(buildRelay(), join(import.meta.dirname, "..", relayAsset));
