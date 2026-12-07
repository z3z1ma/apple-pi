// Prints the errors the host would show for a view file, exiting non-zero when it cannot be shown.
import { readFileSync } from "node:fs";
import { validateInstrument } from "./validate.ts";

const path = process.argv[2];
if (!path) {
  console.error("usage: node check.ts <view.json>");
  process.exit(2);
}
if (path.endsWith(".html")) {
  console.log(`${path}: an HTML page is shown as written`);
  process.exit(0);
}
const result = validateInstrument(readFileSync(path, "utf8"));
if (result.ok) console.log(`${path}: can be shown`);
else {
  console.error(result.errors.join("\n"));
  process.exit(1);
}
