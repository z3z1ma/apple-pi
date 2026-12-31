// Take one snapshot per sitting. Seek in this agent's own mail, not the
// workspace feed. Keep a human note in reach even after a busy relay of
// agent messages. Adjacency does not prove that two messages were replies.
const mail = `WITH incoming AS (
  SELECT m.id FROM deliveries d CROSS JOIN messages m ON m.id=d.message_id
  WHERE d.trajectory_id=?1 AND d.reason IN ('to','responder') AND m.kind='message'
  ORDER BY d.message_id DESC LIMIT 3
), outgoing AS (
  SELECT m.id FROM messages m WHERE m.sender_id=?1 AND m.kind='message'
    AND (EXISTS (SELECT 1 FROM deliveries WHERE message_id=m.id AND reason IN ('to','responder'))
      OR EXISTS (SELECT 1 FROM human_mail_addresses WHERE message_id=m.id AND direction='to'))
  ORDER BY m.created_at DESC,m.id DESC LIMIT 3
), personal AS (
  SELECT m.id FROM deliveries d CROSS JOIN messages m ON m.id=d.message_id
  WHERE d.trajectory_id=?1 AND d.reason IN ('to','responder') AND m.kind='message' AND m.sender_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM network_attribution WHERE message_id=m.id)
  ORDER BY d.message_id DESC LIMIT 1
), selected AS (SELECT id FROM incoming UNION SELECT id FROM outgoing UNION SELECT id FROM personal)
SELECT 'message:'||m.id ref,m.id seq,m.created_at at,substr(m.body,1,4096) body,
  length(m.body)>4096 OR instr(m.body,char(0))>0 excerpt,json_array_length(m.attachments) files,
  coalesce('Network · '||n.sender,a.name,'Human · '||p.person_name,'Human') sender,
  (SELECT json_group_array(label) FROM (
    SELECT t.name label FROM deliveries d CROSS JOIN trajectories t ON t.id=d.trajectory_id
    WHERE d.message_id=m.id AND d.reason IN ('to','responder')
    UNION ALL SELECT address FROM human_mail_addresses WHERE message_id=m.id AND direction='to' LIMIT 4)) audience
FROM selected s CROSS JOIN messages m ON m.id=s.id
LEFT JOIN trajectories a ON a.id=m.sender_id LEFT JOIN network_attribution n ON n.message_id=m.id
LEFT JOIN message_people p ON p.message_id=m.id
UNION ALL SELECT * FROM (
  SELECT 'run:'||run_id,run_id,ended_at,substr(body,1,4096),length(body)>4096 OR instr(body,char(0))>0,NULL,agent,NULL
  FROM work_returns WHERE trajectory_id=?1 AND outcome='suspended' AND authored AND body!=''
  ORDER BY run_id DESC LIMIT 1)
ORDER BY at DESC,seq DESC`;

export async function correspondence(id) {
  const rows = await window.applePi.sql(mail, [id]);
  return rows.map((row) => {
    const people = JSON.parse(row.audience ?? "[]");
    const to = people.length > 3 ? `${people.slice(0, 3).join(", ")} + more` : people.join(", ");
    return { ...row, title: to ? `${row.sender} → ${to}` : `${row.sender} · Chat reply` };
  });
}

// The host composer addresses by name; a retired name may be reused. Never
// resolve a reviewed recipient by name alone. Closing or unfolding the sheet
// during the read disconnects this specific review, even on reopening it.
export async function handoff(api, sheet, { person, text, refs }) {
  const { trajectories } = await window.applePi.state();
  if (document.hidden || !sheet.isConnected || sheet.closest("[hidden],[inert]")) return false;
  const live = trajectories.find((p) => p.id === person.id && !p.retired_at);
  if (!person.name || live?.name !== person.name || api.getPeople().get(person.id)?.name !== person.name)
    throw Error("Address changed");
  window.applePi.draft(text, { to: [person.name], refs });
  return true;
}
