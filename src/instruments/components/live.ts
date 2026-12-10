import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const name = z.string().min(1);
const names = z.array(name).min(1).optional();
const who = z.union([z.array(name).min(1), z.literal("all")]).optional();

export const live = {
  Agent: {
    props: z.strictObject({ name, tail: z.boolean().optional() }),
    description:
      "One agent's desk, live: mark and state, what it does, model, context and spend; with tail, its last words or running output. A press opens its record.",
    example: { type: "Agent", props: { name: "Mira", tail: true } },
  },
  Agents: {
    props: z.strictObject({
      names: who,
      startedBy: name.optional(),
      group: z.enum(["origin", "state", "task"]).optional(),
      filter: z.enum(["all", "asks", "failed", "works", "interrupted", "settled"]).optional(),
      density: z.enum(["rows", "desks", "marks"]).optional(),
      selected: z.string().optional(),
    }),
    description:
      'Agents live, in creation order: names ("all" for every agent), or those startedBy started, else the agents on this view\'s task. group heads each origin tree, state or task with a count and spend. Grouped by state, an agent keeps its place while the human looks; heads count the agents in that state now. filter keeps one state; density is rows (default), desks with tails, or marks. A press opens the record, or with selected bound sets it to the name.',
    example: {
      type: "Agents",
      props: { names: "all", group: "state", filter: { $state: "/filter" }, selected: { $bindState: "/agent" } },
    },
  },
  Entry: {
    props: z.strictObject({ ref: z.string().regex(/^entry:[^\s/]+\/[^\s/#]+$/, "entry:<agent>/<entry id>") }),
    description: "One entry of an agent's record, drawn as the record draws it, live while its call runs.",
    example: { type: "Entry", props: { ref: "entry:Mira/4f2a9c01" } },
  },
  Conversation: {
    props: z.strictObject({
      agent: name,
      last: z.number().int().min(1).optional(),
      from: z.string().min(1).optional(),
    }),
    description:
      "An agent's record as the record draws it, live: its last entries, or from the entry with id from on, or all of it.",
    example: { type: "Conversation", props: { agent: "Mira", last: 6 } },
  },
  Messages: {
    props: z.strictObject({ between: names, from: name.optional(), last: z.number().int().min(1).optional() }),
    description:
      "This view's task thread, live, requests marked open or answered: only those from one agent, or between some, or the last few.",
    example: { type: "Messages", props: { between: ["Mira", "Sol"], last: 8 } },
  },
  Requests: {
    props: z.strictObject({ names: who }),
    description:
      "Open requests and structured decisions asked by or of the agents (else those on this view's task): who asks whom, since when, the question. A press opens it in Needs You, or the entry it was sent in.",
    example: { type: "Requests", props: { names: "all" } },
  },
  Commands: {
    props: z.strictObject({ names: who }),
    description:
      "Commands queued or running for the agents (else those on this view's task): state, duration, load, output tail. A press opens the entry that called it.",
    example: { type: "Commands", props: { names: ["Mira", "Sol"] } },
  },
  Terminal: {
    props: z.strictObject({ id: z.string().min(1) }),
    description:
      "A host terminal's public screen, live and read only, scaled to the frame; hatched while a human holds it. It opens the terminal page.",
    example: { type: "Terminal", props: { id: "6c1e0b2a" } },
  },
  Usage: {
    props: z.strictObject({ names }),
    description: "Spend and tokens of the named agents (else every agent): totals, per agent, per model, over time.",
    example: { type: "Usage", props: {} },
  },
  Task: {
    props: z.strictObject({ id: z.number().int().optional() }),
    description:
      "A task live (else this view's task): title, status, who is on it, open requests, structured decisions and choices, its views.",
    example: { type: "Task", props: { id: 2 } },
  },
  Tasks: {
    props: z.strictObject({ ids: z.array(z.number().int()).min(1).optional() }),
    description: "Task cards: the ids given, or the tasks under this view's task.",
    example: { type: "Tasks", props: {} },
  },
  Score: {
    props: z.strictObject({ names: who, startedBy: name.optional() }),
    description:
      'The score for some agents, live: a lane each over the session with waits, failures, checkpoints and messages. names ("all" for every agent), or those startedBy started, else the agents on this view\'s task. A click opens the entry.',
    example: { type: "Score", props: { startedBy: "Mira" } },
  },
  Lineage: {
    props: z.strictObject({ root: name }),
    description:
      "The origin tree under root, live, one row per agent: who started or forked it at which entry. A press opens the agent or the entry.",
    example: { type: "Lineage", props: { root: "Mira" } },
  },
} satisfies Record<string, ComponentDef>;
