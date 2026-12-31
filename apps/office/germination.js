export const commonNames = {
  anthurium: "Flamingo flower",
  monstera: "Monstera",
  bird: "Bird of paradise",
  passionflower: "Passionflower",
  wisteria: "Wisteria",
  lotus: "Lotus",
  fern: "Fern",
};
export const varieties = Object.keys(commonNames);
const address = /^state:workspace\/ideas\/([a-z0-9][a-z0-9-]{0,79})@([1-9]\d*)$/;

// A stable visual label, not a classification of the paper or its author.
export function species(card) {
  const slug = card?.slug ?? address.exec(card?.ref)?.[1] ?? "";
  let hash = 0;
  for (const c of slug) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  return varieties[hash % varieties.length];
}

// Sample heads first so that a prolific paper can't crowd out its neighbours.
// Walk only immediate, readable predecessors; a deletion breaks the chain.
// All editions, archive markers and links come from one SQLite snapshot.
const paper = (alias) => `json_extract(${alias}.value,'$.format')='idea/2'
  AND json_type(${alias}.value,'$.title')='text' AND trim(json_extract(${alias}.value,'$.title'))<>''
  AND json_type(${alias}.value,'$.markdown')='text' AND trim(json_extract(${alias}.value,'$.markdown'))<>''`;
const nursery = `WITH RECURSIVE
latest AS MATERIALIZED (
  SELECT key,max(id) id FROM state_events WHERE scope='workspace' AND key GLOB 'ideas/*'
  AND substr(key,7) REGEXP '^[a-z0-9][a-z0-9-]{0,79}$' GROUP BY key
), families AS MATERIALIZED (
  SELECT e.id,coalesce((SELECT value='true' FROM state_events WHERE scope='workspace'
    AND key='idea-archive/'||substr(e.key,7) ORDER BY id DESC LIMIT 1),0) archived
  FROM latest h JOIN state_events e ON e.id=h.id WHERE ${paper("e")}
), ranked AS (
  SELECT *,row_number() OVER(PARTITION BY archived ORDER BY id DESC) pos FROM families
), generations(id,archived,depth) AS (
  SELECT id,archived,0 FROM ranked WHERE pos<=iif(archived,12,64)
  UNION ALL
  SELECT p.id,g.archived,g.depth+1 FROM generations g JOIN state_events e ON e.id=g.id
  JOIN state_events p ON p.id=(SELECT max(id) FROM state_events WHERE scope='workspace' AND key=e.key AND id<e.id)
  WHERE g.depth<4 AND ${paper("p")}
)
SELECT e.ref,e.id revision,substr(e.key,7) slug,e.created_at,e.changed_by,t.name author,g.depth,g.archived,
  EXISTS(SELECT 1 FROM ranked WHERE pos>iif(archived,12,64)) overflow,
  substr(json_extract(e.value,'$.title'),1,200) title,
  substr(json_extract(e.value,'$.markdown'),1,32769) body,
  substr(json_extract(e.value,'$.summary'),1,2000) summary,
  substr(json_extract(e.value,'$.change'),1,2000) amendments,
  json_extract(e.value,'$.parent') parent,
  (SELECT json_group_array(question) FROM (SELECT substr(value,1,2000) question FROM json_each(e.value,'$.questions')
    WHERE type='text' AND json_type(e.value,'$.questions')='array' LIMIT 17)) questions,
  (SELECT json_group_array(input) FROM (SELECT input FROM work_citations WHERE source=e.ref ORDER BY rowid LIMIT 128)) refs,
  (SELECT ref FROM state_events p WHERE p.id=(SELECT max(id) FROM state_events
    WHERE scope='workspace' AND key=e.key AND id<e.id) AND ${paper("p")}) previous,
  (SELECT json_group_array(json_object('id',id,'from',from_ref,'to',to_ref,'relation',relation,'note',
    CASE WHEN length(note)>500 THEN substr(note,1,500)||'…' ELSE note END))
    FROM (SELECT id,from_ref,to_ref,relation,note FROM links WHERE
      ((from_kind='state' AND from_key='workspace/'||e.key AND from_ref=e.ref)
      OR (to_kind='state' AND to_key='workspace/'||e.key AND to_ref=e.ref))
      AND from_ref GLOB 'state:workspace/ideas/*@*' AND to_ref GLOB 'state:workspace/ideas/*@*'
      ORDER BY id DESC LIMIT 17)) records
FROM generations g JOIN state_events e ON e.id=g.id LEFT JOIN trajectories t ON t.id=e.changed_by
ORDER BY g.archived,g.depth,e.id DESC`;

function parentOf(row, refs) {
  const match = address.exec(row.parent);
  if (match && match[1] !== row.slug && Number(match[2]) < row.revision && refs.includes(row.parent)) return row.parent;
}

function edition(row, questions) {
  const author = row.changed_by ? row.author || "Unknown agent" : "Human";
  const refs = JSON.parse(row.refs);
  const excerpt = row.body.length > 32768;
  const subtitle = [
    row.archived && "Archived",
    row.depth && "Earlier",
    `Edition ${row.revision}`,
    author,
    excerpt && "Excerpt",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    kind: "ideas",
    slug: row.slug,
    revision: row.revision,
    ref: row.ref,
    head: row.depth === 0,
    archived: !!row.archived,
    title: row.title,
    subtitle,
    author,
    timestamp: row.created_at,
    agents: row.changed_by ? [row.changed_by] : [],
    body: excerpt ? row.body.slice(0, 32768).replace(/[\uD800-\uDBFF]$/, "") + "…" : row.body,
    excerpt,
    external: excerpt,
    summary: row.summary || "",
    change: row.amendments || "",
    questions: questions.slice(0, 16),
    refs,
    parent: parentOf(row, refs),
  };
}

// A link someone recorded about a paper is NOT a citation by its author.
function connect(links, card, previous) {
  const from = card.ref;
  if (previous) links.push({ from, to: previous, relation: "revision", reason: "Previous edition of this paper." });
  for (const to of card.refs) {
    if (!address.test(to)) continue;
    if (to === card.parent)
      links.push({
        from,
        to,
        relation: "parent",
        reason: "The companion paper names this exact edition as its parent.",
      });
    else links.push({ from, to, relation: "citation", reason: "Listed in this edition’s references." });
  }
}

function recorded(links, records, seen) {
  for (const r of records.slice(0, 16)) {
    if (seen.has(r.id) || !address.test(r.from) || !address.test(r.to)) continue;
    seen.add(r.id);
    const reason = [`Recorded link #${r.id}: ${r.relation}`, r.note].filter(Boolean).join(" · ");
    links.push({ from: r.from, to: r.to, relation: "record", reason });
  }
}

function catalogue(rows) {
  const cards = [],
    links = [],
    seen = new Set();
  let limited = false;
  for (const row of rows) {
    const questions = JSON.parse(row.questions),
      records = JSON.parse(row.records);
    const card = edition(row, questions);
    cards.push(card);
    connect(links, card, row.previous);
    recorded(links, records, seen);
    if (
      row.overflow ||
      card.excerpt ||
      questions.length > 16 ||
      records.length > 16 ||
      (row.depth === 4 && row.previous)
    )
      limited = true;
  }
  return { cards, links, limited };
}

export async function germination() {
  const empty = { cards: [], links: [], limited: false };
  if (!window.applePi?.sql) return { ...empty, error: "Open in Apple Pi to read workspace ideas." };
  try {
    return catalogue(await window.applePi.sql(nursery));
  } catch {
    return { ...empty, error: "Could not read ideas and their histories. Try again." };
  }
}
