// Prints the errors the host would show for a view file, or with --inline for a view block in a message, exiting
// non-zero when it cannot be shown. Run by an agent, it asks its host which view each written-out open names.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runtimeCommand, isNative } from "../layout.ts";
import { templateWarnings, validateInstrument, viewsOpened } from "./validate.ts";

const args = process.argv.slice(2);
if (isNative && args[0] === "check-view") args.shift();
const inline = args.includes("--inline");
const [path] = args.filter((arg) => arg !== "--inline");
if (!path) {
  console.error(`usage: ${runtimeCommand("instruments/check")} [--inline] <view.json>`);
  process.exit(2);
}
if (path.endsWith(".html")) {
  console.log(`${path}: an HTML page is shown as written`);
  process.exit(0);
}
const result = validateInstrument(readFileSync(path, "utf8"), inline);
const { APPLE_PI_URL: host, APPLE_PI_TOKEN: token } = process.env;
const errors = result.ok ? [] : result.errors;
if (result.ok && host)
  for (const { at, ref } of viewsOpened(result.spec)) {
    const query = new URLSearchParams({ ref, ...(inline ? {} : { from: resolve(path) }) });
    const response = await fetch(`${host}/api/view?${query}`, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) errors.push(`${at}: ${((await response.json()) as { error: string }).error}`);
  }
if (result.ok && !errors.length) {
  console.log(`${path}: can be shown`);
  for (const warning of templateWarnings(result.spec)) console.error(`warning: ${warning}`);
} else {
  console.error(errors.join("\n"));
  process.exit(1);
}
