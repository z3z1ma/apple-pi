import { project as projectRoot, paths, readFile, allowed } from "./files-project.js";
import { names } from "./workspace.js";

const pi = window.applePi;
export const date = (t) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const clip = (s, n = 8000) =>
  s.length > n ? s.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") + "\n… (excerpt)" : s;
export const profile = (id) =>
  pi.sql("SELECT cwd,state,created_at,model FROM trajectories WHERE id=?", [id]).then((rows) => rows[0]);
export const places = {
  project: ["Project", "disk", "Current working tree"],
  apps: ["Applications", "app", "Desktop and host apps"],
  replies: ["Replies", "chat", "Authored text"],
  tasks: ["Tasks", "folder", "Created or joined"],
  documents: ["Documents", "folder", "Linked files"],
  notes: ["Observations", "notes", "Recorded notes"],
  reports: ["Reports", "paper", "Run returns"],
  bag: ["Carried", "folder", "In your bag"],
};
export const empty = {
  tasks: "No tasks created or joined.",
  documents: "No files linked by this agent. Browse Project for working files.",
  notes: "No observations recorded.",
  reports: "No work returns with text.",
  replies: "No authored replies.",
  bag: "Carry an item to keep it here.",
};
// Only the agent’s own visible text, never a fork ancestor’s reply, tool arguments or reasoning.
const sources = {
  replies: `SELECT 'entry:'||trajectory_id||'/'||id ref, seq, '#'||seq info, entry->>'$.timestamp' stamp,
    (SELECT substr(group_concat(b.value->>'$.text',char(10)||char(10) ORDER BY b.key),1,8001)
     FROM json_each(e.entry,'$.message.content') b WHERE b.type='object' AND b.value->>'$.type'='text') body
    FROM entries e WHERE trajectory_id=? AND role='assistant' AND json_type(entry,'$.message.content')='array'
    AND length(trim(body)) ORDER BY seq DESC LIMIT 80`,
  tasks: `SELECT 'task:'||t.id ref,t.title,t.status info,t.created_at stamp,
    'Task '||t.id||' · '||t.status||char(10)||coalesce(t.blocked_reason||char(10),'')||t.dir||
    coalesce(char(10)||char(10)||'Participants: '||(SELECT group_concat(name,', ') FROM participation p
      JOIN trajectories x ON x.id=p.trajectory_id WHERE task_id=t.id AND left_at IS NULL),'')||
    coalesce((SELECT char(10)||char(10)||'Last completion · '||outcome||char(10)||coalesce(detail,'')||
      CASE WHEN result!='null' THEN char(10)||substr(result,1,8001) ELSE '' END
      FROM task_results WHERE task_id=t.id ORDER BY completion_id DESC LIMIT 1),'') body
    FROM tasks t WHERE t.created_by=?1 OR t.id IN (SELECT task_id FROM participation WHERE trajectory_id=?1) ORDER BY t.id DESC LIMIT 80`,
  documents: `SELECT to_ref ref,to_key title,relation info,created_at stamp,from_ref||char(10)||coalesce(note,'') body FROM links WHERE id IN (SELECT max(id) FROM links WHERE to_kind='file' AND author_id=? GROUP BY to_ref) ORDER BY id DESC LIMIT 80`,
  notes: `SELECT 'observation:'||id ref,coalesce(subject,substr(body,1,70)) title,'Observation' info,created_at stamp,substr(body,1,8001) body FROM observations WHERE author_id=? ORDER BY id DESC LIMIT 80`,
  reports: `SELECT 'run:'||run_id ref, 'Run '||run_id title,outcome info,ended_at stamp,substr(body||CASE WHEN result!='null' THEN char(10)||result ELSE '' END,1,8001) body FROM work_returns WHERE trajectory_id=? AND (length(trim(body)) OR result!='null') ORDER BY run_id DESC LIMIT 80`,
};
const kinds = { tasks: "board", documents: "artifacts", notes: "observations", reports: "work", replies: "entry" };
export const limited = (key) => !!sources[key];
function excerpt(raw, subtitle, limit = 8000) {
  return {
    body: raw.slice(0, limit).replace(/[\uD800-\uDBFF]$/, ""),
    subtitle: raw.length > limit ? `${subtitle} · Excerpt (${limit.toLocaleString()} characters)` : subtitle,
  };
}
function record(key, id, r) {
  const title =
    key === "documents" ? r.title.split("/").at(-1) : (r.title ?? r.body.trim().slice(0, 100)).split("\n")[0];
  const card = {
    title: title || r.ref,
    ref: r.ref,
    ...excerpt(r.body || "", `${key === "documents" ? "Link · " : ""}${r.info} · ${date(r.stamp)}`),
    markdown: key === "replies" || key === "notes",
    kind: kinds[key],
    agents: [id],
  };
  return {
    title: card.title,
    card,
    seq: r.seq,
    icon: key === "replies" ? "chat" : "paper",
    info: r.info,
    detail: date(r.stamp),
  };
}
function appDetails(v, worker) {
  const badge = v.badge;
  return [
    v.path,
    v.changed && `Changed ${date(v.changed)}`,
    badge && `${badge.label}${badge.count == null ? "" : ` · ${badge.count}`}`,
    worker && `Worker · ${workerStatus(worker)}`,
    worker?.error,
    v.settings?.fields?.length && `Settings · ${v.settings.fields.map((f) => f.label).join(", ")}`,
    `Inspected revision · ${v.revision}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
function workerStatus(w) {
  return w.paused ? "paused" : w.running?.status || w.last?.status || "enabled";
}
function application(v, worker) {
  const title =
      v.title ||
      v.path
        .split("/")
        .at(-1)
        .replace(/\.(html|json)$/i, ""),
    badge = v.badge;
  const count = badge?.count;
  const body = appDetails(v, worker);
  const card = {
    title,
    kind: "apps",
    markdown: false,
    subtitle: `${v.agent} · Apple Pi application`,
    body,
    ref: `view:${v.path}`,
    agents: v.trajectory === "workspace" ? [] : [v.trajectory].filter(Boolean),
  };
  return { title, icon: "app", card, info: v.agent, detail: badge?.label, count };
}
async function applications(a) {
  const local = Object.entries(names)
    .filter(([app]) => !["finder", "trash"].includes(app))
    .map(([app, title]) => ({ title, app, icon: app, info: "Desktop app" }));
  const s = await pi.state();
  const workers = new Map(s.appWorkers?.map((w) => [w.path, w]));
  const host = s.views
    .slice()
    .sort(
      (x, y) =>
        Number(y.trajectory === a.id) - Number(x.trajectory === a.id) ||
        x.agent.localeCompare(y.agent) ||
        x.path.localeCompare(y.path),
    );
  return [...local, ...host.map((v) => application(v, workers.get(v.path)))];
}
function entry(root, r) {
  return {
    title: r.name,
    info: r.dir ? "Folder" : r.name.includes(".") ? r.name.split(".").pop().toUpperCase() + " file" : "File",
    icon: r.dir ? "folder" : "paper",
    folder: r.dir ? { key: "project", path: r.path, root } : null,
    file: r.dir ? null : { root, path: r.path },
  };
}
async function project(a, w) {
  const { path = "", offset = 0, query } = w;
  const root = await projectRoot(a.id);
  if (w.root && root !== w.root) throw Error("Project changed. Select Project again.");
  if (w.everywhere) {
    const result = await paths(root, query);
    return result.map((path) => ({ ...entry(root, { path, name: path.split("/").at(-1) }), detail: path }));
  }
  const { entries, total } = await pi.api.codebaseEntries({ root, path, offset, count: 200 });
  const items = entries.filter((r) => allowed(r.path)).map((r) => entry(root, r));
  if (entries.length && offset + entries.length < total)
    items.push({
      title: "Next page →",
      icon: "folder",
      folder: { key: "project", root, path, offset: offset + entries.length },
      info: `${total} items`,
    });
  return items;
}
export async function contents(a, api, w) {
  const key = w.key;
  if (!key)
    return Object.entries(places).map(([id, [title, icon, info]]) => ({ title, icon, folder: { key: id }, info }));
  if (key === "bag") return api.getBag().map((card) => ({ title: card.title, info: card.kind, icon: "paper", card }));
  if (key === "project") return project(a, w);
  if (key === "apps") return applications(a);
  return (await pi.sql(sources[key], [a.id])).map((r) => record(key, a.id, r));
}
export async function readCard(item, id) {
  if (item.card) return item.card;
  const { path, root } = item.file;
  if ((await projectRoot(id)) !== root) throw Error("Project changed. Select Project again.");
  return readFile(root, `file:${root}/${path}`);
}
