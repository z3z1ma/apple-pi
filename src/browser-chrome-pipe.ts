import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { prepareBrowserDisplay } from "./browser-display.ts";

function executable() {
  if (process.env.APPLE_PI_CHROME_PATH) return process.env.APPLE_PI_CHROME_PATH;
  const apps = ["Google Chrome", "Chromium"];
  const mac = ["/Applications", join(homedir(), "Applications")].flatMap((dir) =>
    apps.map((app) => join(dir, `${app}.app`, "Contents/MacOS", app)),
  );
  const linux = (process.env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .flatMap((dir) =>
      ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((name) => join(dir, name)),
    );
  const windows = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].flatMap(
    (dir) =>
      dir
        ? [
            "Google/Chrome/Application/chrome.exe",
            "Chromium/Application/chrome.exe",
            "Microsoft/Edge/Application/msedge.exe",
          ].map((file) => join(dir, file))
        : [],
  );
  const path = (process.platform === "win32" ? windows : [...mac, ...linux]).find(existsSync);
  if (!path) throw new Error("Install Google Chrome or Chromium, or set APPLE_PI_CHROME_PATH to its executable.");
  return path;
}

export async function chromeDisplay() {
  // Never forward host credentials (including agent tokens) into browser processes.
  const keys = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "XDG_RUNTIME_DIR",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "DBUS_SESSION_BUS_ADDRESS",
  ];
  if (process.platform === "win32") keys.push("SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP");
  if (process.platform === "linux") keys.push("DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY");
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  return process.platform === "linux" ? prepareBrowserDisplay(env) : { env, close: () => {} };
}

function launch(profileDir: string, env: NodeJS.ProcessEnv) {
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  return spawn(
    executable(),
    [
      ...(env.WAYLAND_DISPLAY && !env.DISPLAY ? ["--ozone-platform=wayland"] : []),
      "--remote-debugging-pipe",
      `--user-data-dir=${resolve(profileDir)}`,
      // Let Chrome restore its own session cookies, but never navigate stale tabs on startup.
      "--restore-last-session",
      "--no-startup-window",
      "--no-first-run",
      "--no-default-browser-check",
      // A hidden desktop session must not start playing sound on the host.
      "--mute-audio",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      // The screencast ceiling follows the native display scale, not the
      // emulated DPR. Each cast requests only the pixels its viewer needs.
      "--force-device-scale-factor=2",
      "--window-size=1280,800",
    ],
    { env, stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
}

type Event = { sessionId?: string; method: string; params: any };
type Reply = { id: number; result?: unknown; error?: { message: string } };
type Request = { sessionId: string | undefined; finish: (reply: Reply) => void };

// Chrome reads NUL-delimited JSON on fd 3 and writes it on fd 4. No listener on localhost,
// and closing the parent end of the pipe also tells Chrome to exit if the host dies.
export class ChromePipe {
  private child: ChildProcess;
  private input: Writable;
  private pending = new Map<number, Request>();
  private serial = 0;
  private stopped = false;
  private exited: Promise<void>;
  constructor(
    profileDir: string,
    display: Awaited<ReturnType<typeof chromeDisplay>>,
    event: (message: Event) => void,
    exited: () => void,
  ) {
    const child = (this.child = launch(profileDir, display.env));
    const input = (this.input = child.stdio[3] as Writable);
    const output = child.stdio[4] as Readable;
    // Bun reports failed exec via a child error and leaves the extra pipes null.
    if (!input || !output) {
      child.on("error", () => {});
      throw new Error("Cannot start Chrome. Check APPLE_PI_CHROME_PATH and executable permissions.");
    }
    this.exited = new Promise((resolve) => {
      const finish = (reason: string) => {
        display.close();
        this.rejectPending(reason);
        resolve();
        const unexpected = !this.stopped;
        this.stopped = true;
        if (unexpected) exited();
      };
      child.once("error", (err) => finish(`Cannot start Chrome: ${err.message}`));
      child.once("exit", (code, signal) =>
        finish(`Chrome exited (${signal ?? code}). Check the graphical session, Chrome sandbox and profile lock.`),
      );
    });
    const disconnect = () => {
      if (!this.stopped) child.kill();
    };
    input.on("error", disconnect);
    output.on("error", disconnect);
    let rest = "";
    output.setEncoding("utf8").on("data", (data: string) => {
      if (!data.includes("\0")) {
        rest += data;
        return;
      }
      const parts = (rest + data).split("\0");
      rest = parts.pop()!;
      for (const part of parts) {
        const msg: Event | Reply = JSON.parse(part);
        if ("id" in msg) this.pending.get(msg.id)?.finish(msg);
        else event(msg);
      }
    });
  }
  // Hide only our dedicated process (not the user's normal Chrome). A minimized
  // window alone leaves Chrome frontmost on macOS after a site opens a popup.
  async hideOnMac() {
    const pid = this.child.pid;
    if (process.platform !== "darwin" || !pid || this.stopped) return;
    const script = `ObjC.import('AppKit');
      function run(argv) {
        const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(argv[0]));
        app.hide;
        for (let i=0; i<20 && !app.hidden; i++)
          $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.01));
      }`;
    await new Promise<void>((done) => {
      execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, String(pid)], { env: {}, timeout: 1500 }, () =>
        done(),
      );
    });
  }
  rejectPending(message: string, sessionId?: string) {
    for (const [id, req] of this.pending)
      if (!sessionId || req.sessionId === sessionId) req.finish({ id, error: { message } });
  }
  async send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<any> {
    if (this.stopped) throw new Error("Chrome is closed");
    const id = ++this.serial;
    const text = JSON.stringify({ id, method, params, sessionId }) + "\0";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome timed out: ${method}`));
      }, 30_000);
      this.pending.set(id, {
        sessionId,
        finish: ({ result, error }) => {
          clearTimeout(timer);
          this.pending.delete(id);
          if (error) reject(new Error(`${method}: ${error.message}`));
          else resolve(result);
        },
      });
      this.input.write(text);
    });
  }
  async stop() {
    if (this.stopped) return this.exited;
    void this.send("Browser.close").catch(() => {});
    this.stopped = true;
    const force = setTimeout(() => this.child.kill("SIGKILL"), 5000);
    await this.exited;
    clearTimeout(force);
  }
}
