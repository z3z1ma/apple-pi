import { createRequire } from "node:module";
import { constants } from "node:os";
import { StringDecoder } from "node:string_decoder";
import type { IPty, IPtyForkOptions } from "node-pty";

export type HostPty = Pick<IPty, "pid" | "rows" | "cols" | "onData" | "onExit" | "resize" | "write" | "kill"> & {
  // Fast native hint on node-pty. Bun needs a sampled ps lookup instead.
  readonly process?: string;
};

// macOS hides the environment of system binaries like /bin/bash from ps. A marker sweep
// alone can miss even the shell, and killing just the shell can orphan background jobs.
// Only follow ancestry from a PTY leader still parented by this host, never a TTY name.
export function killMacPty(leader: number, snapshot: string) {
  const rows = Array.from(snapshot.matchAll(/^ *(\d+) +(\d+) +(\d+) *$/gm), ([, pid, parent, group]) => ({
    pid: Number(pid),
    parent: Number(parent),
    group: Number(group),
  }));
  const children = Map.groupBy(rows, (row) => row.parent);
  if (!children.get(process.pid)?.some(({ pid, group }) => pid === leader && group === leader)) return;
  const tree = new Set([leader]);
  for (const pid of tree) {
    for (const child of children.get(pid) ?? []) tree.add(child.pid);
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
}

type Terminal = { close(): void; resize(cols: number, rows: number): void; write(data: string | Buffer): number };
type Child = {
  pid: number;
  terminal: Terminal;
  exited: Promise<number>;
  kill(): void;
  signalCode: keyof typeof constants.signals | null;
};
// The Bun API used here is deliberately small; Node can still build and run the host without Bun installed.
type BunRuntime = {
  spawn(
    args: string[],
    options: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      terminal: { cols: number; rows: number; data: (terminal: Terminal, data: Buffer) => void };
    },
  ): Child;
};

function event<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    listen(this: void, listener: (value: T) => void) {
      listeners.add(listener);
      return {
        dispose: () => {
          listeners.delete(listener);
        },
      };
    },
    emit(value: T) {
      for (const listener of listeners) listener(value);
    },
  };
}

export function spawnPty(file: string, args: string[], options: IPtyForkOptions): HostPty {
  const bun = (globalThis as { Bun?: BunRuntime }).Bun;
  if (!bun) {
    // Do not load or bundle the Node native addon when using Bun's built-in PTY.
    const require = createRequire(import.meta.url);
    return (require("node-pty") as typeof import("node-pty")).spawn(file, args, options);
  }
  const data = event<string>();
  const exit = event<{ exitCode: number; signal?: number }>();
  const decoder = new StringDecoder("utf8");
  let cols = options.cols ?? 80;
  let rows = options.rows ?? 24;
  const child = bun.spawn([file, ...args], {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    terminal: {
      cols,
      rows,
      data: (_, bytes) => {
        const text = decoder.write(bytes);
        if (text) data.emit(text);
      },
    },
  });
  void child.exited.then((exitCode) => {
    const tail = decoder.end();
    if (tail) data.emit(tail);
    child.terminal.close();
    const signal = child.signalCode ? constants.signals[child.signalCode] : undefined;
    exit.emit(signal === undefined ? { exitCode } : { exitCode, signal });
  });
  return {
    pid: child.pid,
    get cols() {
      return cols;
    },
    get rows() {
      return rows;
    },
    kill: () => child.kill(),
    onData: data.listen,
    onExit: exit.listen,
    resize(nextCols, nextRows) {
      child.terminal.resize(nextCols, nextRows);
      cols = nextCols;
      rows = nextRows;
    },
    write(bytes) {
      child.terminal.write(bytes);
    },
  };
}
