import type { DatabaseSync } from "node:sqlite";
import type { Trajectory } from "./store.ts";

// Reserve the key and request digest before dispatch (sender = local UUID),
// preventing a retry from silently changing destination. Only the destination
// records the result (sender = peer/UUID), atomically with the new trajectory.
export function spawnReceipts(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS network_spawns (
    scope TEXT NOT NULL, sender TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL,
    id TEXT REFERENCES trajectories(id), name TEXT,
    PRIMARY KEY(scope, sender, key)
  )`);
  const read = db.prepare("SELECT digest, id, name FROM network_spawns WHERE scope=? AND sender=? AND key=?");
  const insert = db.prepare("INSERT INTO network_spawns (scope,sender,key,digest,id,name) VALUES (?,?,?,?,?,?)");
  return (scope: string, sender: string, key: string, digest: string) => {
    const row = read.get(scope, sender, key);
    if (row && row.digest !== digest) throw new Error("Spawn id already used for a different request.");
    return {
      prior: row?.id ? { id: String(row.id), name: String(row.name) } : undefined,
      reserve() {
        if (!row) insert.run(scope, sender, key, digest, null, null);
      },
      record: ({ id, name }: Trajectory) => insert.run(scope, sender, key, digest, id, name),
    };
  };
}
