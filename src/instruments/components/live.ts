import { z } from "zod";
import type { ComponentDef } from "../catalog.ts";

const name = z.string().min(1);
const names = z.array(name).min(1).optional();

export const live = {
  Agent: {
    props: z.strictObject({ name, tail: z.boolean().optional() }),
    description:
      "One agent as the host sees it now, in a fixed frame: its mark with the live state ring, what it is doing, model, context and spend; with tail, the last words it wrote or its running command's output. A press opens its record. You name the agent; every fact is the host's.",
    example: { type: "Agent", props: { name: "Mira", tail: true } },
  },
  Agents: {
    props: z.strictObject({ names, startedBy: name.optional(), desks: z.boolean().optional() }),
    description:
      "Agents live, in creation order: the names given, or those startedBy started or forked, or else the agents on this view's task. One row each (state, words, model, context, spend), or with desks a grid of small Agent desks with their tails.",
    example: { type: "Agents", props: { startedBy: "Mira", desks: true } },
  },
  Entry: {
    props: z.strictObject({ ref: z.string().regex(/^entry:[^\s/]+\/[^\s/#]+$/, "entry:<agent>/<entry id>") }),
    description: "One entry of an agent's record, drawn as the record draws it, live while its call runs.",
    example: { type: "Entry", props: { ref: "entry:Mira/4f2a9c01" } },
  },
  Conversation: {
    props: z.strictObject({ agent: name, last: z.number().int().min(1).optional(), from: z.string().min(1).optional() }),
    description: "An agent's record as the record draws it, live: its last entries, or from the entry with id from on, or all of it; streaming text appears as it is written.",
    example: { type: "Conversation", props: { agent: "Mira", last: 6 } },
  },
  Messages: {
    props: z.strictObject({ between: names }),
    description: "This view's task thread, live, each request marked open or answered; with between, only messages from one of those agents to another of them.",
    example: { type: "Messages", props: { between: ["Mira", "Sol"] } },
  },
  Requests: {
    props: z.strictObject({ names }),
    description:
      "Open requests asked by or of the named agents (else the agents on this view's task): who asks whom, since when, the first line. A request to the human opens it in Needs You, where the human answers; one to an agent opens the asker's record.",
    example: { type: "Requests", props: {} },
  },
  Commands: {
    props: z.strictObject({ names }),
    description:
      "Commands queued or running now for the named agents (else the agents on this view's task): state, duration, load and the tail of a foreground command's output. A press opens the entry that called it. Stopping is the host's own control on the agent, not here.",
    example: { type: "Commands", props: { names: ["Mira", "Sol"] } },
  },
  Terminal: {
    props: z.strictObject({ id: z.string().min(1) }),
    description: "A host terminal's public screen, live and read only, at the terminal's own size; a private step shows hatched. It links to the terminal page, where the human can type.",
    example: { type: "Terminal", props: { id: "6c1e0b2a-0d8f-4a51-9e4b-1f2a3b4c5d6e" } },
  },
  Usage: {
    props: z.strictObject({ names }),
    description: "Spend and tokens of the named agents (else every agent) over the session: totals per agent and per model, and their spend over time.",
    example: { type: "Usage", props: {} },
  },
  Task: {
    props: z.strictObject({ id: z.number().int().optional() }),
    description: "A task live (else this view's task): goal, status, who is on it and in what state, open requests and choices, its views. A press opens the task.",
    example: { type: "Task", props: { id: 2 } },
  },
  Tasks: {
    props: z.strictObject({ ids: z.array(z.number().int()).min(1).optional() }),
    description: "Tasks as Task cards: the ids given, or else the tasks under this view's task.",
    example: { type: "Tasks", props: {} },
  },
  Lineage: {
    props: z.strictObject({ root: name }),
    description: "The origin tree under root, live: who started or forked whom, and at which entry. A press on an agent opens its record; on an entry, that entry.",
    example: { type: "Lineage", props: { root: "Mira" } },
  },
} satisfies Record<string, ComponentDef>;
