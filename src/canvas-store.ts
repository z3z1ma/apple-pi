import type { DatabaseSync } from "node:sqlite";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { z } from "zod";
import { canvasId, parseDiagram, type CanvasSave, type CanvasSnapshot, type CanvasSummary } from "./core/canvas.ts";

// Chat references pin an exact, immutable revision, even after archive or restore.
// The head index keeps catalog polling independent of history and drawing size.
export const canvasSchema = `
CREATE TABLE IF NOT EXISTS canvas_revisions (
  id TEXT NOT NULL, revision INTEGER NOT NULL, title TEXT NOT NULL, updated_at TEXT NOT NULL,
  actor TEXT NOT NULL, author TEXT NOT NULL, archived INTEGER NOT NULL, drawing BLOB NOT NULL,
  PRIMARY KEY(id, revision)
);
CREATE INDEX IF NOT EXISTS canvas_archive_boundary ON canvas_revisions(id,revision) WHERE archived=1;
CREATE TABLE IF NOT EXISTS canvas_heads (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
  FOREIGN KEY (id, revision) REFERENCES canvas_revisions(id, revision)
);
CREATE TABLE IF NOT EXISTS canvas_checkouts (
  checkout TEXT PRIMARY KEY, agent TEXT NOT NULL REFERENCES trajectories(id),
  id TEXT NOT NULL, revision INTEGER NOT NULL,
  FOREIGN KEY (id, revision) REFERENCES canvas_revisions(id, revision)
);
`;

const revisionSchema = z.number().int().positive();
const request = z.union([
  z.strictObject({ id: canvasId, expected: revisionSchema.nullable(), document: z.unknown() }),
  z.strictObject({ id: canvasId, expected: revisionSchema, archived: z.boolean() }),
]);
export const maxCanvasBody = 16 * 1024 * 1024;

type Author = { actor: string; author: string };
type Row = Omit<CanvasSummary, "archived"> & { archived: number };
const columns = "id, revision, title, updated_at AS updatedAt, author, archived";
const summary = (row: Row): CanvasSummary => ({ ...row, archived: Boolean(row.archived) });

export function canvasStore(db: DatabaseSync, transaction: <T>(work: () => T) => T) {
  function list(archived = false) {
    const rows = db
      .prepare(`SELECT ${columns} FROM canvas_heads CROSS JOIN canvas_revisions USING(id, revision)
       WHERE archived=? ORDER BY updated_at DESC, id`)
      .all(Number(archived)) as Row[];
    return rows.map(summary);
  }
  function get(id: string, revision?: number): CanvasSnapshot | null {
    const query = `SELECT ${columns}, drawing FROM canvas_revisions WHERE id=? AND revision=`;
    const row = (
      revision === undefined
        ? db.prepare(query + "(SELECT revision FROM canvas_heads WHERE id=?)").get(id, id)
        : db.prepare(query + "?").get(id, revision)
    ) as (Row & { drawing: Uint8Array }) | undefined;
    if (!row) return null;
    const { drawing, ...fields } = row;
    return { ...summary(fields), document: JSON.parse(inflateRawSync(drawing).toString("utf8")) };
  }
  function save(input: unknown, { actor, author }: Author): CanvasSave {
    const result = request.safeParse(input);
    if (!result.success)
      throw new Error("Specify a canvas id, expected revision (null to create), and document or archive state.");
    const change = result.data;
    const { id, expected } = change;
    const archive = "archived" in change;
    let parsed;
    if (!archive) {
      try {
        parsed = parseDiagram(change.document);
      } catch (error) {
        return { applied: false, error: (error as Error).message, current: get(id) };
      }
    }
    const current = archive ? get(id, change.expected) : null;
    const document = parsed ?? current?.document;
    if (!document) return { applied: false, error: "Canvas or revision not found.", current: get(id) };
    const archived = archive && change.archived;
    // Keep compression outside the write lock. A typical gesture changes very few
    // items; level 1 avoids retaining a full uncompressed board on every save.
    const drawing = deflateRawSync(JSON.stringify(document), { level: 1 });
    return transaction(() => {
      const head = db
        .prepare(
          `SELECT revision, archived FROM canvas_heads CROSS JOIN canvas_revisions USING(id, revision) WHERE id=?`,
        )
        .get(id);
      if ((head?.revision ?? null) !== expected)
        return {
          applied: false,
          error: "Canvas changed. Reopen the latest revision and merge your edits.",
          current: get(id),
        };
      if (head?.archived && !archive)
        return { applied: false, error: "Restore this canvas before editing.", current: get(id) };
      const revision = (expected ?? 0) + 1;
      const updatedAt = new Date().toISOString();
      db.prepare(
        `INSERT INTO canvas_revisions (id,revision,title,updated_at,actor,author,archived,drawing) VALUES (?,?,?,?,?,?,?,?)`,
      ).run(id, revision, document.title, updatedAt, actor, author, Number(archived), drawing);
      db.prepare(
        `INSERT INTO canvas_heads(id,revision) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision`,
      ).run(id, revision);
      return {
        applied: true,
        snapshot: { id, revision, title: document.title, updatedAt, author, archived, document },
      };
    });
  }
  return {
    list,
    // An archive ends all invitations, even if restored between two polls.
    sharedHead(id: string, since: number) {
      const row = db
        .prepare(`SELECT revision,title FROM canvas_heads JOIN canvas_revisions USING(id,revision)
      WHERE id=? AND archived=0 AND NOT EXISTS(SELECT 1 FROM canvas_revisions WHERE id=? AND archived=1 AND revision>=?)`)
        .get(id, id, since) as { revision: number; title: string } | undefined;
      return row;
    },
    get,
    save,
    checkout(agent: string, checkout: string, { id, revision }: CanvasSnapshot) {
      db.prepare("INSERT INTO canvas_checkouts (checkout,agent,id,revision) VALUES (?,?,?,?)").run(
        checkout,
        agent,
        id,
        revision,
      );
    },
    base(agent: string, checkout: string) {
      return db
        .prepare("SELECT id, revision FROM canvas_checkouts WHERE agent=? AND checkout=?")
        .get(agent, checkout) as { id: string; revision: number } | undefined;
    },
  };
}
