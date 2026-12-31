// Each shelf is a bounded reading, not a copy of the workspace. Keep the
// host address separate from the excerpt; local readings cannot be cited.
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const when = (value) => value && date.format(new Date(value));
const line = (...parts) => parts.filter(Boolean).join(" · ");
const paragraphs = (...parts) => parts.filter(Boolean).join("\n\n");
const clip = (text, n) => (text.length <= n ? text : `${text.slice(0, n).trimEnd()}…`);
const headline = (text) => clip(text.trim().split("\n", 1)[0], 100);
const integer = (value) => value.toLocaleString();
const task = (id) => id && `Task #${id}`;

function card(ref, title, subtitle, body, ...ids) {
  return {
    ref,
    title: clip(title || ref, 200),
    subtitle: line(subtitle, body.length > 2400 && "Excerpt"),
    body: clip(body, 2400),
    agents: [...new Set(ids.filter((id) => id && id !== "workspace"))],
  };
}
function reading(ref, ...args) {
  return { ...card(ref, ...args), local: true };
}

const desks = {
  board: [
    `SELECT t.id,substr(t.title,1,201) title,t.parent_id,t.status,t.created_by,
    substr(t.blocked_reason,1,2401) reason,t.created_at,
    (SELECT json_group_array(json_array(id,name)) FROM (
      SELECT a.id,a.name FROM participation p JOIN trajectories a ON a.id=p.trajectory_id
      WHERE p.task_id=t.id AND p.left_at IS NULL ORDER BY p.id LIMIT 32)) team
    FROM tasks t WHERE t.status!='closed' ORDER BY t.id DESC LIMIT 40`,
    (r) => {
      const team = JSON.parse(r.team);
      return card(
        `task:${r.id}`,
        r.title,
        line(task(r.id), r.status, when(r.created_at)),
        paragraphs(
          r.reason,
          r.parent_id && `Parent: task:${r.parent_id}`,
          team.length && `Participants: ${team.map((p) => p[1]).join(", ")}`,
        ),
        ...team.map((p) => p[0]),
        r.created_by,
      );
    },
  ],
  work: [
    `SELECT run_id,trajectory_id,agent,task_id,ended_at,outcome,
    substr(body,1,2401) body,substr(result,1,2401) result FROM work_returns
    WHERE run_id > (SELECT coalesce(max(id),0)-256 FROM coordination_runs)
    AND (length(trim(body)) OR result!='null') ORDER BY run_id DESC LIMIT 18`,
    (r) =>
      card(
        `run:${r.run_id}`,
        headline(r.body) || `Run #${r.run_id}`,
        line(r.agent, r.outcome, task(r.task_id), when(r.ended_at)),
        paragraphs(r.body, r.result !== "null" && r.result),
        r.trajectory_id,
      ),
  ],
  inbox: [
    `SELECT m.id,m.sender_id,m.task_id,m.is_request,m.created_at,coalesce(n.sender,a.name,p.person_name) name,
    substr(m.body,1,2401) body,(SELECT json_group_array(trajectory_id) FROM
    (SELECT trajectory_id FROM deliveries WHERE message_id=m.id LIMIT 16)) recipients
    FROM messages m LEFT JOIN trajectories a ON a.id=m.sender_id
    LEFT JOIN network_attribution n ON n.message_id=m.id LEFT JOIN message_people p ON p.message_id=m.id
    WHERE m.kind='message' ORDER BY m.id DESC LIMIT 18`,
    (r) =>
      card(
        `message:${r.id}`,
        line(r.name || "Human", r.is_request ? "Request" : "Message", `#${r.id}`),
        line(task(r.task_id), when(r.created_at)),
        r.body,
        r.sender_id,
        ...JSON.parse(r.recipients),
      ),
  ],
  decisions: [
    `SELECT id,revision,status,requester_id,requester,task_id,created_at,
    substr(json_extract(spec,'$.title'),1,201) title,
    substr(json_extract(spec,'$.description'),1,2401) description
    FROM decisions ORDER BY status='pending' DESC,id DESC LIMIT 20`,
    (r) =>
      card(
        `decision:${r.id}@${r.revision}`,
        r.title,
        line(r.status, r.requester, task(r.task_id), when(r.created_at)),
        r.description || "Open the original decision for details.",
        r.requester_id,
      ),
  ],
  // No command text or output on a room display. Even argv can contain secrets.
  commands: [
    `SELECT c.id,c.trajectory_id,t.name,c.state,c.queued_at,c.ended_at,c.exit_code,c.background,c.load
    FROM commands c LEFT JOIN trajectories t ON t.id=c.trajectory_id
    ORDER BY c.id DESC LIMIT 16`,
    (r) =>
      reading(
        `command:${r.id}`,
        line(r.name, `#${r.id}`),
        line(r.state, r.exit_code !== null && `Exit ${r.exit_code}`),
        paragraphs(
          line(r.background ? "Background" : "Foreground", `Load ${r.load}`),
          `Queued: ${when(r.queued_at)}`,
          r.ended_at && `Ended: ${when(r.ended_at)}`,
        ),
        r.trajectory_id,
      ),
  ],
  usage: [
    `SELECT a.id,a.name,a.state,u.responses,u.input_tokens,u.output_tokens,u.cost
    FROM trajectories a JOIN usage_totals u ON a.id=u.trajectory_id
    WHERE a.retired_at IS NULL AND u.responses>0
    ORDER BY a.state='running' DESC,u.cost DESC,a.id LIMIT 24`,
    (r) => ({
      cost: r.cost,
      ...reading(
        `usage:${r.id}`,
        r.name,
        line(r.state, `$${r.cost.toFixed(3)} recorded`),
        paragraphs(
          "Lifetime totals for this agent.",
          `${integer(r.responses)} responses\n${integer(r.input_tokens)} input tokens\n${integer(r.output_tokens)} output tokens`,
        ),
        r.id,
      ),
    }),
  ],
  services: [
    `SELECT id,name,state,owner_id,owner,task_id,command_id,revision FROM extensions
    WHERE kind='service' ORDER BY found_at DESC LIMIT 20`,
    (r) => ({
      state: r.state,
      ...reading(
        `service:${r.id}`,
        r.name,
        line(r.state, r.owner, task(r.task_id)),
        paragraphs(r.command_id && `Latest command: #${r.command_id}`, r.revision),
        r.owner_id,
      ),
    }),
  ],
  hosts: [
    `SELECT id,hostname,started_at,bash_reserved,bash_total,bash_queued FROM hosts WHERE stopped_at IS NULL
    UNION ALL SELECT DISTINCT host,json_extract(peer,'$.host'),NULL,NULL,NULL,NULL FROM network_known_peer LIMIT 20`,
    (r) =>
      r.started_at
        ? {
            capacity: { used: r.bash_reserved, total: r.bash_total, queued: r.bash_queued },
            ...reading(
              `host:${r.id}`,
              r.hostname,
              `Local host · ${r.bash_reserved}/${r.bash_total ?? "—"} · ${r.bash_queued} queued`,
              paragraphs(
                `Started: ${when(r.started_at)}`,
                `Bash capacity: ${r.bash_reserved} of ${r.bash_total ?? "unknown"} reserved · ${r.bash_queued} queued`,
              ),
            ),
          }
        : reading(`peer:${r.id}`, r.hostname, "Known peer", "Remembered address. Current connection not checked."),
  ],
};

const stacks = {
  observations: [
    `SELECT o.id,o.subject,o.author_id,o.focused_task_id,o.created_at,a.name,
    substr(o.body,1,2401) body FROM observations o LEFT JOIN trajectories a ON a.id=o.author_id
    ORDER BY o.id DESC LIMIT 20`,
    (r) =>
      card(
        `observation:${r.id}`,
        r.subject || headline(r.body),
        line(r.name, task(r.focused_task_id), when(r.created_at)),
        r.body,
        r.author_id,
      ),
  ],
  // Include previous papers for side-by-side comparison. Exact
  // editions cannot change, so don't transfer the manuscripts every minute.
  ideas: [
    `WITH heads AS MATERIALIZED (
    SELECT s.key,s.revision FROM state_current s
    WHERE s.scope='workspace' AND s.key GLOB 'ideas/*' AND substr(s.key,7) REGEXP '^[a-z0-9][a-z0-9-]{0,79}$'
    AND NOT EXISTS (SELECT 1 FROM state_current WHERE scope='workspace' AND key='idea-archive/'||substr(s.key,7) AND value='true')
    ORDER BY s.revision DESC LIMIT 20),
    earlier AS (SELECT (SELECT max(id) FROM state_events WHERE scope='workspace' AND key=h.key AND id<h.revision) revision
    FROM heads h ORDER BY h.revision DESC LIMIT 8),
    editions AS (SELECT revision,0 prior FROM heads UNION ALL SELECT revision,1 FROM earlier)
    SELECT s.ref,s.changed_by,a.name,s.created_at,s.id revision,e.prior,
    substr(json_extract(s.value,'$.title'),1,201) title,substr(json_extract(s.value,'$.markdown'),1,32769) body
    FROM editions e JOIN state_events s ON s.id=e.revision LEFT JOIN trajectories a ON a.id=s.changed_by
    WHERE json_extract(s.value,'$.format')='idea/2' AND json_type(s.value,'$.markdown')='text'
    AND json_type(s.value,'$.title')='text' ORDER BY e.prior,s.id DESC`,
    (r) => ({
      ...card(
        r.ref,
        r.title,
        line(
          r.prior && "Earlier",
          `Edition ${r.revision}`,
          r.name,
          when(r.created_at),
          r.body.length > 32768 && "Excerpt",
        ),
        "",
        r.changed_by,
      ),
      body: clip(r.body, 32768),
    }),
    `SELECT max(id) revision FROM state_events WHERE scope='workspace' AND (key GLOB 'ideas/*' OR key GLOB 'idea-archive/*')`,
  ],
  direction: [
    `SELECT ref,changed_by,json_extract(value,'$.scope') scope,json_extract(value,'$.body.title') title,
    json_extract(value,'$.body.kind') kind,json_extract(value,'$.body.priority') priority,
    json_extract(value,'$.body.statement') statement,json_extract(value,'$.body.example') example,
    json_extract(value,'$.body.target') target,json_extract(value,'$.body.reasons[0].why') reason
    FROM state_events WHERE id IN (SELECT max(revision) FROM direction_editions WHERE lane='live' GROUP BY slug)
    AND NOT coalesce(json_extract(value,'$.retired'),0) ORDER BY priority,id DESC LIMIT 32`,
    (r) =>
      card(
        r.ref,
        r.title,
        line(r.kind, `Priority ${r.priority}`, r.scope),
        paragraphs(r.statement, r.reason, r.example, r.target),
        r.changed_by,
      ),
  ],
  archive: [
    `SELECT id,name,retired_at,created_at,substr(purpose,1,2401) purpose FROM trajectories
    WHERE retired_at IS NOT NULL ORDER BY retired_at DESC LIMIT 24`,
    (r) =>
      card(
        `agent:${r.id}`,
        r.name,
        `Retired ${when(r.retired_at)}`,
        paragraphs(`Joined ${when(r.created_at)}`, r.purpose),
        r.id,
      ),
  ],
  artifacts: [
    `SELECT l.to_ref,l.from_ref,l.to_key,l.relation,substr(l.note,1,2401) note,l.author_id,l.created_at
    FROM links l WHERE l.to_kind='file' AND l.to_ref GLOB 'file:/*' AND l.to_ref NOT REGEXP '[[:space:]]'
    AND l.id IN (SELECT max(id) FROM links WHERE to_kind='file' GROUP BY to_ref)
    ORDER BY l.id DESC LIMIT 20`,
    (r) =>
      card(
        r.to_ref,
        r.to_key.split("/").at(-1),
        line(r.relation, when(r.created_at)),
        paragraphs(r.from_ref, r.note, r.to_ref),
        r.author_id,
      ),
  ],
  apps: [
    `SELECT f.name,f.path,f.revision,f.owner_id,f.task_id,f.state,a.name owner
    FROM extension_files f LEFT JOIN trajectories a ON a.id=f.owner_id
    WHERE f.kind='view' AND f.state='live' ORDER BY f.found_at DESC LIMIT 32`,
    (r) =>
      card(
        `view:${r.path}`,
        r.name.replace(/\.(html|json)$/i, ""),
        line(r.owner, task(r.task_id)),
        paragraphs(r.path, `Observed revision: ${r.revision}`, "Opens the current app."),
        r.owner_id,
      ),
  ],
};

export function records(onChange) {
  const previous = new Map(),
    errors = {};
  const pi = window.applePi;
  if (!pi?.sql) {
    for (const key of Object.keys({ ...desks, ...stacks })) errors[key] = "Outside Apple Pi";
    onChange({ errors });
    return;
  }
  async function refresh(key, [query, make, watermark], patch) {
    try {
      const revision = watermark ? (await pi.sql(watermark))[0].revision : undefined;
      if (watermark && previous.get(key) === revision) {
        delete errors[key];
        return;
      }
      const cards = (await pi.sql(query)).map((row) => ({ kind: key, ...make(row) }));
      const fingerprint = watermark ? revision : JSON.stringify(cards);
      if (previous.get(key) !== fingerprint) patch[key] = cards;
      previous.set(key, fingerprint);
      delete errors[key];
    } catch {
      errors[key] = previous.has(key) ? "Live read failed · showing last snapshot" : "Live read unavailable";
    }
  }
  let nextLibrary = 0;
  async function poll() {
    const patch = {},
      before = JSON.stringify(errors);
    const now = performance.now();
    const shelves = now < nextLibrary ? desks : { ...desks, ...stacks };
    if (now >= nextLibrary) nextLibrary = now + 60000;
    for (const [key, source] of Object.entries(shelves)) await refresh(key, source, patch);
    if (Object.keys(patch).length || JSON.stringify(errors) !== before) onChange({ ...patch, errors: { ...errors } });
  }
  async function loop() {
    if (document.hidden) {
      document.addEventListener("visibilitychange", loop, { once: true });
      return;
    }
    await poll();
    setTimeout(loop, 12000);
  }
  void loop();
}
