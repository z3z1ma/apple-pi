// A remote workspace owns the grant. Only the short-lived loopback listener
// belongs on the machine where the human opened the authorization link.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Peer } from "./core/network.ts";
import { listen, type OAuthListen } from "./mcp-oauth.ts";
import { loopback } from "./mcp-sources.ts";
import type { Network } from "./network-rpc.ts";

const bind = z.strictObject({
  oauth: z.literal("listen"),
  ticket: z.uuid(),
  state: z.string().regex(/^[\w-]{43}$/),
  callbackUrl: z.string().max(2048).optional(),
});
const callback = z.strictObject({ oauth: z.literal("callback"), ticket: z.uuid(), query: z.string().max(32768) });
export const oauthRequest = z.discriminatedUnion("oauth", [bind, callback]);
type Complete = Parameters<OAuthListen>[3];
// Keys are authenticated *channel instances*, not durable peer names. A
// reconnect, another laptop, or another host in this process can't inherit one.
const offers = new WeakMap<Peer, Set<string>>();
const pending = new WeakMap<Peer, Map<string, Complete>>();

export function offerListener(peer: Peer) {
  const ticket = randomUUID();
  const open = offers.get(peer) ?? new Set<string>();
  offers.set(peer, open);
  open.add(ticket);
  return { ticket, close: () => open.delete(ticket) };
}

function request(network: Network, peer: Peer, body: z.infer<typeof oauthRequest>, signal: AbortSignal) {
  if (!network.peers().includes(peer) || peer.owner !== network.self.owner) throw new Error("Workspace disconnected.");
  return network.request(peer.id, { kind: "owner", body }, signal);
}

// The reverse RPC holds the listener lease. Revocation on either side,
// cancellation, expiry, and channel teardown all end the same lease.
async function* bindLocal(network: Network, peer: Peer, input: z.infer<typeof bind>, signal: AbortSignal) {
  const { ticket, state, callbackUrl } = input;
  if (!offers.get(peer)?.delete(ticket)) throw new Error("No matching sign-in request.");
  const listener = new AbortController();
  const lifetime = AbortSignal.any([signal, listener.signal, AbortSignal.timeout(300_000)]);
  const done = Promise.withResolvers<void>();
  const stop = () => done.resolve();
  lifetime.addEventListener("abort", stop, { once: true });
  let consumed = false;
  async function complete(params: URLSearchParams) {
    try {
      consumed = true;
      const query = params.toString();
      let result = false;
      for await (const answer of request(network, peer, { oauth: "callback", ticket, query }, lifetime))
        result = answer === "ok";
      return result;
    } finally {
      done.resolve();
    }
  }
  try {
    const settings = loopback(callbackUrl === undefined ? {} : { callbackUrl });
    if (settings.port && settings.port < 1024) throw new Error();
    const redirect = await listen(lifetime, state, settings, complete);
    yield redirect;
    await done.promise;
  } catch (error) {
    yield (error as NodeJS.ErrnoException).code === "EADDRINUSE" ? "busy" : "failed";
  } finally {
    lifetime.removeEventListener("abort", stop);
    if (!consumed) listener.abort();
  }
}

export async function* handleOAuth(
  network: Network,
  peer: Peer,
  input: z.infer<typeof oauthRequest>,
  signal: AbortSignal,
) {
  if (input.oauth === "listen") return yield* bindLocal(network, peer, input, signal);
  const flows = pending.get(peer);
  const complete = flows?.get(input.ticket);
  if (!complete) throw new Error("Sign-in expired.");
  flows!.delete(input.ticket);
  const ok = await complete(new URLSearchParams(input.query));
  yield ok ? "ok" : "failed";
}

export function remoteListener(network: Network, peer: Peer, ticket: string): OAuthListen {
  return (signal, state, settings, complete, cancel) => {
    const ready = Promise.withResolvers<string>();
    const flows = pending.get(peer) ?? new Map<string, Complete>();
    pending.set(peer, flows);
    if (flows.has(ticket)) throw new Error("Duplicate sign-in.");
    flows.set(ticket, complete);
    const body = { oauth: "listen" as const, ticket, state, callbackUrl: settings?.callbackUrl };
    async function lease() {
      let bound = false;
      try {
        for await (const url of request(network, peer, body, signal)) {
          if (url === "busy") throw Object.assign(new Error(), { code: "EADDRINUSE" });
          if (bound || url === "failed") throw new Error();
          bound = true;
          ready.resolve(url);
        }
      } catch (error) {
        ready.reject(error);
      } finally {
        if (flows.get(ticket) === complete) flows.delete(ticket);
        if (bound) cancel();
        else ready.reject(new Error("Callback unavailable."));
      }
    }
    void lease();
    return ready.promise;
  };
}
