// Direct local deliveries only. Neither a shared task nor adjacent spans imply
// a handoff. The recipient's actual transcript row is the navigation anchor.
const limit = 768;
// Nucleus needs metadata only. Time searches the same bounded previews it shows,
// never an unbounded thread, attachments, or undelivered mail.
function sample(previews: boolean) {
  return `WITH mail AS MATERIALIZED (
  SELECT message_id,trajectory_id,reason,entry_id FROM deliveries
  WHERE message_id<=(SELECT id FROM messages WHERE created_at<=?2 ORDER BY id DESC LIMIT 1)
  ORDER BY message_id DESC LIMIT ${limit + 1}
)
SELECT m.id,m.sender_id,d.trajectory_id,m.created_at,t.at,d.entry_id${previews ? ",substr(m.body,1,600)" : ""}
  FROM mail d JOIN messages m ON m.id=d.message_id
  JOIN entries e ON e.trajectory_id=d.trajectory_id AND e.id=d.entry_id
  JOIN entry_times t ON t.trajectory_id=e.trajectory_id AND t.seq=e.seq
  WHERE m.kind='message' AND d.reason IN ('to','responder') AND t.at BETWEEN ?1 AND ?2
    AND m.sender_id IS NOT NULL AND m.sender_id<>d.trajectory_id
    AND NOT EXISTS (SELECT 1 FROM network_attribution WHERE message_id=m.id)
UNION ALL
SELECT NULL,NULL,NULL,created_at,NULL,NULL${previews ? ",NULL" : ""} FROM messages
  WHERE id=(SELECT min(message_id) FROM mail) AND created_at>=?1 AND (SELECT count(*) FROM mail)>${limit}`;
}
export const sql = sample(false);
export const timeSample = sample(true);
