// A host that runs a long Bash call and queues a message, then waits to be killed with SIGKILL.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { queryReadOnly } from "../../src/store.ts";
import { scriptedProvider, startHost, until } from "../harness.ts";

const [stateDir, work] = process.argv.slice(2);
const command = `echo $$ > ${work}/job.pid; echo run >> ${work}/runs.txt; sleep 30`;
const { faux } = scriptedProvider({ Mira: [() => fauxAssistantMessage(fauxToolCall("bash", { command }))] });
const host = await startHost(stateDir, work, faux);
await host.send("Mira", "Run the job.");
await until(() => existsSync(join(work, "job.pid")), "the job");
await until(() => queryReadOnly(join(stateDir, "workspace.db"), "SELECT leader_start FROM commands").rows[0]?.[0], "the job's group to be recorded");
await host.send("Mira", "queued while busy");
writeFileSync(join(work, "ready"), "");
setInterval(() => {}, 1 << 30);
