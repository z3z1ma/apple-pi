// A host that runs a monitor and a long Bash call, queues a message and starts a job in a terminal, then waits to be killed with SIGKILL.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { scriptedProvider, send, startHost, until } from "../harness.ts";

const [stateDir, work] = process.argv.slice(2);
if (!stateDir || !work) throw new Error("Expected state and workspace directories");
const command = `perl -e 'use POSIX; setsid(); exec @ARGV' sleep 31 & echo $! > ${work}/escaped.pid; echo $$ > ${work}/job.pid; echo run >> ${work}/runs.txt; sleep 30`;
const watcher = `echo $$ > ${work}/bg-watcher.pid; sleep 33`;
const { faux } = scriptedProvider({
  Mira: [() => fauxAssistantMessage(fauxToolCall("monitor", { command: watcher })), () => fauxAssistantMessage(fauxToolCall("bash", { command }))],
});
const host = await startHost(stateDir, work, faux);
await send(host, "Mira", "Run the job.");
await until(() => existsSync(join(work, "job.pid")), "the job");
await send(host, "Mira", "queued while busy");
const terminal = await host.terminals.openForHuman("view");
await host.terminals.humanAction(terminal, "view", "input", { data: `nohup sleep 32 > /dev/null 2>&1 & echo $! > ${work}/terminal-job.pid\r` });
await until(() => existsSync(join(work, "terminal-job.pid")), "the terminal's job");
writeFileSync(join(work, "ready"), "");
setInterval(() => {}, 1 << 30);
