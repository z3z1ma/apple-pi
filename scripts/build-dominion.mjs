// Self-contained HTML: app frames have no asset server and require no network.
import { build } from "esbuild";
import { readFile, writeFile, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const dir = fileURLToPath(new URL("../apps/dominion/", import.meta.url));
const license = await readFile(join(dirname(fileURLToPath(import.meta.resolve("three"))), "../LICENSE"), "utf8");
const { outputFiles } = await build({
  absWorkingDir: dir,
  entryPoints: ["main.js"],
  outfile: "game.js",
  minify: true,
  bundle: true,
  write: false,
  legalComments: "inline",
  charset: "utf8",
});
const asset = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
const template = await readFile(join(dir, "index.html"), "utf8");
const result = template
  .replace("/* styles */", () => asset(".css"))
  .replace("/* game */", () => `/* ${license} */\n${asset(".js")}`);
const dest = join(dir, "Dominion.html");
const tmp = `${dest}.${process.pid}.tmp`;
await writeFile(tmp, result);
await rename(tmp, dest);
