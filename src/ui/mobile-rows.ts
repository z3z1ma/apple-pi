import { useContext, useMemo } from "react";
import { readable } from "../core/network.ts";
import type { HostState, TrajectoryInfo } from "./api.ts";
import type { Need, Tiers } from "./attention.ts";
import { Live, primaryAgents } from "./facts.ts";
import { useOwnerIssues, useOwners } from "./owner-snapshots.tsx";
import { useDirectory } from "./remote-directory.tsx";
import { machines } from "./remote-rail.tsx";
import { paths } from "./route.ts";

export type Conversation = {
  key: string;
  path: string;
  peer?: string;
  machine: string;
  name: string;
  id: string;
  markId: string;
  cwd?: string | undefined;
  record?: TrajectoryInfo | undefined;
  state?: HostState | undefined;
  unread: number;
  needs: boolean;
  pinned: boolean;
  archived: boolean;
  live: boolean;
  shared?: "readable" | "contact";
  hint?: string | undefined;
};

// Use the rail's machine projection: an owned snapshot supersedes the directory,
// whereas a collaborator never supplies private records or personal receipts.
function remoteRows(host: ReturnType<typeof machines>[number]): Conversation[] {
  return host.agents.map((a) => {
    const key = `${host.id}/${a.id}`;
    return {
      key,
      path: paths.remote(key),
      peer: host.id,
      machine: host.shortName,
      name: a.name,
      id: a.id,
      markId: host.owned ? a.id : key,
      cwd: a.cwd,
      state: host.state,
      record: a.record,
      unread: a.unread ?? 0,
      needs: !!a.needs,
      pinned: !!a.pinned,
      archived: !!a.hidden,
      live: host.live,
      hint: a.focus || a.claim?.text,
      ...(!host.owned && { shared: readable(a.visibility) ? "readable" : "contact" }),
    };
  });
}

// A command or a heartbeat is not a conversation. In particular, do not use
// last_entry_at or the directory's activeAt to promote a busy agent.
const recent = ({ record }: Conversation) => Date.parse(record?.last_text_at ?? record?.created_at ?? "") || 0;

export function useMobileRows(state: HostState, tiers: Tiers, needs: Need[]) {
  const live = useContext(Live);
  const owners = useOwners();
  const issues = useOwnerIssues();
  const { data, error } = useDirectory();
  return useMemo(() => {
    const asking = new Set(needs.map((n) => n.who));
    const rows: Conversation[] = primaryAgents(state).map((t) => ({
      key: t.id,
      path: paths.trajectory(t.name),
      machine: state.host.hostname,
      name: t.name,
      id: t.id,
      markId: t.id,
      cwd: t.cwd,
      state,
      record: t,
      unread: tiers.unseen.get(t.name) ?? 0,
      needs: asking.has(t.name),
      pinned: !!t.pinned,
      archived: tiers.done.has(t.name),
      live,
    }));
    return rows
      .concat(machines(data, !!error, owners, issues).flatMap(remoteRows))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || recent(b) - recent(a) || a.key.localeCompare(b.key));
  }, [state, tiers, needs, live, data, error, owners, issues]);
}

export type ConversationFilter = "all" | "unread" | "needs";
export function inScope(row: Conversation, filter: ConversationFilter) {
  if (filter === "unread" && !row.unread) return false;
  if (filter === "needs" && !row.needs) return false;
  return true;
}
export function matchesConversation(row: Conversation, query: string, filter: ConversationFilter) {
  if (!inScope(row, filter)) return false;
  if (!query.trim()) return !row.archived;
  const fields = [row.name, row.machine, row.peer ?? "local", row.cwd, row.record?.purpose, row.hint];
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => {
      const taskNumber = /^#\d+$/.test(word);
      if (!taskNumber && fields.some((f) => f?.toLowerCase().includes(word))) return true;
      return row.state?.tasks.some(
        (task) =>
          (taskNumber ? `#${task.id}` === word : task.title.toLowerCase().includes(word)) &&
          task.participants.some((p) => p.id === row.id),
      );
    });
}
