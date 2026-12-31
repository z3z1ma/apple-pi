// Read both indexes before filtering. On a heavily cited record neither one
// direction nor one type should be able to crowd out every other thread.
const citations = `SELECT rowid seq,source src,input dst,'citation' kind,'Cites' label,NULL writer
 FROM work_citations`;
const links = `SELECT id,from_ref,to_ref,'claim','Link · '||substr(relation,1,72)||CASE WHEN length(relation)>72 THEN '…' ELSE '' END,author_id FROM links`;
const updates = `SELECT u.observation_id,'observation:'||u.observation_id,'decision:'||d.id||'@'||d.revision,
 'link','Update · '||u.kind,NULL`;
const incoming = `${updates} FROM elicitations d CROSS JOIN decision_updates u ON u.decision='elicitation:'||d.id
 WHERE ?2='decision' AND d.id=?3 AND d.status='answered' AND ?1='decision:'||d.id||'@'||d.revision
 ORDER BY u.observation_id DESC`;
const outgoing = `${updates} FROM decision_updates u CROSS JOIN elicitations d ON d.id=substr(u.decision,13)
 WHERE ?2='observation' AND u.observation_id=?3 AND d.status='answered' AND u.decision='elicitation:'||d.id`;

// Linear neighbours only; neither the current head nor a skipped edition
// can stand in for the exact input somebody used.
const editions = `SELECT h.id,CASE WHEN h.id>e.id THEN h.ref ELSE e.ref END,
 CASE WHEN h.id>e.id THEN e.ref ELSE h.ref END,'revision','Revises',NULL
 FROM state_events e CROSS JOIN state_events h ON h.id IN (
   (SELECT max(id) FROM state_events WHERE scope=e.scope AND key=e.key AND id<e.id),
   (SELECT min(id) FROM state_events WHERE scope=e.scope AND key=e.key AND id>e.id))
 WHERE e.ref=?1`;
const revisions = `SELECT h.revision,'decision:'||r.decision_id||'@'||max(r.revision,h.revision),
 'decision:'||r.decision_id||'@'||min(r.revision,h.revision),'revision','Revises',NULL
 FROM decision_revisions r CROSS JOIN decision_revisions h ON h.decision_id=r.decision_id
 AND h.revision IN (r.revision-1,r.revision+1) WHERE ?2='decision' AND r.decision_id=?3
 AND r.revision=substr(?1,instr(?1,'@')+1)`;
const groups = [
  editions,
  revisions,
  incoming,
  outgoing,
  `${citations} WHERE source=?1 ORDER BY input`,
  `${citations} WHERE input=?1 ORDER BY source DESC`,
  `${links} WHERE from_kind=?2 AND from_key=?3 ORDER BY id DESC`,
  `${links} WHERE to_kind=?2 AND to_key=?3 ORDER BY id DESC`,
];

// Host-generated 'cites' links can mirror the citation index. Never upgrade
// a separately asserted relationship to a citation, even with that label.
export const graph = `raw(bucket,seq,src,dst,kind,label,writer) AS MATERIALIZED (
 ${groups.map((q, i) => `SELECT ${i},* FROM (${q} LIMIT 49)`).join(" UNION ALL ")}),
 edges AS MATERIALIZED (
   SELECT *,CASE WHEN src=?1 THEN dst ELSE src END other FROM raw
   WHERE (src=?1 OR dst=?1) AND src!=dst AND NOT (label='Link · cites' AND EXISTS(
     SELECT 1 FROM work_citations WHERE source=src AND input=dst))
 )`;

export const neighbors = `ranked AS (
 SELECT e.*,row_number() OVER (PARTITION BY bucket ORDER BY seq DESC) pos
 FROM edges e JOIN cards c ON c.ref=e.other
 ), chosen AS MATERIALIZED (SELECT * FROM ranked ORDER BY pos,bucket LIMIT 13)
 SELECT c.*,NULL src,NULL dst,NULL edgeKind,NULL label,NULL byName,NULL linkRef,0 place,0 lane,
 (EXISTS(SELECT 1 FROM raw GROUP BY bucket HAVING count(*)=49) OR
 EXISTS(SELECT 1 FROM edges e WHERE NOT EXISTS(SELECT 1 FROM cards x WHERE x.ref=e.other))) partial
 FROM cards c WHERE c.ref=?1
 UNION ALL SELECT c.*,e.src,e.dst,CASE WHEN e.kind='claim' THEN 'link' ELSE e.kind END,e.label,
 t.name,CASE WHEN e.kind='claim' THEN 'link:'||e.seq END,e.pos,e.bucket,NULL
 FROM chosen e CROSS JOIN cards c ON c.ref=e.other LEFT JOIN trajectories t ON t.id=e.writer
 WHERE EXISTS (SELECT 1 FROM cards WHERE ref=?1) ORDER BY place,lane`;
