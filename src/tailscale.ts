import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

// Never search a workspace or its PATH, invoke a shell, or change Serve configuration.
const executables = {
  darwin: [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/opt/homebrew/bin/tailscale",
    "/usr/local/bin/tailscale",
  ],
  win32: ["C:\\Program Files\\Tailscale\\tailscale.exe"],
  linux: ["/usr/bin/tailscale", "/usr/local/bin/tailscale", "/run/current-system/sw/bin/tailscale"],
};
const exec = promisify(execFile);
async function status() {
  const paths = executables[process.platform as keyof typeof executables];
  const cli = paths?.find((path) => existsSync(path));
  if (!cli) return;
  const json = async (args: string[]): Promise<unknown> => {
    const { stdout } = await exec(cli, [...args, "--json"], {
      cwd: dirname(cli),
      timeout: 1500,
      killSignal: "SIGKILL",
      maxBuffer: 512 * 1024,
      windowsHide: true,
      env: { TAILSCALE_BE_CLI: "1" },
    });
    return JSON.parse(stdout);
  };
  const [node, serve] = await Promise.all([json(["status", "--peers=false"]), json(["serve", "status"])]);
  return { node, serve };
}

// Tailscale ipnstate.Status and ipn.ServeConfig. Ignore other nodes, service
// addresses, and arbitrary proxy headers; only allow this node's certificate name.
const running = z.object({
  BackendState: z.literal("Running"),
  Self: z.object({ DNSName: z.string(), Online: z.literal(true), Expired: z.literal(false).optional() }),
  CertDomains: z.array(z.string()),
});
const config = z.object({
  TCP: z.record(z.string(), z.unknown()).default({}),
  Web: z.record(z.string(), z.unknown()).default({}),
  AllowFunnel: z.record(z.string(), z.literal(false)).optional(),
});
const serveConfig = config.extend({ Foreground: z.record(z.string(), config).default({}) });
const https = z.strictObject({ HTTPS: z.literal(true) });
// Another mount on this origin could intercept /api, serve JS, or read browser storage.
const dedicated = z.object({ Handlers: z.strictObject({ "/": z.strictObject({ Proxy: z.string() }) }) });

function matchingOrigin(configs: z.infer<typeof config>[], host: string, port: number) {
  const target = `http://127.0.0.1:${port}`;
  const matches: string[] = [];
  for (const entry of configs) {
    for (const [key, handler] of Object.entries(entry.TCP)) {
      if (!/^[1-9]\d{0,4}$/.test(key) || Number(key) > 65535 || !https.safeParse(handler).success) continue;
      const authority = `${host}:${key}`;
      if (configs.some((other) => other !== entry && (key in other.TCP || authority in other.Web))) continue;
      const route = dedicated.safeParse(entry.Web[authority]);
      if (route.success && [target, `${target}/`].includes(route.data.Handlers["/"].Proxy))
        matches.push(new URL(`https://${authority}`).origin);
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

async function discover(port: number, read: typeof status) {
  try {
    const snapshot = await read();
    if (!snapshot) return;
    const node = running.parse(snapshot.node);
    const host = node.Self.DNSName.replace(/\.$/, "");
    if (!node.CertDomains.includes(host) || URL.parse(`https://${host}`)?.hostname !== host || !host) return;
    const main = serveConfig.parse(snapshot.serve);
    return matchingOrigin([main, ...Object.values(main.Foreground)], host, port);
  } catch {
    // Missing/older CLI, timeout, malformed data or Funnel: no inferred origin.
    return undefined;
  }
}

// Called on demand for local device settings and remote requests. Coalesce
// concurrent requests and cache failures too; never retain the last good result on failure.
export function createPublicOrigin(
  explicit: string | undefined,
  port: number,
  fallback?: string,
  read = status,
  now = () => performance.now(),
) {
  let result = Promise.resolve(explicit);
  let expires = 0;
  return {
    refresh() {
      if (!explicit && now() >= expires) {
        expires = Infinity;
        result = discover(port, read)
          .then((found) => found ?? fallback)
          .finally(() => {
            expires = now() + 5000;
          });
      }
      return result;
    },
  };
}
