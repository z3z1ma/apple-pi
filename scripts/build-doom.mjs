// App frames run inline JavaScript only. Ship corresponding source alongside
// the compiled port even in copies installed outside this checkout.
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const dir = join(import.meta.dirname, "../apps/doom");
const read = (name, encoding) => readFile(join(dir, name), encoding);
const source = await Promise.all(
  ["doomgeneric.tar.gz", "build.sh", "browser.c"].map(
    async (name) => `<script type="text/plain" id="${name}.base64">${await read(name, "base64")}</script>`,
  ),
);
const licenses = `${await read("LICENSE", "utf8")}\n${await read("COPYING.txt", "utf8")}`;
const engine = gunzipSync(await read("engine.js.gz")).toString();
const html = (await read("index.html", "utf8"))
  .replace("/* engine */", () => engine)
  .replace("<!-- source -->", () => source.join("\n"))
  .replace("<!-- licenses -->", () => `<script type="text/plain" id="licenses">${licenses}</script>`);
const dest = join(dir, "Doom.html");
const tmp = `${dest}.${process.pid}.tmp`;
await writeFile(tmp, html);
await rename(tmp, dest);
