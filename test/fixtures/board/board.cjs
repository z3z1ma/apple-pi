// Writes a status board of task 1 as a whole-panel view, from workspace SQL, only when its content changes.
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, renameSync, writeFileSync } = require("node:fs");
const out = process.argv[2];
const sql = (query) => JSON.parse(execFileSync("ap", ["workspace_sql", JSON.stringify({ query })], { encoding: "utf8" })).rows;

const data = {
  task: sql("SELECT id, goal, status FROM tasks WHERE id = 1")[0],
  people: sql(`SELECT t.name, t.state,
      EXISTS (SELECT 1 FROM focus f WHERE f.trajectory_id = t.id AND f.task_id = 1 AND f.ended_at IS NULL),
      (SELECT count(*) FROM messages m WHERE m.sender_id = t.id AND m.task_id = 1),
      (SELECT count(*) FROM links l WHERE l.author_id = t.id),
      (SELECT group_concat(substr(c.command, 1, 40), ' | ') FROM commands c WHERE c.trajectory_id = t.id AND c.state = 'running')
    FROM participation p JOIN trajectories t ON t.id = p.trajectory_id WHERE p.task_id = 1 AND p.left_at IS NULL ORDER BY p.id`),
  open: sql(`SELECT m.id, coalesce(s.name, 'human'), coalesce(r.name, 'human'), substr(m.body, 1, 90) FROM messages m
    LEFT JOIN trajectories s ON s.id = m.sender_id LEFT JOIN trajectories r ON r.id = m.responder_id
    WHERE m.task_id = 1 AND m.is_request AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.answers = m.id)`),
  links: sql(`SELECT l.id, a.name, l.relation, substr(coalesce(l.note, ''), 1, 90) FROM links l LEFT JOIN trajectories a ON a.id = l.author_id
    WHERE l.from_ref LIKE '%/tasks/1/%' OR l.to_ref LIKE '%/tasks/1/%' ORDER BY l.id`),
  last: sql("SELECT max(id) FROM messages WHERE task_id = 1")[0][0],
};

const html = `<style>
  body { margin: 0; padding: 20px 24px; font: 13px/1.45 system-ui, sans-serif; background: #f6f3ec; color: #2a2620; }
  h1 { margin: 0 0 2px; font: 600 20px/1.2 Georgia, serif; } .sub { color: #857e71; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: #fffdf8; border: 1px solid #e2dacb; border-radius: 8px; padding: 12px 14px; }
  .card b { font-size: 15px; } .state { float: right; font: 11px ui-monospace, monospace; color: #857e71; }
  .card .run { font: 11px ui-monospace, monospace; color: #5c574d; margin-top: 6px; overflow-wrap: anywhere; }
  h2 { font: 600 11px/1 system-ui; letter-spacing: .08em; text-transform: uppercase; color: #857e71; margin: 0 0 8px; }
  ul { list-style: none; margin: 0 0 20px; padding: 0; display: grid; gap: 6px; }
  li { background: #fffdf8; border: 1px solid #e2dacb; border-radius: 8px; padding: 8px 12px; }
  li i { color: #857e71; font-style: normal; font-family: ui-monospace, monospace; font-size: 11px; margin-right: 6px; }
  @media (prefers-color-scheme: dark) {
    body { background: #1c1a16; color: #ede7db; } .card, li { background: #23201b; border-color: #4a443a; }
    .sub, .state, h2, li i { color: #8a8376; } .card .run { color: #b3ab9c; }
  }
</style>
<h1 id="title"></h1><p class="sub" id="sub"></p>
<h2>On the task</h2><div class="grid" id="people"></div>
<h2>Open requests</h2><ul id="open"></ul>
<h2>Links into the task directory</h2><ul id="links"></ul>
<script>
  const data = ${JSON.stringify(data).replaceAll("<", "\\u003c")};
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  document.getElementById("title").textContent = "Task " + data.task[0] + " · " + data.task[1];
  document.getElementById("sub").textContent = data.task[2] + " · drawn from workspace SQL as of message m" + data.last + " · " + data.people.length + " on the task";
  for (const [name, state, focus, said, links, running] of data.people) {
    const card = el("div", "card");
    card.append(el("span", "state", state), el("b", "", name), el("div", "", (focus ? "focused here · " : "") + said + " task messages · " + links + " links"));
    if (running) card.append(el("div", "run", "running: " + running));
    document.getElementById("people").append(card);
  }
  const list = (id, rows, line) => { const ul = document.getElementById(id); if (!rows.length) ul.append(el("li", "", "none")); for (const row of rows) { const li = el("li", "", line(row)); li.prepend(el("i", "", "#" + row[0])); ul.append(li); } };
  list("open", data.open, ([, from, to, body]) => from + " asks " + to + ": " + body);
  list("links", data.links, ([, author, relation, note]) => author + " · " + relation + (note ? ": " + note : ""));
</script>`;

if (!existsSync(out) || readFileSync(out, "utf8") !== html) {
  writeFileSync(`${out}.tmp`, html);
  renameSync(`${out}.tmp`, out);
}
