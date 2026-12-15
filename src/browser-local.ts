import { randomUUID } from "node:crypto";
import { z } from "zod";
import { browserURL } from "./browser-navigation.ts";
import { refuse } from "./server-http.ts";

const deadline = 15_000;
const lifetime = 10 * 60_000; // Mirror the native confirmation even if its revocation event is lost.
const grant = z.strictObject({
  id: z
    .string()
    .regex(/^native-[a-f0-9-]{36}$/)
    .refine((id) => z.uuid().safeParse(id.slice(7)).success),
  agent: z.uuid(),
});
const text = z.string().max(64_000);
const ref = z.string().min(1).max(256);
const pixel = z.number().min(-100_000).max(100_000);
const offset = z.int().nonnegative().optional();
// Never let extra agent fields set bridge metadata or reach the native command handler.
const command = z.union([
  z.object({ action: z.enum(["back", "forward", "reload", "stop", "screenshot"]) }),
  z.object({ action: z.literal("navigate"), url: z.string().transform(browserURL) }),
  z.object({ action: z.literal("snapshot"), interactive: z.boolean().optional(), offset }),
  z.object({ action: z.literal("text"), offset }),
  z.object({ action: z.literal("get"), ref, field: text }),
  z.object({ action: z.enum(["click", "hover"]), ref }),
  z.object({ action: z.enum(["click", "hover"]), ref: z.undefined().optional(), x: pixel, y: pixel }),
  z.object({ action: z.literal("select"), ref, value: text }),
  z.object({ action: z.literal("fill"), ref, text }),
  z.object({ action: z.literal("type"), text }),
  z.object({ action: z.literal("press"), key: text }),
  z.object({ action: z.literal("scroll"), dy: pixel, dx: pixel.optional() }),
]);
const reply = z.object({
  key: z.uuid(),
  result: z.object({
    error: z.string().max(4096).optional(),
    text: text.optional(),
    value: text.nullable().optional(),
    nextOffset: offset,
    data: z
      .string()
      .max(Math.ceil((8 * 1024 * 1024) / 3) * 4)
      .optional(),
  }),
});
type Result = z.infer<typeof reply>["result"];
type Connection = { send: (event: unknown) => void; end: () => void };
type Share = {
  session: string;
  agent: string;
  opened?: { title: string; url: string; ready: boolean };
  timer?: NodeJS.Timeout;
  expiry?: NodeJS.Timeout;
  connection?: Connection;
  pending?: { key: string; screenshot: boolean; resolve: (value: Result) => void; reject: (error: Error) => void };
};

// These capabilities never enter the Chrome manifest, host state or workspace streams.
export function localBrowsers() {
  // One command stream per desktop, not per autonomous tab. Never silently
  // switch engines/accounts when a desktop launch is still loading or drops.
  let native = process.env.APPLE_PI_DESKTOP === "1";
  const desktops = new Map<string, Connection>();
  const shares = new Map<string, Share>();
  function owned(id: string, session: string) {
    const share = shares.get(id);
    if (!share || share.session !== session) return refuse(404, "No such desktop browser share.");
    return share;
  }
  function end(id: string, share: Share, reason = "Desktop browser sharing ended.") {
    if (shares.get(id) !== share) return;
    shares.delete(id);
    clearTimeout(share.expiry);
    clearTimeout(share.timer);
    share.pending?.reject(new Error(reason));
    share.connection?.end();
  }
  function expire(id: string, share: Share) {
    share.timer = setTimeout(() => end(id, share, "Desktop browser timed out; sharing ended."), deadline);
  }
  function dispatch(id: string, share: Share, action: string, event: object) {
    if (share.pending) throw new Error("Desktop browser is busy.");
    const key = randomUUID();
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    share.pending = { key, resolve, reject, screenshot: action === "screenshot" };
    expire(id, share);
    share.connection!.send({ key, ...event });
    return promise;
  }
  async function open(agent: string, name: string, value: unknown) {
    const first = desktops.entries().next().value;
    if (!first) throw new Error("Desktop browser unavailable. Open the Apple Pi desktop workspace and retry.");
    const [session, desktop] = first;
    const url = value === undefined ? "about:blank" : browserURL(value);
    const id = `native-${randomUUID()}`;
    const opened = { url, title: "", ready: false };
    const share: Share = {
      session,
      agent,
      opened,
      connection: { send: desktop.send, end: () => desktop.send({ revoke: id }) },
    };
    shares.set(id, share);
    try {
      await dispatch(id, share, "open", { open: { id, name, url } });
      if (shares.get(id) !== share) throw new Error("Desktop tab closed while opening.");
      opened.ready = true;
      return { id };
    } catch (error) {
      end(id, share);
      throw error;
    }
  }
  return {
    native: () => native,
    open,
    register(session: string, connection: Connection) {
      if (desktops.has(session)) return refuse(409, "Desktop browser is already connected.");
      native = true;
      desktops.set(session, connection);
      return () => {
        if (desktops.get(session) !== connection) return;
        desktops.delete(session);
        for (const [id, share] of shares) if (share.opened && share.session === session) end(id, share);
      };
    },
    update(session: string, id: string, body: unknown) {
      const { opened } = owned(id, session);
      if (!opened) return refuse(404, "No such desktop tab.");
      const { title, url } = z.object({ title: z.string().max(512), url: z.string().max(16384) }).parse(body);
      opened.title = title;
      opened.url = url;
      return {};
    },
    grant(session: string, body: unknown, active: (agent: string) => boolean) {
      const { id, agent } = grant.parse(body);
      if (!active(agent)) return refuse(404, "Choose an active agent.");
      if (shares.has(id)) return refuse(409, "Desktop browser is already shared.");
      const share: Share = { session, agent };
      share.expiry = setTimeout(() => end(id, share), lifetime);
      shares.set(id, share);
      expire(id, share);
      return {};
    },
    connect(session: string, id: string, connection: Connection) {
      const share = owned(id, session);
      if (share.connection) return refuse(409, "Desktop browser is already connected.");
      clearTimeout(share.timer);
      share.connection = connection;
      return () => end(id, share);
    },
    reply(session: string, id: string, body: unknown) {
      const share = owned(id, session);
      const { key, result } = reply.parse(body);
      const pending = share.pending;
      if (!pending || pending.key !== key) return refuse(409, "No such desktop browser command.");
      clearTimeout(share.timer);
      delete share.pending;
      if (result.error !== undefined) pending.reject(new Error(result.error));
      else if (pending.screenshot !== !!result.data) pending.reject(new Error("Invalid desktop browser response."));
      else pending.resolve(result);
      return {};
    },
    revoke(session: string, id: string) {
      end(id, owned(id, session));
      return {};
    },
    list(agent: string, name: string) {
      return [...shares]
        .filter(([, s]) => s.connection && s.agent === agent && (!s.opened || s.opened.ready))
        .map(([id, { opened }]) => ({
          id,
          title: opened?.title ?? "Desktop browser",
          url: opened?.url ?? "",
          driver: name,
          opened_by: opened ? name : "human",
        }));
    },
    run(agent: string, id: string, body: Record<string, unknown>) {
      const share = shares.get(id);
      if (!share?.connection || share.agent !== agent) throw new Error("Desktop browser is not shared with you.");
      if (body.action === "release") {
        end(id, share);
        return {};
      }
      if (body.action === "take") return {};
      if (body.action === "close") {
        if (!share.opened) throw new Error("Only the human can close a handed-off tab. Use release instead.");
        return dispatch(id, share, "close", { command: { id, action: "close" } }).then((result) => {
          end(id, share);
          return result;
        });
      }
      const parsed = command.safeParse(body);
      if (!parsed.success) throw new Error("Invalid desktop browser command.");
      return dispatch(id, share, parsed.data.action, { command: { ...parsed.data, id } });
    },
    stop(agent?: string) {
      if (!agent) {
        for (const desktop of desktops.values()) desktop.end();
        desktops.clear();
      }
      for (const [id, share] of shares) if (!agent || share.agent === agent) end(id, share);
    },
  };
}
