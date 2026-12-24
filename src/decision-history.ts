import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type {
  DecisionHistoryFilter,
  DecisionHistoryPage,
  DecisionHistoryRow,
  DecisionUpdate,
} from "./browser-contract.ts";

function installElicitationMetadata(db: DatabaseSync) {
  const columns = db.prepare("PRAGMA table_info(elicitations)").all();
  for (const column of ["target_person", "resolved_by"]) {
    if (!columns.some((r) => r.name === column))
      db.exec(`ALTER TABLE elicitations ADD COLUMN ${column} TEXT CHECK(${column} IS NULL OR json_valid(${column}))`);
  }
  if (!columns.some((r) => r.name === "dismissed"))
    db.exec(
      "ALTER TABLE elicitations ADD COLUMN dismissed INTEGER CHECK(dismissed IS NULL OR (dismissed=1 AND status='cancelled'))",
    );
  if (!columns.some((r) => r.name === "feedback"))
    db.exec("ALTER TABLE elicitations ADD COLUMN feedback TEXT CHECK(feedback IS NULL OR json_valid(feedback))");
}

// Additive metadata (including the durable decision_updates association) and a rebuildable history projection.
// The epochs advance transactionally, including when a task closes or a requester retires.
export function installDecisionHistory(db: DatabaseSync) {
  // Optional metadata, not a new durable schema version: older records and older hosts remain readable.
  for (const table of ["elicitations", "consultations"]) {
    if (
      !db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .some((r) => r.name === "source_seq")
    )
      db.exec(`ALTER TABLE ${table} ADD COLUMN source_seq INTEGER`);
    db.exec(`CREATE INDEX IF NOT EXISTS decision_${table}_source ON ${table}(requester_id,source_seq)`);
  }
  installElicitationMetadata(db);
  if (
    !db
      .prepare("PRAGMA table_info(consultation_attempts)")
      .all()
      .some((r) => r.name === "followup_id")
  )
    db.exec("ALTER TABLE consultation_attempts ADD COLUMN followup_id INTEGER");
  db.exec(`
    CREATE INDEX IF NOT EXISTS decision_script_calls_window ON script_calls(trajectory_id,seq) WHERE name IN ('elicit','consult');
    CREATE INDEX IF NOT EXISTS decision_consultation_link ON consultations(json_extract(record,'$.elicitationId'));
    CREATE INDEX IF NOT EXISTS decision_elicitation_requester ON elicitations(requester_id,task_id);
    CREATE INDEX IF NOT EXISTS decision_elicitation_task ON elicitations(task_id);
    CREATE INDEX IF NOT EXISTS decision_consultation_requester ON consultations(requester_id);
    CREATE INDEX IF NOT EXISTS decision_consultation_task ON consultations(json_extract(record,'$.task'));
    CREATE INDEX IF NOT EXISTS active_consultations ON consultations(id)
      WHERE json_extract(record,'$.phase') NOT IN ('complete','cancelled');
    CREATE TABLE IF NOT EXISTS decision_history_epoch (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, counts_revision INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO decision_history_epoch VALUES(1,0,0);
    CREATE TABLE IF NOT EXISTS decision_updates (
      observation_id INTEGER PRIMARY KEY REFERENCES observations(id),
      decision TEXT NOT NULL, kind TEXT NOT NULL, successor TEXT
    );
    CREATE INDEX IF NOT EXISTS decision_updates_subject ON decision_updates(decision);
    CREATE TRIGGER IF NOT EXISTS decision_update_insert AFTER INSERT ON decision_updates BEGIN
      UPDATE decision_history_epoch SET revision=revision+1;
    END;
  `);
  db.exec(`CREATE TRIGGER IF NOT EXISTS decision_consultation_link_UPDATE AFTER UPDATE ON consultations
    WHEN json_extract(old.record,'$.elicitationId') IS NOT json_extract(new.record,'$.elicitationId') BEGIN
    UPDATE decision_history_epoch SET counts_revision=counts_revision+1; END;`);

  for (const table of ["elicitations", "consultations"]) {
    for (const event of ["INSERT", "UPDATE", "DELETE"]) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS decision_${table}_${event} AFTER ${event} ON ${table} BEGIN
        UPDATE decision_history_epoch SET revision=revision+1, counts_revision=counts_revision+${event === "UPDATE" ? 0 : 1};
      END;`);
    }
  }
}

const types = ["elicitation", "consultation"] as const;
type DecisionType = (typeof types)[number];
// INTEGER column affinity on the RHS makes SQLite scan the JSON expression index for each form.
// Unary + strips that affinity for an exact seek. Keep the old numeric comparison for any legacy
// strings via a second range seek (text sorts after all numeric values, and links normally are numbers).
export function consultationLink(id: "e.id" | "elicitations.id") {
  const link = "json_extract(c.record,'$.elicitationId')";
  return `(${link}=+${id} OR (${link}>='' AND ${link}=${id}))`;
}
const unlinked = `NOT EXISTS (SELECT 1 FROM consultations c WHERE ${consultationLink("elicitations.id")})`;
const linked = (column: string) =>
  `(SELECT ${column} FROM elicitations e WHERE e.id=json_extract(consultations.record,'$.elicitationId'))`;
const phase = "json_extract(record,'$.phase')";
const sources = {
  elicitation: {
    table: "elicitations",
    target: "target_person",
    actor: "resolved_by",
    task: "task_id",
    title: "json_extract(spec,'$.title')",
    status: "status",
    phase: "NULL",
    created: "created_at",
    resolved: "resolved_at",
    searchable: ["spec", "answer", "feedback", "target_person", "resolved_by"],
  },
  consultation: {
    table: "consultations",
    target: "json_extract(record,'$.targetPerson')",
    actor: `coalesce(${linked("resolved_by")}, json_extract(record,'$.resolvedBy'))`,
    task: "json_extract(record,'$.task')",
    title: "json_extract(record,'$.title')",
    status: `CASE WHEN ${phase} IN ('complete','cancelled') THEN ${phase} ELSE 'pending' END`,
    phase,
    created: "json_extract(record,'$.createdAt')",
    resolved: "json_extract(record,'$.resolvedAt')",
    searchable: ["record", linked("spec"), linked("answer"), linked("feedback"), linked("resolved_by")],
  },
};

// All fragments are internal constants; user-controlled filter values are bound. Only scalar columns cross
// the wire, including for a search through linked or historical bodies.
function statusFor(type: DecisionType, status: DecisionHistoryFilter["status"]) {
  return type === "consultation" && status === "answered" ? "complete" : status;
}

function searchCondition(columns: string[]) {
  const leafMatch = columns.map(
    (column) =>
      `EXISTS (SELECT 1 FROM json_tree(${column}) j WHERE j.atom IS NOT NULL AND decision_contains(CASE WHEN j.type IN ('true','false') THEN j.type ELSE CAST(j.atom AS TEXT) END, needle))`,
  );
  return `(${leafMatch.join(" OR ")})`;
}

// The register shows a single canonical row even when a copied reference names an earlier revision
// or a historical consultation's linked question. Keep ordinary body and citation matches as well.
function referenceSearch(type: DecisionType) {
  const id = type === "elicitation" ? "elicitations.id" : "json_extract(consultations.record,'$.elicitationId')";
  return `${type === "consultation" ? "needle='consultation:' || consultations.id OR" : ""}
    needle IN ('decision:' || ${id}, 'elicitation:' || ${id}) OR EXISTS (
      SELECT 1 FROM decision_revisions r WHERE r.decision_id=${id}
        AND needle IN ('decision:' || ${id} || '@' || r.revision, 'elicitation:' || ${id} || '@' || r.revision)
    )`;
}

function roomSearch(type: DecisionType) {
  return type === "elicitation"
    ? `OR EXISTS (
      SELECT 1 FROM decision_revisions r WHERE r.decision_id=elicitations.id AND (
        decision_contains(coalesce(r.reason,''),needle) OR (r.revision<elicitations.revision AND ${searchCondition(["r.spec"])}))
    ) OR EXISTS (
      SELECT 1 FROM decision_contributions c WHERE c.decision_id=elicitations.id AND (
        decision_contains(c.body,needle) OR ${searchCondition(["c.author", "c.refs", "c.answer", "c.visual"])})
    ) OR EXISTS (
      SELECT 1 FROM decision_invitations i WHERE i.decision_id=elicitations.id AND (
        decision_contains(i.body,needle) OR ${searchCondition(["i.author", "i.recipient"])})
    )`
    : "";
}

type Columns = (source: (typeof sources)[DecisionType], type: DecisionType) => string;

function selectRows(type: DecisionType, filter: DecisionHistoryFilter, columns: Columns, args: SQLInputValue[]) {
  const s = sources[type];
  const where: string[] = type === "elicitation" ? [unlinked] : [];
  const bind = (sql: string, value: SQLInputValue) => {
    where.push(sql);
    args.push(value);
  };
  if (filter.requesterId !== undefined) bind("requester_id=?", filter.requesterId);
  if (filter.task === "none") where.push(`${s.task} IS NULL`);
  else if (filter.task !== undefined) bind(`${s.task}=?`, filter.task);
  const status = statusFor(type, filter.status);
  if (status === "settled") where.push(`${s.status} <> 'pending'`);
  else if (status !== undefined) bind(`${s.status}=?`, status);
  const query = filter.query?.trim();
  if (query) {
    bind(
      `EXISTS (SELECT 1 FROM (SELECT ? AS needle) WHERE ${referenceSearch(type)}
      OR decision_contains((SELECT name FROM trajectories t WHERE t.id=${s.table}.requester_id),needle)
      OR ${searchCondition(s.searchable)} ${roomSearch(type)} OR EXISTS (
      SELECT 1 FROM decision_updates u JOIN observations o ON o.id=u.observation_id
      WHERE u.decision='${type}:' || ${s.table}.id AND (
        decision_contains(o.body,needle) OR decision_contains(u.kind,needle) OR needle='observation:' || o.id
        OR needle=replace(u.successor,'elicitation:','decision:') OR ${searchCondition(["o.refs"])})
    ))`,
      query.toLowerCase(),
    );
  }
  return `SELECT ${columns(s, type)} FROM ${s.table}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`;
}

function union(filter: DecisionHistoryFilter, columns: Columns) {
  const args: SQLInputValue[] = [];
  const sql = (filter.type ? [filter.type] : types)
    .map((type) => selectRows(type, filter, columns, args))
    .join(" UNION ALL ");
  return { sql, args };
}

function pageHeaders(type: DecisionType) {
  const s = sources[type];
  return `SELECT '${type}' AS type,id,${s.title} AS title,${s.status} AS status,${s.phase} AS phase,${s.task} AS task,${s.created} AS createdAt,${s.resolved} AS resolvedAt,${s.target} AS target,${s.actor} AS actor,
    requester_id AS requesterId,(SELECT name FROM trajectories t WHERE t.id=${s.table}.requester_id) AS requester,
    ${type === "elicitation" ? "revision,(SELECT count(*) FROM decision_contributions WHERE decision_id=elicitations.id)" : "1 AS revision,0"} AS contributionCount,
    (SELECT count(*) FROM decision_updates u WHERE u.decision='${type}:' || ${s.table}.id) AS updateCount
    FROM ${s.table} WHERE id IN (SELECT id FROM visible WHERE type='${type}')`;
}

export function decisionHeader({ phase, target, actor, ...row }: Record<string, unknown>) {
  return {
    ...row,
    ...(phase === null ? {} : { phase }),
    ...(target ? { targetPerson: JSON.parse(String(target)) } : {}),
    ...(actor ? { resolvedBy: JSON.parse(String(actor)) } : {}),
  } as DecisionHistoryRow;
}

export function decisionHistoryStore(db: DatabaseSync) {
  // SQLite's built-in lower() is ASCII-only. Search decoded JSON leaves (including escaped quotes and labels),
  // case-insensitively in the same Unicode lowercase sense as the browser; never inspect private snapshots.
  db.function("decision_contains", { deterministic: true }, (value, query) =>
    Number(value !== null && String(value).toLowerCase().includes(String(query))),
  );
  let previousCountsRevision = -1;
  let counts: Record<string, number> = {};
  return {
    parent(eli: number) {
      return db.prepare("SELECT id FROM consultations WHERE json_extract(record,'$.elicitationId')=?").get(eli)?.id;
    },
    indexUpdate(observation: number, decision: string, kind: DecisionUpdate["kind"], successor?: string) {
      db.prepare("INSERT INTO decision_updates(observation_id,decision,kind,successor) VALUES(?,?,?,?)").run(
        observation,
        decision,
        kind,
        successor ?? null,
      );
    },
    updates(decision: string): DecisionUpdate[] {
      return db
        .prepare(`SELECT u.observation_id AS observation, u.kind, u.successor, o.body, o.refs,
        o.author_id AS authorId, a.name AS author, o.created_at AS createdAt
        FROM decision_updates u JOIN observations o ON o.id=u.observation_id JOIN trajectories a ON a.id=o.author_id
        WHERE u.decision=? ORDER BY u.observation_id`)
        .all(decision)
        .map((row) => ({ ...row, refs: JSON.parse(String(row.refs)) }) as DecisionUpdate);
    },
    summary() {
      const epoch = db.prepare("SELECT revision,counts_revision FROM decision_history_epoch").get()!;
      const countsRevision = Number(epoch.counts_revision);
      if (countsRevision !== previousCountsRevision || db.isTransaction) {
        const rows = db
          .prepare(`SELECT requester_id, sum(n) AS n FROM (
          SELECT requester_id,count(*) n FROM elicitations WHERE requester_id IS NOT NULL AND ${unlinked} GROUP BY requester_id
          UNION ALL SELECT requester_id,count(*) n FROM consultations WHERE requester_id IS NOT NULL GROUP BY requester_id
        ) GROUP BY requester_id`)
          .all();
        const next = Object.fromEntries(rows.map((r) => [String(r.requester_id), Number(r.n)]));
        // A rolled-back transaction must not leave a cache keyed by a revision that could be reused.
        if (db.isTransaction) return { decisionRevision: Number(epoch.revision), decisionCounts: next };
        counts = next;
        previousCountsRevision = countsRevision;
      }
      return { decisionRevision: Number(epoch.revision), decisionCounts: counts };
    },
    page(filter: DecisionHistoryFilter): DecisionHistoryPage {
      const limit = Math.min(filter.limit ?? 25, 100);
      const offset = filter.offset ?? 0;
      // Search historical bodies once, not once for the page and again for its total. Sort narrow keys;
      // only read titles, people and related counts for visible decisions. Keep the count on empty pages.
      const matches = union(
        filter,
        (s, type) => `'${type}' AS type,id,${s.status} AS status,${s.created} AS createdAt`,
      );
      const order = "(status='pending') DESC,createdAt DESC,id DESC,type";
      const headers = (filter.type ? [filter.type] : types).map(pageHeaders).join(" UNION ALL ");
      const page = db
        .prepare(`WITH matches AS MATERIALIZED (${matches.sql}),
        visible AS MATERIALIZED (SELECT type,id FROM matches ORDER BY ${order} LIMIT ? OFFSET ?)
        SELECT * FROM (SELECT count(*) AS total FROM matches) LEFT JOIN (${headers}) ON true
        ORDER BY ${order}`)
        .all(...matches.args, limit, offset);
      const total = Number(page[0]!.total);
      const rows = page.flatMap(({ total: _total, ...row }) => (row.id === null ? [] : [decisionHeader(row)]));
      // Task is a filter in both registers. Keep other task choices available after selecting one.
      const scope = filter.requesterId !== undefined ? { requesterId: filter.requesterId } : {};
      const facets = union(scope, (s) => `${s.task} AS task`);
      const tasks = db
        .prepare(`SELECT task,count(*) AS count FROM (${facets.sql}) GROUP BY task ORDER BY task IS NULL, task`)
        .all(...facets.args) as unknown as DecisionHistoryPage["tasks"];
      return { rows, total, tasks };
    },
  };
}
