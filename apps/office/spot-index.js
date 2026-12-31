// The host index is contentless, and indexes *more* than a person's words.
// Look up a bounded run of matching rowids, then verify the phrase against
// printed message text only. Never project commands, reasoning, or tool output.
function transcript(direct) {
  const found = direct
    ? `SELECT rowid FROM entries WHERE trajectory_id=coalesce(
         (SELECT id FROM trajectories WHERE id=lower(?2)),
         (SELECT id FROM trajectories WHERE name=?2 AND retired_at IS NULL AND id!='workspace')) AND id=?3`
    : `SELECT rowid FROM entry_text WHERE entry_text MATCH ?2 ORDER BY rowid DESC LIMIT 96`;
  // SQLite takes the row accompanying the single min() aggregate: the first
  // matching text block in each entry, not the first block of any kind.
  return `WITH found AS MATERIALIZED (${found}),
    parts AS (
      SELECT e.rowid ord,'entry:'||e.trajectory_id||'/'||e.id ref,e.trajectory_id agent,
        json_extract(e.entry,'$.timestamp') at,e.role,e.seq,p.id part,
        CASE WHEN p.type='text' AND p.key IS NULL THEN p.value
             WHEN p.type='object' AND p.value->>'$.type'='text' AND json_type(p.value,'$.text')='text'
             THEN p.value->>'$.text' END body
      FROM found f CROSS JOIN entries e ON e.rowid=f.rowid CROSS JOIN json_each(e.entry,'$.message.content') p
      WHERE e.role IN ('user','assistant') AND e.type='message' AND octet_length(e.entry)<=196608
    )
    SELECT 'transcript' kind,ref,NULL title,body,agent,at,
      (CASE role WHEN 'assistant' THEN 'Reply' ELSE 'Input' END)||' · Entry #'||seq detail,ord
    FROM parts WHERE typeof(body)='text' AND length(trim(body))>0 AND instr(lower(body),lower(?1))
    GROUP BY ord HAVING min(part) IS NOT NULL ORDER BY ord DESC LIMIT 8`;
}

// The other shelves have no word index. Bound the candidate range *before*
// filtering, including the no-hit path. A pasted address instead seeks by key,
// regardless of age. Only code-owned fragments are assembled into SQL.
function windowOf(table, direct, count) {
  return direct ? "id=?2" : `id>(SELECT max(id)-${count} FROM ${table})`;
}
function projects(direct) {
  return `SELECT 'board' kind,'task:'||id ref,title,coalesce(blocked_reason,'') body,
      created_by agent,created_at at,'Task #'||id||' · '||status detail,id ord
    FROM tasks WHERE ${windowOf("tasks", direct, 1024)}`;
}
function observations(direct) {
  return `SELECT 'observations' kind,'observation:'||id ref,subject title,substr(body,1,8192) body,
      author_id agent,created_at at,'Observation #'||id detail,id ord
    FROM observations WHERE ${windowOf("observations", direct, 512)} AND octet_length(body)<=98304`;
}
function messages(direct) {
  return `SELECT 'inbox' kind,'message:'||id ref,NULL title,substr(body,1,8192) body,
      sender_id agent,created_at at,'Message #'||id detail,id ord
    FROM messages WHERE ${windowOf("messages", direct, 512)} AND kind='message' AND octet_length(body)<=98304`;
}
function decisions(direct) {
  const clause = direct ? "d.id=?2" : "d.id>(SELECT max(id)-160 FROM elicitations)";
  return `SELECT 'decisions' kind,'decision:'||d.id||'@'||r.revision ref,
      r.spec->>'$.title' title,coalesce(r.spec->>'$.description','') body,
      d.requester_id agent,r.created_at at,'Decision #'||d.id||' · '||
      CASE WHEN r.revision=d.revision THEN d.status ELSE 'earlier revision' END detail,d.id ord
    FROM elicitations d CROSS JOIN decision_revisions r ON r.decision_id=d.id
      AND r.revision=${direct ? "coalesce(?3,d.revision)" : "d.revision"}
    WHERE ${clause} AND octet_length(r.spec)<=262144`;
}
function ideas(direct) {
  // Cap manuscripts before decoding JSON: even 2,048 recent workspace events
  // may include tens of megabytes of prose. Choose heads, not past editions.
  const candidates = direct
    ? `SELECT id FROM state_events WHERE scope='workspace' AND key=?2
        AND id=coalesce(?3,(SELECT max(id) FROM state_events WHERE scope='workspace' AND key=?2))`
    : `SELECT id FROM state_events s WHERE scope='workspace' AND id>(SELECT max(id)-2048 FROM state_events WHERE scope='workspace') AND key GLOB 'ideas/*'
      AND substr(key,7) REGEXP '^[a-z0-9][a-z0-9-]{0,79}$'
      AND id=(SELECT max(id) FROM state_events WHERE scope='workspace' AND key=s.key)
      AND (SELECT value FROM state_events WHERE scope='workspace'
        AND key='idea-archive/'||substr(s.key,7) ORDER BY id DESC LIMIT 1) IS NOT 'true'
      ORDER BY id DESC LIMIT 64`;
  return `WITH candidates AS MATERIALIZED (${candidates})
    SELECT 'ideas' kind,ref,value->>'$.title' title,value->>'$.markdown' body,
      changed_by agent,created_at at,'Edition '||s.id detail,s.id ord
    FROM candidates c CROSS JOIN state_events s ON s.id=c.id WHERE octet_length(value)<=196608
      AND value->>'$.format'='idea/2' AND json_type(value,'$.markdown')='text' AND json_type(value,'$.title')='text'`;
}

function matches(source, direct) {
  const query = source(direct);
  if (source === transcript) return `SELECT * FROM (${query})`;
  return `SELECT * FROM (SELECT * FROM (${query})
    WHERE instr(lower(title),lower(?1)) OR instr(lower(body),lower(?1))
    ORDER BY ord DESC LIMIT 4)`;
}
function statement(sources, direct = false) {
  return `WITH hits AS (${sources.map((s) => matches(s, direct)).join(" UNION ALL ")}),
    placed AS (SELECT *,max(1,instr(lower(body),lower(?1))-80) start FROM hits)
    SELECT kind,ref,substr(title,max(1,instr(lower(title),lower(?1))-24),184) title,substr(body,start,320) body,agent,
      substr(t.name,1,80) name,at,detail FROM placed LEFT JOIN trajectories t ON t.id=agent
    ORDER BY coalesce(instr(lower(title),lower(?1))>0,0) DESC,at DESC,ord DESC`;
}
const recent = statement([projects, decisions, ideas, observations, messages, transcript]);
const addresses = [
  [/^task:([1-9]\d*)$/, projects],
  [/^message:([1-9]\d*)$/, messages],
  [/^observation:([1-9]\d*)$/, observations],
  [/^decision:([1-9]\d*)(?:@([1-9]\d*))?$/, decisions],
  [/^state:workspace\/(ideas\/[a-z0-9][a-z0-9-]{0,79})(?:@([1-9]\d*))?$/, ideas],
  [/^entry:([\p{L}\p{N}_.-]+)\/([\w-]+)$/u, transcript],
];
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
function card(r) {
  const date = new Date(r.at);
  const summary = r.body.trim().split("\n", 1)[0];
  return {
    kind: r.kind,
    ref: r.ref,
    title: r.title || Array.from(summary).slice(0, 100).join("") || r.ref,
    body: r.body || r.title || "",
    agents: r.agent && r.agent !== "workspace" ? [r.agent] : [],
    subtitle: [r.name, r.detail, Number.isFinite(date.getTime()) && stamp.format(date), "Excerpt"]
      .filter(Boolean)
      .join(" · "),
    external: true,
  };
}
export async function search(query) {
  const text = query.trim();
  if (text.length < 2 || text.length > 160 || text.includes("\0") || !/[\p{L}\p{N}]/u.test(text)) return [];
  for (const [pattern, source] of addresses) {
    const match = pattern.exec(text);
    if (!match) continue;
    const params = ["", ...match.slice(1).map((value) => value ?? null)];
    return (await window.applePi.sql(statement([source], true), params)).map(card);
  }
  const phrase = `"${text.replaceAll('"', '""')}"`;
  return (await window.applePi.sql(recent, [text, phrase])).map(card);
}
