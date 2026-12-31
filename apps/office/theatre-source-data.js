import { createSources, isSourceRef } from "./study-data.js";
import { album, localId } from "./workspace.js";
import { photoId } from "./theatre-slide.js";

export const isTheatreRef = isSourceRef;
export const { resolve } = createSources();

// The shelf offers leads, not text for slides. In particular the general
// decision shelf can include addressed requests. Read only public questions,
// including the actual editions in the bag. Never import an answer as a claim.
async function questions(carried) {
  const keys = carried.map(({ ref }) => ref.slice(9).split("@"));
  return window.applePi.sql(
    `WITH wanted(id,version) AS (
    SELECT value->>0,value->>1 FROM json_each(?1)
    UNION ALL SELECT * FROM (SELECT id,revision FROM elicitations WHERE target_person IS NULL ORDER BY id DESC LIMIT 24)
  ) SELECT DISTINCT 'decision:'||r.decision_id||'@'||r.revision ref, 'decisions' kind,
    substr(r.spec->>'$.title',1,250) title, substr(r.spec->>'$.description',1,350) body
    FROM wanted w JOIN decision_revisions r ON r.decision_id=w.id AND r.revision=w.version
    JOIN elicitations e ON e.id=r.decision_id WHERE e.target_person IS NULL ORDER BY r.decision_id DESC`,
    [JSON.stringify(keys)],
  );
}

export function catalogue(api) {
  const { ideas = [], direction = [] } = api.getData();
  const bag = api.getBag().filter((item) => !item.local && isTheatreRef(item.ref));
  const held = new Set(bag.map((item) => item.ref));
  const list = createSources({ getBag: () => bag, shelf: () => [...ideas, ...direction] }).list();
  const readings = list
    .filter((item) => item.kind !== "decisions")
    .map(({ ref, kind, title, body }) => ({ ref, kind, title, body }));
  const photos = album
    .filter((item) => !item.deleted)
    .map((photo) => ({ ref: photoId(photo), kind: "photos", title: photo.title, photo }));
  const items = [...readings, ...photos];
  return { items, held, questions: questions(bag.filter((item) => item.ref.startsWith("decision:"))) };
}

function clip(value, max) {
  if (value.length <= max) return value;
  return (
    value
      .slice(0, max - 1)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "…"
  );
}

export async function toSlide(item) {
  const base = { id: localId(), title: "", body: "", notes: "" };
  if (item.photo) return { ...base, layout: "photo", photo: item.ref };
  const { title, body, ref, kind, field } = await resolve(item.ref);
  return {
    ...base,
    layout: "auto",
    title: clip(title, 120),
    body: field === "title" ? "" : clip(body.trim(), 500),
    source: { title, ref, kind, local: false },
  };
}
