import { randomBytes, randomUUID } from "node:crypto";
import type { BrowserSession, Person } from "./browser-contract.ts";
import { operationPath } from "./core/operation-names.ts";
import { refuse } from "./server-http.ts";

const secret = () => randomBytes(32).toString("base64url");
const lifetime = 15 * 60_000;

// One registry per listening server. Closing it revokes all credentials and drops every live stream.
export function browserAccess(people: Person[]) {
  type Grant = { person: Person; cwd: string; desktop: boolean; origin: string };
  const codes = new Map<string, Grant & { expires: number }>();
  const sessions = new Map<string, { session: BrowserSession; origin: string }>();
  const desktops = new WeakSet<BrowserSession>();
  function issue(cwd: string, personId: string, desktop: boolean, origin: string) {
    const person = people.find((p) => p.id === personId);
    if (!person) throw new Error(`Unknown person: ${personId}`);
    if (desktop && person.id !== "solo") throw new Error("Desktop requires solo mode.");
    const now = Date.now();
    for (const [key, grant] of codes) if (grant.expires <= now) codes.delete(key);
    const code = secret();
    codes.set(code, { person, cwd, desktop, origin, expires: now + lifetime });
    return code;
  }
  function exchange(code: unknown, origin: string) {
    const grant = typeof code === "string" ? codes.get(code) : undefined;
    if (typeof code === "string") codes.delete(code);
    if (!grant || grant.origin !== origin || grant.expires <= Date.now())
      return refuse(401, "This launch code is expired, used or unknown; request a new link from the host.");
    const token = secret();
    const session = { person: grant.person, people, cwd: grant.cwd, sessionId: randomUUID() };
    sessions.set(token, { session, origin });
    if (grant.desktop) desktops.add(session);
    return { token, session };
  }
  return {
    issue,
    exchange,
    lookup(token: string, origin: string) {
      const entry = sessions.get(token);
      return entry?.origin === origin ? entry.session : undefined;
    },
    desktop: (session: BrowserSession) => desktops.has(session),
  };
}

// Opt in, never out: a new route, a new operation, and an agent-installed script are owner-only
// until deliberately reviewed. Agent tokens have their own, separate operation-level policy.
const sharedReads = [
  /^\/api\/canvases(?:\/[a-zA-Z0-9_-]{1,80})?$/,
  /^\/api\/(session|state|events|mentions|models|usage|score|timeline)$/,
  /^\/api\/timeline\/(exchange|compare\/\d+\/\d+)$/,
  /^\/api\/trajectories\/[^/]+(?:\/(profile|turn|entry-mentions|entries|decision-anchors|replies|edits|inferences|commands|script-calls))?$/,
  /^\/api\/tasks\/\d+(?:\/(messages|links))?$/,
  /^\/api\/decisions(?:\/(elicitation|consultation)\/\d+)?$/,
  /^\/api\/returns(?:\/(?:summary|\d+))?$/,
  /^\/api\/observations(?:\/\d+)?$/,
  /^\/api\/messages\/\d+(?:\/work)?$/,
  /^\/api\/entries\/[^/]+$/,
  /^\/api\/attachments\/[^/]+(?:\/meta)?$/,
];
const sharedCalls = new Set(
  [
    "send",
    "elicitation_answer",
    "elicit",
    "consultation_decide",
    "consultation_cancel",
    "decision_invite",
    "decision_contribute",
  ].map(operationPath),
);
export function checkMemberAccess(method: string, url: URL) {
  const path = url.pathname;
  if (method === "GET" && sharedReads.some((pattern) => pattern.test(path))) return;
  if (method === "POST") {
    if (
      ["/api/canvases", "/api/presence", "/api/attachments", "/api/needs/dismiss", "/api/returns/read"].includes(path)
    )
      return;
    // No proposals: those also issue an implicit link operation as the committing human.
    if (sharedCalls.has(path) && !url.searchParams.has("proposed_by")) return;
  }
  refuse(403, "Only a host owner can do this.");
}
