import { spawn } from "node:child_process";
import type { Socket } from "node:net";
import { Duplex } from "node:stream";
import type { PeerConfig } from "./network-link.ts";

// Only validated local settings reach this boundary. Never give ssh the
// host's API environment, run a remote command or open a local listener.
export function sshConnector({ host, config }: NonNullable<PeerConfig["ssh"]>, url: string) {
  const args = [
    ...(config ? ["-F", config] : []),
    "-S",
    "none",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "PermitLocalCommand=no",
    "-o",
    "ForkAfterAuthentication=no",
    "-W",
    `127.0.0.1:${new URL(url).port || "80"}`,
    host,
  ];
  // Spawn inside HTTP's createConnection so a synchronous spawn failure
  // follows the same disconnect/backoff path as a failed SSH handshake.
  let tunnel: ReturnType<typeof openSsh> | undefined;
  return {
    createConnection: () => {
      tunnel = openSsh(args);
      return tunnel.socket;
    },
    close: () => tunnel?.close(),
  };
}

function openSsh(args: string[]) {
  const { PATH, HOME, SSH_AUTH_SOCK } = process.env;
  const child = spawn("ssh", args, { env: { PATH, HOME, SSH_AUTH_SOCK }, stdio: ["pipe", "pipe", "ignore"] });
  // @ts-expect-error @types/node omits the documented pair of Node streams (only Web pairs are typed).
  const pipe = Duplex.from({ readable: child.stdout, writable: child.stdin });
  child.on("error", () => pipe.destroy());
  const exited = Promise.withResolvers<void>();
  child.once("close", () => {
    pipe.destroy();
    exited.resolve();
  });
  return {
    // ws types require a net.Socket; Node HTTP accepts any Duplex here.
    socket: pipe as Socket,
    async close() {
      pipe.destroy();
      child.kill();
      const timer = setTimeout(() => child.kill("SIGKILL"), 1000);
      await exited.promise;
      clearTimeout(timer);
    },
  };
}
