// A reference is not authority to choose a project. Only the desk agent's
// directory supplies the root; the host checks containment, symlinks, text
// encoding, the byte limit and the revision on the same read.
export const fileRef = /^file:(\/[^@#\r\n]+?)(?:@(sha256:[a-f0-9]{64}))?$/;
const sensitive =
  /(?:secret|password|credential|token|keychain|id_rsa|id_ed25519|\.pem$|\.p12$|\.key$|\.pfx$|\.jks$|\.env\b|^library$|^accounts?$|^node_modules$)/i;
const restricted =
  /^\/(?:dev|proc|sys|etc|var|private\/(?:var|etc)|root|system|applications|library|usr|bin|sbin|opt)(?:\/|$)|^\/(?:users|home)\/[^/]+(?:\/(?:desktop|documents|downloads|pictures|music|movies))?$/i;
export function allowed(path) {
  if (!path || path.length > 2048 || /[\\@#\p{Cc}\p{Cf}]/u.test(path)) return false;
  return path
    .split("/")
    .every((part) => part && part.trim() === part && !part.startsWith(".") && !sensitive.test(part));
}
function projectRoot(root) {
  return (
    typeof root === "string" &&
    root.startsWith("/") &&
    root.slice(1).includes("/") &&
    !restricted.test(root) &&
    allowed(root.slice(1))
  );
}
export async function project(id) {
  const [row] = await window.applePi.sql("SELECT cwd FROM trajectories WHERE id=?", [id]);
  const root = row?.cwd;
  if (!projectRoot(root)) throw Error("Files needs an agent with a project directory, not a home or account folder.");
  return root;
}
export function identify(root, ref) {
  const match = fileRef.exec(ref);
  if (!projectRoot(root) || !match || !match[1].startsWith(`${root}/`)) return;
  const path = match[1].slice(root.length + 1);
  if (allowed(path)) return { path, revision: match[2], ref };
}
export function titleOf(path) {
  return path.split("/").at(-1);
}
export function digest(rev) {
  return rev.slice(7, 17);
}
export async function readFile(root, ref) {
  const item = identify(root, ref);
  if (!item) throw Error("Only visible files in this agent’s project can be read.");
  const { path } = item;
  const file = await window.applePi.api.codebaseFile({ root, path });
  const { revision, text } = file;
  if (file.path !== path || !/^sha256:[a-f0-9]{64}$/.test(revision)) throw Error("No verified revision.");
  if (item.revision && item.revision !== revision)
    throw Error("Different revision on disk. This reference does not store an earlier copy.");
  if (text.length > 128000) throw Error("Too long for this reader (128,000 characters).");
  return {
    ref: `file:${root}/${path}@${revision}`,
    kind: "artifacts",
    title: titleOf(path),
    subtitle: `${path} · ${digest(revision)}`,
    body: text,
    markdown: /\.(md|markdown)$/i.test(path),
    agents: [],
    sourceRead: true,
  };
}
// Observations can pin a revision without providing its bytes. Preserve the
// distinction between an exact pin and a path-only link, including direction.
const records = `SELECT * FROM (SELECT from_ref ref,'→ '||relation label,to_ref source,created_at stamp FROM links
WHERE from_kind='file' AND substr(from_ref,1,length(?1))=?1 ORDER BY id DESC LIMIT 200)
UNION ALL SELECT * FROM (SELECT to_ref,'← '||relation,from_ref,created_at FROM links
WHERE to_kind='file' AND substr(to_ref,1,length(?1))=?1 ORDER BY id DESC LIMIT 200)
UNION ALL SELECT * FROM (SELECT input,'Cited by',source,NULL FROM work_citations
WHERE input GLOB 'file:/*' AND substr(input,1,length(?1))=?1 ORDER BY rowid DESC LIMIT 200)
ORDER BY stamp DESC`;
export async function recorded(root) {
  const entries = new Map();
  const rows = await window.applePi.sql(records, [`file:${root}/`]);
  for (const row of rows) {
    const item = identify(root, row.ref);
    if (!item) continue;
    const history = entries.get(item.path) ?? new Map();
    const pin = history.get(item.ref) ?? { ...item, edges: [] };
    pin.edges.push(row);
    history.set(item.ref, pin);
    entries.set(item.path, history);
  }
  return entries;
}
export async function paths(root, q) {
  if (!projectRoot(root)) throw Error("Choose a project directory first.");
  const result = await window.applePi.api.codebaseSearch({ root, q });
  return result.paths.filter(allowed);
}
