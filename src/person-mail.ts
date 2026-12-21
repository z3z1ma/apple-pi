import type { DatabaseSync } from "node:sqlite";
import type { HumanMail, Person } from "./browser-contract.ts";
import { currentPerson } from "./people.ts";

// Person IDs are not trajectory IDs. Preserve the label at the time of writing, including
// after roster changes. No row for an old human message means an anonymous author.
export const personMailSchema = `
CREATE TABLE IF NOT EXISTS message_people (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id),
  person_id TEXT,
  person_name TEXT,
  responder_person_id TEXT
);
CREATE TABLE IF NOT EXISTS human_mail_addresses (
  message_id INTEGER NOT NULL REFERENCES message_people(message_id),
  address TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('to','sent')),
  PRIMARY KEY (message_id, direction, address)
);
CREATE INDEX IF NOT EXISTS human_mail ON human_mail_addresses(address,direction,message_id);
CREATE TABLE IF NOT EXISTS request_passes (
  message_id INTEGER PRIMARY KEY REFERENCES request_dismissals(message_id),
  person_id TEXT NOT NULL,
  person_name TEXT NOT NULL
);
`;

export function requirePerson(people: Person[], address: string) {
  const person = people.find(({ id }) => `person:${id}` === address);
  if (!person) throw new Error(`Unknown person address ${address}.`);
  return person;
}

export interface MailPeople {
  person_id?: string | null;
  person_name?: string | null;
  responder_person_id?: string | null;
}

// A state snapshot is shared. Take an independently bounded recent window for each
// address, including the shared inbox and sent notes, before merging by message ID.
export function personMail(db: DatabaseSync, people: Person[]) {
  const addresses = ["human", ...people.map((person) => `person:${person.id}`)];
  function recentIds() {
    const query = db.prepare(`SELECT message_id FROM human_mail_addresses
      WHERE address=? AND direction=? ORDER BY message_id DESC LIMIT 200`);
    const ids = new Set<number>();
    for (const address of addresses) {
      for (const direction of ["to", "sent"]) {
        for (const row of query.all(address, direction)) ids.add(Number(row.message_id));
      }
    }
    return JSON.stringify([...ids]);
  }

  function recordAddresses(id: number, recipients: string[], person: Person | undefined) {
    if (!recipients.length) return;
    const add = db.prepare("INSERT INTO human_mail_addresses(message_id,address,direction) VALUES (?,?,?)");
    for (const address of recipients) add.run(id, address, "to");
    if (person) add.run(id, `person:${person.id}`, "sent");
  }

  return {
    validateAnswer(request: number, sender: string | null) {
      const row = db.prepare("SELECT responder_id FROM messages WHERE id=? AND is_request").get(request);
      if (!row) throw new Error(`Message ${request} is not a request.`);
      if (!sender || row.responder_id !== sender)
        throw new Error(`Only the named agent can answer request ${request}.`);
    },
    record(id: number, authoredByHuman: boolean, recipients: string[]) {
      const person = authoredByHuman ? currentPerson() : undefined;
      if (!person && !recipients.length) return;
      db.prepare("INSERT INTO message_people (message_id,person_id,person_name) VALUES (?,?,?)").run(
        id,
        person?.id ?? null,
        person?.name ?? null,
      );
      recordAddresses(id, recipients, person);
    },
    inbox: () =>
      db
        .prepare(`SELECT m.id, s.name AS sender, m.task_id, m.body, m.refs, m.created_at,
      p.person_id, p.person_name, p.responder_person_id,
      (SELECT json_group_array(address) FROM human_mail_addresses WHERE message_id=m.id AND direction='to') AS recipients, m.answers, m.is_request
      FROM message_people p JOIN messages m ON m.id=p.message_id LEFT JOIN trajectories s ON s.id=m.sender_id
      WHERE p.message_id IN (SELECT value FROM json_each(?)) ORDER BY p.message_id DESC`)
        .all(recentIds())
        .map((row) => ({ ...row, recipients: JSON.parse(row.recipients as string) })) as unknown as HumanMail[],
  };
}
