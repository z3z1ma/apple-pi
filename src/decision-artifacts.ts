import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  elicitationSpecSchema,
  presentationSchema,
  validateElicitationSpec,
  type ElicitationSpec,
} from "./core/elicitation.ts";

// Only presentation entries can load files. A manifest cannot change ownership, targeting or task identity.
const fromFile = Type.Object(
  { title: presentationSchema.properties.title, path: Type.String({ minLength: 1, maxLength: 4096 }) },
  { additionalProperties: false },
);
const manifestSchema = Type.Object(
  {
    ...elicitationSpecSchema.properties,
    presentations: Type.Optional(Type.Array(Type.Union([presentationSchema, fromFile]), { maxItems: 16 })),
  },
  { additionalProperties: false },
);

function snapshot(file: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.size > 512 * 1024) throw new Error(`Expected a regular file up to 512 KiB: ${file}`);
    const buffer = Buffer.alloc(before.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const n = readSync(fd, buffer, { offset: size });
      if (!n) break;
      size += n;
    }
    const after = fstatSync(fd);
    if (size !== before.size || after.ctimeMs !== before.ctimeMs || after.mtimeMs !== before.mtimeMs)
      throw new Error(`File changed while reading: ${file}`);
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
  } finally {
    closeSync(fd);
  }
}

export function loadDecisionSpec(cwd: string, path: string): ElicitationSpec {
  const file = resolve(cwd, path);
  const input: unknown = JSON.parse(snapshot(file));
  if (!Value.Check(manifestSchema, input)) {
    // TypeBox reports several errors for each unmatched union arm. Point to the
    // entry, not a guessed field kind or the contents of the rejected document.
    const first = Value.Errors(manifestSchema, input)[0];
    const at = first?.instancePath.split("/").slice(0, 3).join("/").slice(0, 120);
    throw new Error(
      `Invalid decision manifest${at ? ` at ${at}` : ""}. Expected a decision spec with {title, html} or {title, path} presentations.`,
    );
  }
  const { presentations, ...spec } = input;
  const result = presentations
    ? {
        ...spec,
        presentations: presentations.map((item) =>
          "path" in item ? { title: item.title, html: snapshot(resolve(dirname(file), item.path)) } : item,
        ),
      }
    : spec;
  validateElicitationSpec(result);
  return result;
}

export function loadDecisionVisual(cwd: string, path: string) {
  const html = snapshot(resolve(cwd, path));
  const title = /<title\s*>([^<]*)<\/title\s*>/i.exec(html)?.[1]?.trim() || basename(path);
  const visual = { title, html };
  if (!Value.Check(presentationSchema, visual) || !html.trim() || !title.trim())
    throw new Error("Expected nonblank HTML (up to 64000 characters) and title (up to 500 characters).");
  return visual;
}
