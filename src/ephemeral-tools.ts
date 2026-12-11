import { randomUUID } from "node:crypto";
import { createBashTool, createLocalBashOperations, createReadOnlyTools } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { createReader } from "./reader.ts";
import type { EphemeralBranch } from "./core/ephemeral.ts";
import { endMarked, HOST_MARKER } from "./shell.ts";
import type { Store } from "./store.ts";

const BRANCH_MARKER = "APPLE_PI_EPHEMERAL";
type Tool = ReturnType<typeof createReadOnlyTools>[number];
export interface EphemeralToolServices {
  hostId: string;
  reserve: (signal: AbortSignal) => Promise<() => void>;
  read: ReturnType<typeof createReader>["query"];
  store: Store;
}

/** Real SDK shell, with host admission and process ownership independent of any agent or agent token. */
function branchShell(cwd: string, services: EphemeralToolServices) {
  const marker = randomUUID();
  const local = createLocalBashOperations();
  return createBashTool(cwd, {
    exposeSessionEnvironment: false,
    spawnHook: ({ command, cwd, env }) => ({
      command,
      cwd,
      env: {
        ...Object.fromEntries(
          Object.entries(env).filter(([key]) => !key.startsWith("APPLE_PI_") && !key.startsWith("PI_SESSION_")),
        ),
        [HOST_MARKER]: services.hostId,
        [BRANCH_MARKER]: marker,
      },
    }),
    operations: {
      async exec(command, cwd, options) {
        const signal = options.signal ?? new AbortController().signal;
        const release = await services.reserve(signal);
        try {
          return await local.exec(command, cwd, { ...options, timeout: Math.min(options.timeout ?? 60, 60) });
        } finally {
          try {
            await endMarked(BRANCH_MARKER, marker);
          } finally {
            release();
          }
        }
      },
    },
  });
}

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  details: undefined,
});

export function explorationTools(branch: EphemeralBranch, cwd: string, services: EphemeralToolServices): Tool[] {
  return [
    ...createReadOnlyTools(cwd),
    branchShell(cwd, services),
    {
      name: "introspect",
      label: "introspect",
      description:
        "Read-only SQL query of the current recorded host evidence, including entries, messages, links and other records. Use positional params. This is a current read, not the historical cut itself.",
      parameters: Type.Object({
        query: Type.String(),
        params: Type.Optional(Type.Array(Type.Union([Type.String(), Type.Number(), Type.Null()]))),
      }),
      async execute(_id, { query, params = [] }, signal) {
        return text(await services.read(query, params, signal, true));
      },
    },
    {
      name: "read_entry",
      label: "read entry",
      description:
        "Read an exact retained transcript entry by its entry ID, optionally specifying a trajectory's immutable ID or current name. Defaults to the source trajectory. Useful for entry references.",
      parameters: Type.Object({ entry: Type.String(), sourceId: Type.Optional(Type.String()) }),
      async execute(_id, { entry, sourceId = branch.sourceId }) {
        const agent = services.store.record(sourceId);
        if (!agent) throw new Error("No such source trajectory.");
        const item = services.store.entries(agent.id).find((row) => row.entry.id === entry);
        if (!item) throw new Error("No such retained entry.");
        return text(item);
      },
    },
    {
      name: "ephemeral_get",
      label: "read ephemeral answer",
      description: "Read a retained ephemeral question or answer by its numeric reference ID.",
      parameters: Type.Object({ id: Type.Integer({ minimum: 1 }) }),
      async execute(_id, { id }) {
        return text(services.store.ephemeral.get(id));
      },
    },
  ];
}
