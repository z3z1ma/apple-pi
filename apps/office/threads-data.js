import { graph, neighbors } from "./threads-data-edges.js";
import { candidates, matches, pages } from "./threads-data-pages.js";

// This same allowlist gates drops, exact search and both ends of every edge.
const number = "[1-9][0-9]{0,14}";
const address = new RegExp(
  `^((observation|run|message):${number}|decision:${number}@${number}|task:${number}(@${number})?|state:workspace/ideas/[a-z0-9][a-z0-9-]{0,79}@${number}|entry:[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-zA-Z0-9_-]{1,64})$`,
);
export function supportsThread(ref) {
  return typeof ref === "string" && address.test(ref);
}

const shelf = `WITH pins(ref) AS (${candidates}),${pages(address.source, false)},${matches(address.source)}`;
const exact = `WITH pins(ref) AS (VALUES(?1)),${pages(address.source, false)} SELECT * FROM cards`;
const board = `WITH ${graph},pins(ref) AS (SELECT ?1 UNION SELECT other FROM edges),${pages(address.source, true)},${neighbors}`;

function card(row, limit = 480) {
  const { kind, ref, subtitle, at, agent } = row;
  const text = Array.from(row.body ?? "");
  const body = text.slice(0, limit).join("");
  const title = Array.from(row.title || body.trim().split("\n", 1)[0] || ref);
  return {
    kind,
    ref,
    title: title.length > 160 ? title.slice(0, 159).join("") + "…" : title.join(""),
    subtitle,
    body,
    at,
    name: row.name ?? "",
    agents: agent ? [agent] : [],
    truncated: text.length > limit || Boolean(row.title && title.length > 160),
    unavailable: ["inbox", "entry"].includes(kind),
  };
}

function edge(row) {
  const { src: from, dst: to, edgeKind: kind, label, byName: by, linkRef } = row;
  return {
    id: linkRef || `${kind}|${from}|${to}`,
    from,
    to,
    kind,
    label: label.replace(/\s+/g, " ").trim(),
    card: card(row),
    by,
    linkRef,
  };
}

export async function starters(query = "") {
  const text = query.trim();
  if (text.length > 160 || text.includes("\0")) throw Error("Use up to 160 characters for a search.");
  const rows = await window.applePi.sql(supportsThread(text) ? exact : shelf, [text]);
  return {
    cards: rows.slice(0, 32).map((r) => card(r)),
    warning: rows.length > 32 && text ? "Showing 32 matches. Try a narrower search." : "",
  };
}

export async function inspect(ref) {
  if (!supportsThread(ref))
    throw Error("Choose a shared decision revision, field note, idea edition, return or task reference.");
  const [kind, rest] = ref.split(/:(.*)/);
  const [key] = rest.split("@");
  const [center, ...rows] = await window.applePi.sql(board, [ref, kind, kind === "entry" ? key.split("/")[1] : key]);
  if (center?.ref !== ref) throw Error("No shared record available at this exact address.");
  const warning =
    rows.length > 12 ? "Showing 12 recorded threads." : center.partial ? "Some connections are outside this view." : "";
  return { card: card(center, 12000), edges: rows.slice(0, 12).map(edge), warning };
}
