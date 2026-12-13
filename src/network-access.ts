import type { DatabaseSync } from "node:sqlite";
import type { Audience, Peer, Visibility } from "./core/network.ts";

export const accessSchema = `CREATE TABLE IF NOT EXISTS network_access (
  scope TEXT NOT NULL, agent TEXT NOT NULL REFERENCES trajectories(id),
  audience TEXT NOT NULL, visibility TEXT NOT NULL CHECK (visibility IN ('private','contact','read','write')),
  PRIMARY KEY(scope,agent,audience)
);`;

// The empty audience is the network default. Match the complete authenticated
// identity, not a reusable peer ID, hostname, session or user-supplied alias.
function key(audience?: Audience) {
  if (!audience) return "";
  if ("owner" in audience) return JSON.stringify({ owner: audience.owner });
  const { id, owner, host, user } = audience.peer;
  return JSON.stringify({ peer: { id, owner, host, user } });
}
export function audiences(peer?: Peer) {
  return peer ? [key({ peer }), key({ owner: peer.owner })] : ["", ""];
}

// Most-specific match wins, including explicit private exceptions. All reads
// (also inherited history and exact evidence) use the same precedence.
export function effectiveRule(agent: string) {
  return `SELECT rowid FROM network_access WHERE scope=?1 AND agent=${agent}
    AND audience IN (?3,?4,'') ORDER BY (audience=?3) DESC,(audience=?4) DESC LIMIT 1`;
}

export function accessStore(db: DatabaseSync) {
  const lookup = db.prepare(`SELECT visibility FROM network_access WHERE rowid=(${effectiveRule("?2")})`);
  return {
    share(scope: string, agent: string, visibility: Visibility | "default", audience?: Audience) {
      if (visibility === "default" || (!audience && visibility === "private"))
        db.prepare("DELETE FROM network_access WHERE scope=? AND agent=? AND audience=?").run(
          scope,
          agent,
          key(audience),
        );
      else
        db.prepare("INSERT OR REPLACE INTO network_access VALUES(?,?,?,?)").run(
          scope,
          agent,
          key(audience),
          visibility,
        );
    },
    access(scope: string, agent: string, peer?: Peer): Visibility {
      return (lookup.get(scope, agent, ...audiences(peer))?.visibility as Visibility | undefined) ?? "private";
    },
    exceptions(scope: string) {
      return db
        .prepare(`SELECT agent,audience,visibility FROM network_access JOIN trajectories t ON t.id=agent
        WHERE scope=? AND audience!='' AND t.retired_at IS NULL ORDER BY agent,audience`)
        .all(scope)
        .map((row) => ({
          agent: String(row.agent),
          audience: JSON.parse(String(row.audience)) as Audience,
          visibility: row.visibility as Visibility,
        }));
    },
  };
}
