import { text } from "node:stream/consumers";
import { openPage } from "./page.mjs";

// Lazy imports let you copy just the example you want.
const apps = {
  inquiry: () => import("./inquiry/app.mjs"),
  observatory: () => import("./observatory/app.mjs"),
  studio: () => import("./studio/app.mjs"),
  undertaking: () => import("./undertaking/app.mjs"),
};
const [name, arg, ...extra] = process.argv.slice(2);
if (!Object.hasOwn(apps, name) || extra.length || (!arg && process.stdin.isTTY))
  throw new Error(`Use: apple-pi run use.mjs NAME '{"task":42}'. Choose ${Object.keys(apps).join(", ")}.`);
const input = JSON.parse(arg ?? (await text(process.stdin)));
if (!Number.isSafeInteger(input?.task) || input.task < 1) throw new Error("Supply a positive task number.");
const output = input.action === "open" ? await openPage(pi, name, input) : await (await apps[name]()).main(pi, input);
console.log(JSON.stringify(output));
