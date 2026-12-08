import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { scriptedProvider, startHost, tempDir } from "./harness.ts";

const FINISHED = 100_000;

test("a hundred thousand finished commands cost nothing: a bash call's bookkeeping, a state build and the Time window do the same work as on an empty table", async (t) => {
  const stateDir = tempDir("apple-pi-state-");
  const host = await startHost(stateDir, tempDir("apple-pi-work-"), scriptedProvider({}).faux);
  try {
    const { store } = host;
    const hostId = host.state().host.id;
    const agent = (name: string) => {
      const id = randomUUID();
      store.addTrajectory(
        { id, name, started_by: null, cwd: host.cwd },
        { base_seq: -1, messages: [], origin: "start", note: null },
      );
      return id;
    };
    // Each measure is one fresh agent's bash calls, read back in a Time window that starts with them.
    const perRound = (name: string) => {
      const id = agent(name);
      const dir = join(host.agentsRoot, id, "commands");
      const from = Date.now();
      const round = (seq: number) => {
        const callId = `${name}-${seq}`;
        const command = store.addCommand({
          trajectory_id: id,
          host_id: hostId,
          call_id: callId,
          command: "true",
          background: false,
          steer_lines: false,
          load: 1,
          expect: "success",
          dir,
        });
        store.startCommand(command.id);
        store.endCommand(command.id, "exited", 1, true);
        const timestamp = new Date().toISOString();
        store.addEntry(id, seq, {
          type: "message",
          id: randomUUID(),
          parentId: null,
          timestamp,
          message: {
            role: "toolResult",
            toolCallId: callId,
            toolName: "bash",
            content: [{ type: "text", text: "" }],
            isError: true,
            timestamp: Date.now(),
          },
        } as never);
        store.ran(callId);
        store.viewCommand({
          trajectory_id: id,
          host_id: hostId,
          call_id: `view:${name}.json#rows`,
          command: "true",
          args: [],
          dir,
        });
        store.commands(id);
        host.state();
        store.score({ from, to: Date.now() }, 200, 8);
      };
      for (let seq = 0; seq < 20; seq++) round(seq);
      const started = performance.now();
      for (let seq = 20; seq < 220; seq++) round(seq);
      return (performance.now() - started) / 200;
    };

    const empty = perRound("Before");
    const db = new DatabaseSync(join(stateDir, "workspace.db"));
    db.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?), at(i, t) AS (SELECT i, strftime('%Y-%m-%dT%H:%M:%fZ', ? + i * 10, 'unixepoch') FROM n)
       INSERT INTO commands (trajectory_id, host_id, call_id, command, background, steer_lines, load, state, exit_code, stdout_path, stderr_path, queued_at, started_at, ended_at)
       SELECT ?, ?, 'seed-' || i, 'make', 0, 0, 1, 'exited', 0, '', '', t, t, t FROM at`,
    ).run(FINISHED, Date.now() / 1000 - 40 * 86_400, agent("Seed"), hostId);
    db.close();
    const full = perRound("After");

    // Measured on the development Mac under a busy test suite: 1.33-1.38 ms per round at none and 1.45 ms at 100,000 finished
    // commands; 26.7 ms at 100,000 without the commands indexes. The bound allows three times the time at none.
    t.diagnostic(
      `${empty.toFixed(3)} ms per bash call round with no finished commands, ${full.toFixed(3)} ms with ${FINISHED}`,
    );
    assert.ok(
      full < empty * 3,
      `a round took ${full.toFixed(3)} ms at ${FINISHED} finished commands and ${empty.toFixed(3)} ms at none`,
    );
  } finally {
    await host.stop();
  }
});
