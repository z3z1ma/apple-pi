import { appliesTo, directionRoots } from "./direction-scope.ts";
import type { DatabaseSync } from "node:sqlite";
import type { DirectionProject } from "./core/tool-results.d.ts";
import type { Portable } from "./direction-markdown.ts";

export type Binding = DirectionProject & {
  root: string;
  slug: string;
  local: string;
  base: Portable | null;
  ref: string;
};
// Slugs are local to a checkout on disk. Two clones can therefore coexist in
// one host even though their local revision addresses must never alias.
export function directionBindings(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS direction_projects(
 root TEXT NOT NULL, slug TEXT NOT NULL, local TEXT NOT NULL UNIQUE, data TEXT NOT NULL,
 PRIMARY KEY(root,slug));
 CREATE TABLE IF NOT EXISTS direction_exports(
 root TEXT NOT NULL, slug TEXT NOT NULL, digest TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS direction_pins ON direction_exports(root,slug,digest)`);
  const cursor = db.prepare("SELECT max(revision) rev FROM direction_editions");
  const save = db.prepare(
    `INSERT INTO direction_projects VALUES(?,?,?,?) ON CONFLICT(root,slug) DO UPDATE SET data=excluded.data WHERE local=excluded.local`,
  );
  const bound = db.prepare("SELECT DISTINCT root FROM direction_projects");
  const all = db.prepare(`SELECT data FROM direction_projects WHERE root=?`);
  const find = db.prepare(`SELECT data FROM direction_projects WHERE local=?`);
  const remember = db.prepare(`INSERT OR IGNORE INTO direction_exports VALUES(?,?,?,?,?)`);
  const byDigest = db.prepare(
    `SELECT ref FROM direction_exports WHERE root=? AND slug=? AND digest=? ORDER BY rowid DESC LIMIT 1`,
  );
  const byRef = db.prepare(`SELECT slug,digest,data FROM direction_exports WHERE root=? AND ref=?`);
  const decode = (r: { data: unknown }) => JSON.parse(String(r.data)) as Binding;
  return {
    cursor: () => Number(cursor.get()!.rev),
    roots(cwd: string, trajectory?: string, scope?: string) {
      const dirs = directionRoots(db, cwd, trajectory);
      if (scope) dirs.push(...directionRoots(db, scope));
      // Discovery alone loses the checkout when its last marker disappears.
      // Revisit previously bound roots wherever their editions still apply.
      const known = bound
        .all()
        .map((row) => String(row.root))
        .filter((root) => appliesTo(root, dirs));
      return { dirs, known };
    },
    get(local: string) {
      const row = find.get(local);
      return row ? decode({ data: row.data }) : undefined;
    },
    list(root: string) {
      return all.all(root).map((row) => decode({ data: row.data }));
    },
    save(b: Binding) {
      if (!save.run(b.root, b.slug, b.local, JSON.stringify(b)).changes) throw Error("Checkout identity changed.");
    },
    remember(root: string, item: Portable, digest: string, ref: string) {
      remember.run(root, item.slug, digest, ref, JSON.stringify(item));
    },
    resolve(root: string, slug: string, digest: string) {
      return byDigest.get(root, slug, digest)?.ref as string | undefined;
    },
    exported(root: string, ref: string) {
      const row = byRef.get(root, ref);
      if (row)
        return { slug: String(row.slug), digest: String(row.digest), item: JSON.parse(String(row.data)) as Portable };
      return;
    },
  };
}
