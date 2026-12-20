import assert from "node:assert/strict";
import { test } from "node:test";
import { roomInviteLimit } from "../src/core/code-room.ts";
import type { NetworkDirectory, Peer } from "../src/core/network.ts";
import { invitationList } from "../src/ui/code-room-selection.ts";

const peer = (id: string): Peer => ({ id, host: `box-${id}`, user: "dev", owner: "Sam" });
const [self, invited, first, second] = [peer("self"), peer("invited"), peer("first"), peer("second")] as const;
const directory: NetworkDirectory = {
  online: true,
  self,
  agents: [],
  peers: [
    ...[self, invited, first, second].map((p) => ({ ...p, online: true, agents: [] })),
    { ...peer("offline"), online: false, agents: [] },
    { ...peer("unavailable"), online: true, available: false, agents: [] },
  ],
};

test("invitation search matches owners, machine names and IDs without losing hidden selections", () => {
  const search = (query: string) => invitationList(directory, [invited], [first, second], query);
  assert.deepEqual(search(" saM ").matches, [first, second]);
  assert.deepEqual(search("DEV@box-F").matches, [first]);
  assert.deepEqual(search("second"), { matches: [second], stale: [], total: 2, limit: roomInviteLimit - 1 });
  assert.deepEqual(search("missing").matches, []);
});

test("directory changes cannot redirect a selected invitation to a machine with a new identity", () => {
  const renamed = { ...first, owner: "Other" };
  const users = [renamed, second];
  const list = invitationList(directory, [], users, "");
  assert.deepEqual(list.stale, [renamed]);
  assert.deepEqual(list.matches, [invited, first, second]);
  const offline = invitationList({ ...directory, online: false }, [], users, "");
  assert.deepEqual(offline.stale, users);
  assert.deepEqual(offline.matches, []);
});

test("the selection limit accounts for all outstanding invites, even to offline machines", () => {
  const existing = Array.from({ length: roomInviteLimit }, (_, i) => peer(`previous-${i}`));
  assert.equal(invitationList(directory, existing, [], "").limit, 0);
  assert.equal(invitationList(directory, existing.slice(1), [], "").limit, 1);
});
