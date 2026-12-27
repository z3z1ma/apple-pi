import { createHash, randomUUID } from "node:crypto";
import {
  constants,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

function page(name) {
  const source = (file) => readFileSync(new URL(`./${name}/${file}`, import.meta.url), "utf8");
  // A self-contained revision; the page never imports mutable files after opening.
  return Buffer.from(
    source("Page.html").replaceAll(/\/\*embed:([a-z0-9-]+\.mjs)\*\//g, (_, file) => {
      const code = source(file);
      if (/<\/script/i.test(code)) throw new Error(`Unsafe script terminator in ${file}.`);
      return code;
    }),
  );
}

function same(path, bytes) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    return st.isFile() && st.size === bytes.length && readFileSync(fd).equals(bytes);
  } finally {
    closeSync(fd);
  }
}

// Publish only complete files. Concurrent calls may converge, never replace a local edit.
function publish(folder, path, bytes) {
  const tmp = join(folder, `.open-${randomUUID()}`);
  writeFileSync(tmp, bytes, { flag: "wx" });
  try {
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (!same(path, bytes))
      throw new Error(`${path} differs. Keep your edits; choose a new page name with the page field.`);
    return false;
  } finally {
    unlinkSync(tmp);
  }
}

export async function openPage(pi, name, { task, page: label = name, action, ...other }) {
  if (
    !/^[a-z][a-z0-9-]{0,63}$/.test(name) ||
    action !== "open" ||
    Object.keys(other).length ||
    typeof label !== "string" ||
    !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(label)
  )
    throw new Error("Use open with task and optional page (a simple name, no suffix).");
  const bytes = page(name);
  const { rows } = await pi.introspect({
    query: "SELECT dir FROM tasks WHERE id=? AND status!='closed'",
    params: [task],
  });
  if (!rows.length) throw new Error(`No open task ${task}.`);
  const [[dir]] = rows;
  if (!lstatSync(dir).isDirectory()) throw new Error("Expected a task directory, not a link.");
  const folder = join(dir, "instruments");
  mkdirSync(folder, { recursive: true });
  if (!lstatSync(folder).isDirectory()) throw new Error("Expected an instruments directory, not a link.");
  const path = join(folder, `${label}.html`);
  const created = publish(folder, path, bytes);
  return {
    task,
    page: label,
    created,
    path,
    ref: `file:${path}@sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  };
}
